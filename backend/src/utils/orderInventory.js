const Order = require('../models/Order');
const Product = require('../models/Product');
const {
  reserveInventoryForItem,
  releaseInventoryForItem,
  consumeInventoryForItem,
  restoreConsumedInventoryForItem,
} = require('./inventory');
const { sendEmail } = require('./email');
const { notifyBackInStock } = require('./backInStock');
const { escapeHtml } = require('./htmlEscape');

// Notify admin users when a product's available stock drops to or below its
// lowStockThreshold. Deduped per product per threshold-crossing: we only send
// when the product was above the threshold before this check — the flag is
// persisted on the product so restarts do not re-send, and it clears when
// stock is replenished above the threshold again.
// Pure decision logic for per-variant low-stock crossings, separated so the
// alert semantics are testable without mail infrastructure. Returns the
// newly-low variants and the next full alerted-id set (including re-arms for
// variants that recovered above the threshold).
function computeVariantLowStock(fresh) {
  const alerted = new Set((fresh.lowStockAlertedVariants || []).map(String));
  const newlyLow = [];
  for (const variant of fresh.variants || []) {
    if (!variant || variant.inStock === false) continue;
    const key = String(variant._id);
    const available = Math.max(0, Number(variant.stockQuantity || 0) - Number(variant.reservedQuantity || 0));
    if (available <= fresh.lowStockThreshold) {
      if (!alerted.has(key)) newlyLow.push({ variant, available });
      alerted.add(key);
    } else {
      alerted.delete(key);
    }
  }
  return { newlyLow, nextAlerted: [...alerted] };
}

async function notifyLowStockIfCrossed(product) {
  try {
    if (!product?.trackInventory) return;
    const fresh = await Product.findById(product._id);
    if (!fresh || !fresh.trackInventory) return;

    const Admin = require('../models/Admin');

    if (fresh.hasVariants && Array.isArray(fresh.variants) && fresh.variants.length > 0) {
      // Per-variant semantics: consumption moves VARIANT counters, so the
      // base-level check never reflects what customers can actually buy. A
      // variant product whose 250g size is plenty but 1kg is empty must alert
      // for the 1kg — the binding constraint is per-variant.
      const previousAlerted = (fresh.lowStockAlertedVariants || []).map(String).sort().join(',');
      const { newlyLow, nextAlerted } = computeVariantLowStock(fresh);
      const nextKey = [...nextAlerted].sort().join(',');
      if (newlyLow.length === 0) {
        if (previousAlerted !== nextKey) {
          fresh.lowStockAlertedVariants = nextAlerted;
          await fresh.save();
        }
        return;
      }
      const recipients = (await Admin.find({}).select('email').lean()).map((a) => a.email).filter(Boolean);
      if (recipients.length === 0) return;
      const lines = newlyLow.map(({ variant, available }) => {
        const label = [variant.size, variant.color?.name || variant.color].filter(Boolean).join(' / ') || 'option';
        return `${fresh.name} (${label}): ${available} unit(s) left`;
      });
      const result = await sendEmail({
        email: recipients,
        subject: `Low stock alert: ${fresh.name}`,
        message: `${lines.join('\n')}\nAlert threshold: ${fresh.lowStockThreshold}. Restock from the admin panel.`,
        html: `<p><strong>${escapeHtml(fresh.name)}</strong> is low on stock:</p><ul>${newlyLow.map(({ variant, available }) => {
          const label = escapeHtml([variant.size, variant.color?.name || variant.color].filter(Boolean).join(' / ') || 'option');
          return `<li>${label}: <strong>${available}</strong> unit(s) left</li>`;
        }).join('')}</ul><p>Alert threshold: ${fresh.lowStockThreshold} per option. Restock from the admin panel to avoid unfulfillable orders.</p>`,
      });
      // Persist the alert state only after the send was attempted successfully:
      // marking before sending means one email outage permanently silences the
      // alert — exactly the invisible-shrink class in notification form.
      if (result && result.success !== false) {
        fresh.lowStockAlertedVariants = nextAlerted;
        await fresh.save();
      }
      return;
    }

    const available = fresh.getAvailableQuantity();
    if (available > fresh.lowStockThreshold) {
      if (fresh.lowStockAlertedAt) {
        fresh.lowStockAlertedAt = undefined;
        await fresh.save();
      }
      return;
    }
    if (fresh.lowStockAlertedAt) return; // already alerted for this crossing

    const recipients = (await Admin.find({}).select('email').lean()).map((a) => a.email).filter(Boolean);
    if (recipients.length === 0) return;

    const result = await sendEmail({
      email: recipients,
      subject: `Low stock alert: ${fresh.name}`,
      message: `${fresh.name} has ${available} unit(s) left (threshold: ${fresh.lowStockThreshold}).`,
      html: `<p><strong>${escapeHtml(fresh.name)}</strong> is low on stock.</p>
<p>Available: <strong>${available}</strong> unit(s) — alert threshold: ${fresh.lowStockThreshold}.</p>
<p>Restock it from the admin panel to avoid unfulfillable orders.</p>`,
    });
    if (result && result.success !== false) {
      fresh.lowStockAlertedAt = new Date();
      await fresh.save();
    }
  } catch (error) {
    console.error('Low stock notification failed:', error.message);
  }
}

async function reserveOrderInventory(order) {
  const reservedItems = [];
  const reservationErrors = [];
  for (const item of order.items) {
    try {
      const productId = item.product?._id || item.product;
      if (!productId) {
        reservationErrors.push(`${item.name || 'An item'} has no product reference`);
        continue;
      }
      const product = await Product.findById(productId);
      if (!product) {
        reservationErrors.push(`${item.name || 'A product'} no longer exists`);
        continue;
      }
      await reserveInventoryForItem(product, item);
      reservedItems.push({ product, item });
    } catch (inventoryError) {
      reservationErrors.push(`${item.name || 'An item'}: ${inventoryError.message}`);
    }
  }

  if (reservationErrors.length > 0) {
    for (const { product, item } of reservedItems) {
      try {
        await releaseInventoryForItem(product, item);
      } catch (rollbackError) {
        console.error('Inventory reservation rollback error:', rollbackError);
      }
    }
    const error = new Error(reservationErrors.join('; '));
    error.statusCode = 409;
    throw error;
  }
}

async function consumeOrderInventory(order) {
  const stockTargets = [];
  const stockValidationErrors = [];
  for (const item of order.items) {
    const productId = item.product?._id || item.product;
    if (!productId) {
      stockValidationErrors.push(`${item.name || 'An item'} has no product reference`);
      continue;
    }
    const product = await Product.findById(productId);
    if (!product) {
      stockValidationErrors.push(`${item.name || 'A product'} no longer exists`);
      continue;
    }
    stockTargets.push({ product, item });
  }

  if (stockValidationErrors.length > 0) {
    throw new Error(stockValidationErrors.join('; '));
  }

  const consumedTargets = [];
  for (const target of stockTargets) {
    try {
      const restoration = await consumeInventoryForItem(target.product, target.item);
      consumedTargets.push({ ...target, restoration });
      // Fire-and-forget low stock alert — alert delivery must never affect ordering.
      notifyLowStockIfCrossed(target.product).catch((alertError) => {
        console.error('Low stock alert error:', alertError);
      });
    } catch (error) {
      const rollbackErrors = [];
      for (const consumed of consumedTargets) {
        try {
          await restoreConsumedInventoryForItem(consumed.product, consumed.item, consumed.restoration);
        } catch (rollbackError) {
          rollbackErrors.push(rollbackError);
          console.error('Inventory consume rollback error:', rollbackError);
        }
      }
      if (rollbackErrors.length > 0) {
        error.message += `; rollback incomplete: ${rollbackErrors.map(err => err.message).join('; ')}`;
      }
      throw error;
    }
  }
}

async function releaseOrderInventory(order) {
  const releaseErrors = [];
  for (const item of order.items) {
    try {
      const productId = item.product?._id || item.product;
      if (productId) {
        const product = await Product.findById(productId);
        if (product && product.trackInventory) {
          await releaseInventoryForItem(product, item);
          // A release can make a sold-out product available again — fire any
          // pending restock signups. Never throws into the inventory path.
          notifyBackInStock(await Product.findById(productId)).catch(() => {});
        }
      }
    } catch (inventoryError) {
      releaseErrors.push(inventoryError);
      console.error('Inventory release error:', inventoryError);
    }
  }
  return releaseErrors;
}

async function restoreConsumedOrderInventory(order) {
  const restoreErrors = [];
  for (const item of order.items) {
    try {
      const productId = item.product?._id || item.product;
      if (!productId) continue;
      const product = await Product.findById(productId);
      if (!product || !product.trackInventory) continue;
      // Consumption converted the reservation into the sale (both counters were
      // decremented), so a cancelled/returned order restores stock in full with
      // no reservation component.
      await restoreConsumedInventoryForItem(product, item, {
        stockRestoreQuantity: item.quantity,
        reservationRestoreQuantity: 0,
      });
      notifyBackInStock(await Product.findById(productId)).catch(() => {});
    } catch (inventoryError) {
      restoreErrors.push(inventoryError);
      console.error('Inventory restore error:', inventoryError);
    }
  }
  return restoreErrors;
}

async function createOrderWithInventory(orderData) {
  let reserved = false;
  try {
    await reserveOrderInventory(orderData);
    reserved = true;
    return await Order.create({ ...orderData, inventoryReserved: true, inventoryReservedAt: new Date() });
  } catch (error) {
    if (reserved) {
      try {
        await releaseOrderInventory(orderData);
      } catch (rollbackError) {
        console.error('Order creation inventory rollback error:', rollbackError);
      }
    }
    throw error;
  }
}

async function ensureProcessingReservation(order) {
  if (order.status === 'pending' && !order.inventoryReserved) {
    // Claim the reservation atomically per order. Razorpay fires BOTH the
    // webhook and the browser callback for the same payment near-simultaneously,
    // and both callers pass their unpaid/pending checks before either saves —
    // without this claim the same order's units get reserved TWICE whenever
    // stock is plentiful. The loser sees the flag already set and skips.
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, inventoryReserved: { $ne: true } },
      { $set: { inventoryReserved: true, inventoryReservedAt: new Date() } },
      { new: true }
    );
    if (!claimed) {
      // Another request is reserving (or already reserved) for this order.
      // Mirror both fields onto the in-memory doc: without the timestamp, this
      // request's later full-document save would clobber it in the database.
      order.inventoryReserved = true;
      order.inventoryReservedAt = order.inventoryReservedAt || new Date();
      return;
    }
    try {
      await reserveOrderInventory(order);
    } catch (error) {
      // Roll back the claim so a later retry (after restock) can reserve.
      await Order.updateOne(
        { _id: order._id },
        { $set: { inventoryReserved: false }, $unset: { inventoryReservedAt: 1 } }
      ).catch(() => {});
      throw error;
    }
    order.inventoryReserved = true;
    order.inventoryReservedAt = new Date();
  }
}

function staleReservationMinutes() {
  const parsed = parseInt(process.env.ORDER_INVENTORY_RESERVATION_MINUTES || '120', 10);
  return Number.isFinite(parsed) && parsed >= 5 ? parsed : 120;
}

async function releaseStaleOrderReservations() {
  const cutoff = new Date(Date.now() - staleReservationMinutes() * 60 * 1000);
  const staleOrders = await Order.find({
    status: 'pending',
    paymentStatus: 'unpaid',
    inventoryReserved: true,
    inventoryUpdated: { $ne: true },
    // NEVER sweep orders whose UPI transaction id has been submitted: the
    // customer has already paid real money and a human verification taking
    // hours is the NORMAL case — the verify endpoint rejects cancelled
    // orders, so sweeping here strands paid money with no refund path.
    'paymentInfo.status': { $ne: 'pending_verification' },
    $or: [
      { inventoryReservedAt: { $lt: cutoff } },
      { inventoryReservedAt: { $exists: false }, createdAt: { $lt: cutoff } },
      { inventoryReservedAt: null, createdAt: { $lt: cutoff } },
    ],
  }).limit(50);

  let released = 0;
  for (const order of staleOrders) {
    try {
      // Claim the cancellation atomically BEFORE touching inventory. The read
      // above is a snapshot: a customer submitting their UPI reference right
      // now flips paymentInfo.status to pending_verification concurrently, and
      // the old read-modify-save flow only discovered that at save() — after
      // the inventory release had already landed, leaving the order cancelled
      // in memory but paid money in flight (or worse, a VersionError skip with
      // the units already released and the reservation flag still set).
      // Losing the claim means the order is no longer sweepable — skip it.
      const now = new Date();
      const cancellationClaim = await Order.findOneAndUpdate(
        {
          _id: order._id,
          status: 'pending',
          paymentStatus: 'unpaid',
          inventoryReserved: true,
          inventoryUpdated: { $ne: true },
          'paymentInfo.status': { $ne: 'pending_verification' },
        },
        {
          $set: {
            status: 'cancelled',
            cancellation: {
              reason: 'Automatically cancelled after the unpaid inventory reservation expired',
              cancelledAt: now,
              cancelledBy: 'system',
              refundStatus: 'not_applicable',
            },
          },
          $push: {
            timeline: {
              action: 'Reservation Expired',
              details: 'Unpaid order inventory reservation expired and the order was cancelled',
              performedAt: now,
              performedBy: 'System',
            },
          },
        },
        { new: true }
      );
      if (!cancellationClaim) continue;

      // Claim the release-right atomically as well: flipping the reservation
      // flag is what authorizes exactly one release of these units, so a
      // crash mid-sweep can LEAK a reservation (recoverable) but can never
      // double-release it into inflated stock (silent oversell).
      const releaseClaim = await Order.findOneAndUpdate(
        { _id: order._id, inventoryReserved: true },
        { $set: { inventoryReserved: false }, $unset: { inventoryReservedAt: 1 } }
      );
      if (releaseClaim) {
        try {
          await releaseOrderInventory(order);
        } catch (releaseError) {
          console.error(`CRITICAL: swept order ${order._id} cancelled but inventory release failed — units remain reserved until manual repair:`, releaseError.message);
        }
      }
      order.status = 'cancelled';
      order.inventoryReserved = false;
      released += 1;

      // Notify the customer: without this the order silently vanishes hours
      // after checkout and the buyer has no idea why their tracking page
      // shows cancelled. Email failure must never block the release itself.
      try {
        const { sendOrderCancellationEmail } = require('./orderEmails');
        const populated = await order.populate('user', 'email name');
        const recipient = populated.user?.email
          ? populated.user
          : order.guestEmail
            ? { email: order.guestEmail, name: order.guestName || order.shippingAddress?.fullName || 'Customer' }
            : null;
        if (recipient) {
          await sendOrderCancellationEmail(
            recipient,
            order,
            'This order was not paid within the reservation window, so the held stock was released. If you still want these items, place a fresh order — nothing was charged.'
          );
        }
      } catch (emailError) {
        console.error(`Cancellation email failed for swept order ${order._id}:`, emailError.message);
      }
    } catch (error) {
      console.error(`Failed to release stale inventory reservation for order ${order._id}:`, error);
    }
  }
  return released;
}

// Release a cancellation's reservation crash-safely. The naive sequence
// release-then-clear-flag corrupts inventory if the process dies in between:
// the units are already back in stock while the order still says
// inventoryReserved, so any later release path (admin cancel, sweep) would
// restore the same units a second time. Claiming the flag atomically FIRST
// makes the worst case a missing release that a later pass can still perform
// — never a double one.
async function releaseReservationForCancelledOrder(order) {
  if (!order.inventoryReserved || order.inventoryUpdated) return false;
  const Order = require('../models/Order');
  const claim = await Order.findOneAndUpdate(
    { _id: order._id, inventoryReserved: true },
    { $set: { inventoryReserved: false }, $unset: { inventoryReservedAt: 1 } }
  );
  if (!claim) return false;
  try {
    // releaseOrderInventory reports per-item failures in an array rather than
    // throwing — swallowing them here would silently leak the unreleased units.
    const errors = await releaseOrderInventory(order);
    if (errors.length > 0) throw new Error(errors.map((e) => e.message).join('; '));
    return true;
  } catch (error) {
    console.error(`CRITICAL: order ${order._id} cancellation cleared the reservation flag but inventory release failed — manual reconciliation required:`, error);
    return false;
  }
}

// Consume a fulfillment's reservation crash-safely. The naive sequence
// consume-then-flag corrupts inventory when the process dies in between: the
// units are already decremented while the order still says inventoryUpdated
// is false, so the retry consumes them a second time — silent shrink. The
// atomic flag claim FIRST makes a crash leave at worst an unconsumed order
// whose flag a reconciliation pass can see, never a double decrement. A
// failed consume releases the claim so the admin can retry after restocking.
async function consumeReservationForFulfilledOrder(order) {
  if (order.inventoryUpdated) return false;
  const Order = require('../models/Order');
  const claim = await Order.findOneAndUpdate(
    { _id: order._id, inventoryUpdated: { $ne: true } },
    { $set: { inventoryUpdated: true } }
  );
  if (!claim) return false;
  try {
    await consumeOrderInventory(order);
    return true;
  } catch (error) {
    await Order.updateOne(
      { _id: order._id },
      { $set: { inventoryUpdated: false } }
    ).catch(() => {});
    throw error;
  }
}

// Restore a cancelled fulfillment's consumed units crash-safely — same class
// as the release/consume helpers: restore-then-clear-flags means a mid-process
// death leaves the units restored while the order still says consumed, so the
// retry restores them AGAIN (phantom stock). Claim both flags atomically
// first; the worst case becomes a missing restore a later pass can perform.
async function restoreConsumedForCancelledOrder(order) {
  if (!order.inventoryUpdated) return false;
  const Order = require('../models/Order');
  const claim = await Order.findOneAndUpdate(
    { _id: order._id, inventoryUpdated: true },
    { $set: { inventoryUpdated: false, inventoryReserved: false } }
  );
  if (!claim) return false;
  try {
    const errors = await restoreConsumedOrderInventory(order);
    if (errors.length > 0) throw new Error(errors.map((e) => e.message).join('; '));
    return true;
  } catch (error) {
    console.error(`CRITICAL: order ${order._id} cancellation cleared consumption flags but stock restore failed — manual reconciliation required:`, error);
    return false;
  }
}

module.exports = {
  computeVariantLowStock,
  restoreConsumedForCancelledOrder,
  consumeReservationForFulfilledOrder,
  releaseReservationForCancelledOrder,
  reserveOrderInventory,
  consumeOrderInventory,
  restoreConsumedOrderInventory,
  releaseOrderInventory,
  createOrderWithInventory,
  ensureProcessingReservation,
  releaseStaleOrderReservations,
  staleReservationMinutes,
};
