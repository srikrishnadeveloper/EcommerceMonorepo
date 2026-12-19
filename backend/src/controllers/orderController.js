const Order = require('../models/Order');
const User = require('../models/User');
const Product = require('../models/Product');
const Category = require('../models/Category');
const { sendOrderConfirmationEmail } = require('../utils/orderEmails');
const { generateGuestAccessToken, hashGuestAccessToken, guestAccessTokenMatches } = require('../utils/guestAccess');
const { shippingForSubtotal, parseOrderQuantity, resolveItemUnitPrice } = require('../utils/orderPricing');
const { buildOrderTrackingPayload } = require('../utils/orderTracking');
const { validateOrderInventory } = require('../utils/inventory');
const { createOrderWithInventory, releaseOrderInventory } = require('../utils/orderInventory');
const { isNonEmptyString, isObjectIdString } = require('../utils/inputValidation');
const { redeemCoupon, releaseRedemption, releaseRedemptionForOrder } = require('../utils/coupons');
const { notifyOwner } = require('../utils/ownerNotify');
const { escapeHtml } = require('../utils/htmlEscape');
const { canonicalOrderFingerprint, acquireCheckoutGuard, releaseCheckoutGuard } = require('../utils/checkoutGuard');


const roundMoney = (value) => Math.round(value * 100) / 100;



/**
 * Redeem a requested coupon against the computed pre-discount subtotal.
 * Returns { discount, redemption } or { error }. The redemption is already
 * committed atomically when returned, so callers MUST release it if order
 * creation subsequently fails.
 */
async function redeemRequestedCoupon(couponCode, subtotal, identity) {
  if (couponCode === undefined || couponCode === null || couponCode === '') {
    return { discount: 0, redemption: null };
  }
  if (typeof couponCode !== 'string' || couponCode.trim().length > 40) {
    return { error: 'Invalid coupon code' };
  }
  const redemption = await redeemCoupon(couponCode, subtotal, identity);
  if (redemption.error) return { error: redemption.error };
  return { discount: redemption.discount, redemption };
}

async function releaseCouponRedemption(redemption) {
  if (redemption?.coupon?._id) {
    await releaseRedemption(redemption.coupon._id, redemption.usageKey);
  }
}

// Format guards are intentionally international-lenient: the store ships
// primarily within India but accepts other countries, so postal codes allow
// alphanumeric styles (UK/CA) and phones allow international formats.
const PHONE_PATTERN = /^\+?[0-9][0-9\s()\-]{5,18}[0-9]$/;
const POSTAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\s\-]{2,9}$/;

// paymentInfo.method must reflect the checkout choice — without this every
// order defaulted to 'card' regardless of UPI/COD selection, corrupting admin
// views and payment emails. Values mirror the Order schema enum; 'upi' is the
// storefront's label for the manual-UPI flow.
const PAYMENT_METHODS = ['card', 'upi', 'net_banking', 'wallet', 'cod', 'razorpay', 'manual_upi'];
// Manual UPI is owner-verified: large unpaid manual-UPI orders are a fraud vector,
// so the checkout UI caps them at Rs 2,000. That cap was client-side only — anyone
// could POST a Rs 50,000 manual-UPI order straight to the API. Enforced here too.
const MANUAL_UPI_MAX_TOTAL = 2000;
const manualUpiCapError = (paymentMethod, total) => {
  const info = paymentInfoForMethod(paymentMethod);
  if (info && info.method === 'manual_upi' && total > MANUAL_UPI_MAX_TOTAL) {
    return `Manual UPI payment is available only for orders up to Rs ${MANUAL_UPI_MAX_TOTAL}. Choose another payment method for this order.`;
  }
  return null;
};

const paymentInfoForMethod = (paymentMethod) => {
  if (typeof paymentMethod !== 'string') return undefined;
  const normalized = paymentMethod.trim().toLowerCase();
  if (!PAYMENT_METHODS.includes(normalized)) return undefined;
  return { method: normalized === 'upi' ? 'manual_upi' : normalized, status: 'initiated' };
};

const shippingAddressIsValid = (shippingAddress) => {
  if (!shippingAddress || typeof shippingAddress !== 'object' || Array.isArray(shippingAddress)) return false;
  const required = ['fullName', 'addressLine1', 'city', 'state', 'postalCode', 'phone'];
  if (!required.every(field => isNonEmptyString(shippingAddress[field], 200))) return false;
  if (!POSTAL_PATTERN.test(String(shippingAddress.postalCode).trim())) return false;
  const phoneDigits = String(shippingAddress.phone).replace(/[^0-9]/g, '');
  if (!PHONE_PATTERN.test(String(shippingAddress.phone).trim()) || phoneDigits.length < 7 || phoneDigits.length > 15) return false;
  const optional = ['addressLine2', 'country'];
  return optional.every(field => shippingAddress[field] === undefined || shippingAddress[field] === null || typeof shippingAddress[field] === 'string' && shippingAddress[field].length <= 200);
};

const normalizedVariantSelection = (item) => {
  const selectedColor = item?.selectedColor === undefined || item?.selectedColor === null ? '' : item.selectedColor;
  const selectedSize = item?.selectedSize === undefined || item?.selectedSize === null ? '' : item.selectedSize;
  if (typeof selectedColor !== 'string' || selectedColor.length > 100 || typeof selectedSize !== 'string' || selectedSize.length > 100) return null;
  return { selectedColor, selectedSize };
};

// Disabled categories hide products from the storefront; checkout must enforce
// the same boundary because otherwise a stale cart link or leaked product id
// can still purchase intentionally unpublished inventory.
const isProductPubliclyOrderable = async (product) => {
  if (!product || !product.inStock) return false;
  const category = await Category.findById(product.categoryId).select('status');
  return Boolean(category && category.status === 'active');
};

// Registered customers get the plain tracking link in their confirmation
// email; guests get the tokenized variant (built in createGuestOrder where the
// plaintext token still exists). Returns undefined when no storefront origin
// is configured so templates simply omit the button.
const trackingUrlForOrder = (order) => {
  const base = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  return base ? `${base}/order-tracking/${order._id}` : undefined;
};

// Create order directly from product selection (for direct checkout)
const createDirectOrder = async (req, res) => {
  try {
    const { productId, quantity = 1, shippingAddress, selectedColor = '', selectedSize = '' } = req.body;

    // Validate required fields
    if (!productId || !shippingAddress) {
      return res.status(400).json({
        success: false,
        message: 'Product ID and shipping address are required'
      });
    }

    // Validate shipping address fields
    if (!shippingAddressIsValid(shippingAddress)) {
      return res.status(400).json({
        success: false,
        message: 'Missing or invalid shipping address fields'
      });
    }

    const quantityValue = parseOrderQuantity(quantity);
    if (!quantityValue) {
      return res.status(400).json({
        success: false,
        message: 'Quantity must be a whole number within the allowed order limit'
      });
    }

    // Get product details
    const product = await Product.findById(productId);
    if (!(await isProductPubliclyOrderable(product))) {
      return res.status(400).json({
        success: false,
        message: 'Product not available'
      });
    }

    const inventoryError = validateOrderInventory(product, quantityValue, selectedSize, selectedColor);
    if (inventoryError) {
      return res.status(400).json({
        success: false,
        message: inventoryError
      });
    }

    // Calculate totals. Coupon redemption is atomic; it must be released if
    // order creation fails below.
    const unitPrice = resolveItemUnitPrice(product, selectedSize, selectedColor);
    const itemTotal = unitPrice * quantityValue;
    const subtotal = itemTotal;

    // same idempotency guard as the other order-creation paths
    const fingerprint = canonicalOrderFingerprint({
      payer: `user:${req.user.id}`,
      items: [{ productId, quantity: quantityValue, selectedColor, selectedSize }],
      shippingAddress,
    });
    const guardAcquired = await acquireCheckoutGuard(fingerprint);
    if (!guardAcquired) {
      return res.status(409).json({
        success: false,
        message: 'This order is already being processed — check your orders before trying again'
      });
    }
    let guardReleased = false;
    const releaseGuard = async () => {
      if (guardReleased) return;
      guardReleased = true;
      await releaseCheckoutGuard(fingerprint);
    };

    const couponResult = await redeemRequestedCoupon(req.body.couponCode, subtotal, { userId: req.user.id });
    if (couponResult.error) {
      await releaseGuard();
      return res.status(400).json({ success: false, message: couponResult.error });
    }
    const discount = couponResult.discount || 0;
    const discountedSubtotal = roundMoney(subtotal - discount);
    const shipping = shippingForSubtotal(discountedSubtotal);
    const total = roundMoney(discountedSubtotal + shipping);

    // Create order item
    const orderItem = {
      product: product._id,
      name: product.name,
      price: unitPrice,
      image: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : undefined,
      quantity: quantityValue,
      itemTotal,
      selectedColor,
      selectedSize
    };

    // Create order
    let order;
    try {
      order = await createOrderWithInventory({
        user: req.user.id,
        items: [orderItem],
        subtotal,
        discount,
        couponCode: couponResult.redemption ? couponResult.redemption.coupon.code : '',
        shipping,
        total,
        status: 'pending',
        paymentStatus: 'unpaid',
        shippingAddress: {
          ...shippingAddress,
          country: shippingAddress.country || 'United States'
        }
      });
    } catch (creationError) {
      await releaseCouponRedemption(couponResult.redemption);
      await releaseGuard();
      throw creationError;
    }

    // Populate the order with product details for response
    await order.populate('items.product', 'name images category');
    await order.populate('user', 'name email');

    // Send order confirmation email
    try {
      await sendOrderConfirmationEmail(order.user, order, { trackingUrl: trackingUrlForOrder(order) });
    } catch (emailError) {
      console.error('Order confirmation email failed:', emailError);
      // Don't fail order creation if email fails
    }

    return res.status(201).json({
      success: true,
      data: order,
      message: 'Order created successfully'
    });
  } catch (error) {
    console.error('Create direct order error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Create order from current cart
const createOrderFromCart = async (req, res) => {
  let restoreCartOnFailure = null;
  try {
    const { shippingAddress } = req.body;

    // Validate shipping address if provided
    if (shippingAddress) {
      if (!shippingAddressIsValid(shippingAddress)) {
        return res.status(400).json({
          success: false,
          message: 'Missing or invalid shipping address fields'
        });
      }
    }

    // Atomic cart claim: the FIRST concurrent checkout request empties the
    // cart and receives its contents in one operation; a double-submit or
    // second-tab duplicate sees an empty cart and stops here. Before this
    // fix the flow read the cart, ordered, and cleared it afterwards — two
    // concurrent submissions both passed the non-empty check and BOTH became
    // orders whenever stock was plentiful (verified: the inventory atomics
    // protect stock counts, never order duplication). The claimed contents
    // are restored verbatim on any failure below, so a failed checkout never
    // loses the customer's cart.
    const claimed = await User.findOneAndUpdate(
      { _id: req.user.id, 'cart.0': { $exists: true } },
      { $set: { cart: [], cartUpdatedAt: new Date() } },
      { new: false }
    );
    if (!claimed) {
      const stillThere = await User.findById(req.user.id).select('_id');
      if (!stillThere) {
        return res.status(400).json({ success: false, message: 'User not found' });
      }
      return res.status(400).json({ success: false, message: 'Cart is empty' });
    }

    // raw snapshot for restoration — populate() below mutates product refs
    // into documents, which must never be written back into the cart array
    const rawCartSnapshot = claimed.cart.map((item) => item.toObject());

    let cartRestored = false;
    const restoreClaimedCart = async () => {
      if (cartRestored) return;
      cartRestored = true;
      try {
        await User.updateOne(
          { _id: req.user.id },
          { $push: { cart: { $each: rawCartSnapshot } }, $set: { cartUpdatedAt: new Date() } }
        );
      } catch (restoreError) {
        console.error('Cart restoration after failed checkout failed:', restoreError);
      }
    };
    restoreCartOnFailure = restoreClaimedCart;

    await claimed.populate('cart.product');
    const user = claimed;

    if (!user.cart || user.cart.length === 0) {
      return res.status(400).json({ success: false, message: 'Cart is empty' });
    }

    // Filter out any cart items with null products
    const validCartItems = user.cart.filter(item => item.product && item.product._id);

    if (validCartItems.length === 0) {
      await restoreClaimedCart();
      return res.status(400).json({ success: false, message: 'No valid items in cart' });
    }

    let subtotal = 0;
    for (const item of validCartItems) {
      const quantity = parseOrderQuantity(item.quantity);
      if (!quantity) {
        await restoreClaimedCart();
        return res.status(400).json({
          success: false,
          message: `Invalid quantity for ${item.product.name || 'a cart item'}. Update the cart and try again.`
        });
      }
      if (!(await isProductPubliclyOrderable(item.product))) {
        await restoreClaimedCart();
        return res.status(400).json({
          success: false,
          message: `${item.product.name || 'A cart item'} is no longer available`
        });
      }
      const inventoryError = validateOrderInventory(item.product, quantity, item.selectedSize, item.selectedColor);
      if (inventoryError) {
        await restoreClaimedCart();
        return res.status(400).json({
          success: false,
          message: inventoryError
        });
      }
    }

    const items = validCartItems.map((item) => {
      const product = item.product;
      const price = resolveItemUnitPrice(product, item.selectedSize, item.selectedColor);
      const quantity = parseOrderQuantity(item.quantity);
      const itemTotal = price * quantity;
      subtotal += itemTotal;
      return {
        product: product._id,
        name: product.name || 'Unknown Product',
        price: price,
        image: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : undefined,
        quantity: quantity,
        itemTotal,
        selectedColor: item.selectedColor || '',
        selectedSize: item.selectedSize || '',
      };
    });

    const couponResult = await redeemRequestedCoupon(req.body.couponCode, subtotal, { userId: req.user.id });
    if (couponResult.error) {
      await restoreClaimedCart();
      return res.status(400).json({ success: false, message: couponResult.error });
    }
    const discount = couponResult.discount || 0;
    const discountedSubtotal = roundMoney(subtotal - discount);
    const shipping = shippingForSubtotal(discountedSubtotal);
    const total = roundMoney(discountedSubtotal + shipping);

    const orderData = {
      user: user._id,
      items,
      subtotal,
      discount,
      couponCode: couponResult.redemption ? couponResult.redemption.coupon.code : '',
      shipping,
      total,
      status: 'pending',
      paymentStatus: 'unpaid',
    };

    // Add shipping address if provided
    if (shippingAddress) {
      orderData.shippingAddress = {
        ...shippingAddress,
        country: shippingAddress.country || 'United States'
      };
    }

    let order;
    try {
      order = await createOrderWithInventory(orderData);
    } catch (creationError) {
      await releaseCouponRedemption(couponResult.redemption);
      await restoreClaimedCart();
      throw creationError;
    }

    // Populate the order with product details and user info for email
    await order.populate('items.product', 'name images category');
    await order.populate('user', 'name email');

    // the cart was already emptied by the atomic claim at the start — a
    // second clearing write here could erase items the customer added in
    // another tab while the order processed

    // Send order confirmation email
    try {
      await sendOrderConfirmationEmail(order.user, order, { trackingUrl: trackingUrlForOrder(order) });
    } catch (emailError) {
      console.error('Order confirmation email failed:', emailError);
      // Don't fail order creation if email fails
    }

    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    if (restoreCartOnFailure) {
      await restoreCartOnFailure();
    }
    console.error('Create order error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Get current user's orders
const getMyOrders = async (req, res) => {
  try {
    const orders = await Order.find({ user: req.user.id })
      .sort({ createdAt: -1 });
    return res.status(200).json({ success: true, data: orders });
  } catch (error) {
    console.error('Get orders error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// Get a single order
const getOrderById = async (req, res) => {
  try {
    const order = await Order.findOne({ _id: req.params.id, user: req.user.id });
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    console.error('Get order error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};


// Payment states in which self-service cancellation must not fire: the
// customer has either paid, claims to have paid (UPI reference awaiting store
// verification), or has a razorpay capture in flight. Cancelling in any of
// these states strands money or destroys the verification trail — the exact
// contradictory cancelled+pending_verification state the sweep protection
// already guards against. Everything else (initiated, pending_cod, failed)
// remains cancellable: abandoning an unpaid order is legitimate.
const CANCEL_BLOCKING_PAYMENT_STATES = ['authorized', 'pending_verification', 'paid_inventory_review', 'paid_cancelled_review', 'completed'];

// Update order status (user can cancel pending orders)
const cancelMyOrder = async (req, res) => {
  try {
    // The cancellation must be a single conditional write: a read-then-write
    // sequence races with payment verification, so a payment completing
    // mid-cancel could have its 'processing' status silently overwritten back
    // to cancelled — money captured, order dead, no review flag. Claim the
    // order atomically instead; if the update matches nothing, either the
    // order doesn't exist or it already left 'pending'.
    const order = await Order.findOneAndUpdate(
      {
        _id: req.params.id,
        user: req.user.id,
        status: 'pending',
        paymentStatus: { $ne: 'paid' },
        $or: [
          { 'paymentInfo.status': { $exists: false } },
          { 'paymentInfo.status': { $nin: CANCEL_BLOCKING_PAYMENT_STATES } },
        ],
      },
      { $set: { status: 'cancelled' } },
      { new: true }
    );
    if (!order) {
      const existing = await Order.findOne({ _id: req.params.id, user: req.user.id }).select('_id status paymentStatus');
      if (!existing) {
        return res.status(404).json({ success: false, message: 'Order not found' });
      }
      return res.status(400).json({ success: false, message: 'This order can no longer be cancelled — it is already being processed or a payment is being verified' });
    }
    if (order.inventoryReserved && !order.inventoryUpdated) {
      await releaseOrderInventory(order);
      order.inventoryReserved = false;
      await order.save();
    }
    await releaseRedemptionForOrder(order);
    // Confirmation email — a cancellation with no written record leaves the
    // customer unsure whether the click worked. Fire-and-forget: email failure
    // must never fail the cancellation.
    try {
      const { sendOrderCancellationEmail } = require('../utils/orderEmails');
      const recipient = { name: req.user.name || order.shippingAddress?.fullName || 'Customer', email: req.user.email };
      if (recipient.email) sendOrderCancellationEmail(recipient, order, 'Cancelled at your request').catch(() => {});
    } catch (_) {}
    return res.status(200).json({ success: true, data: order });
  } catch (error) {
    console.error('Cancel order error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// Guest self-service cancellation, gated by the same capability token that
// authorizes tracking. Guests are the majority of shoppers in a small store
// and previously had to email support to cancel a duplicate or mistaken order.
// Same atomic claim as cancelMyOrder: the conditional write cannot race with
// payment verification. Never reveals whether an order id exists without the
// token — uniform 404s, exactly like the read endpoints.
const cancelGuestOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { accessToken = '' } = req.body || {};
    if (!accessToken) {
      return res.status(400).json({ success: false, message: 'Guest access token is required to cancel a guest order' });
    }
    const orderWithHash = await Order.findOne({ _id: id }).select('+guestAccessTokenHash');
    if (!orderWithHash || !guestAccessTokenMatches(orderWithHash, accessToken)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const order = await Order.findOneAndUpdate(
      {
        _id: id,
        status: 'pending',
        paymentStatus: { $ne: 'paid' },
        $or: [
          { 'paymentInfo.status': { $exists: false } },
          { 'paymentInfo.status': { $nin: CANCEL_BLOCKING_PAYMENT_STATES } },
        ],
      },
      { $set: { status: 'cancelled' } },
      { new: true }
    );
    if (!order) {
      return res.status(400).json({ success: false, message: 'This order can no longer be cancelled — a payment is being verified or it is already being processed' });
    }
    if (order.inventoryReserved && !order.inventoryUpdated) {
      await releaseOrderInventory(order);
      order.inventoryReserved = false;
      await order.save();
    }
    await releaseRedemptionForOrder(order);
    try {
      const { sendOrderCancellationEmail } = require('../utils/orderEmails');
      const recipient = { name: order.shippingAddress?.fullName || 'Customer', email: order.guestEmail };
      if (recipient.email) sendOrderCancellationEmail(recipient, order, 'Cancelled at your request').catch(() => {});
    } catch (_) {}
    const responseOrder = order.toObject();
    delete responseOrder.guestAccessTokenHash;
    return res.status(200).json({ success: true, data: responseOrder });
  } catch (error) {
    console.error('Cancel guest order error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// Request a return for a guest order — token-gated like guest cancellation.
// Guests are most shoppers; without this their only recourse for a wrong or
// damaged delivery is the contact form, which the owner then has to manually
// reconcile with the order anyway. Same business rules as the registered path.
const requestGuestReturn = async (req, res) => {
  try {
    const { id } = req.params;
    const { accessToken = '', message = '' } = req.body || {};
    if (!accessToken) {
      return res.status(400).json({ success: false, message: 'Guest access token is required to request a return' });
    }
    if (!message || !String(message).trim()) {
      return res.status(400).json({ success: false, message: 'Please provide a reason for the return' });
    }
    if (String(message).trim().length > 2000) {
      return res.status(400).json({ success: false, message: 'Return reason is too long' });
    }
    const order = await Order.findOne({ _id: id }).select('+guestAccessTokenHash');
    if (!order || !guestAccessTokenMatches(order, accessToken)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    if (order.status !== 'delivered') {
      return res.status(400).json({ success: false, message: 'Only delivered orders can be returned' });
    }
    if (order.returnRequest?.requested) {
      return res.status(400).json({ success: false, message: 'A return request has already been submitted for this order' });
    }

    // Same window logic as the registered path: recorded delivery first,
    // delivered timeline entry next, updatedAt only as a legacy last resort.
    const deliveredEntry = (order.timeline || []).find((entry) => entry.newValue === 'delivered' || entry.action === 'delivered');
    const deliveredDate = order.shippingInfo?.actualDelivery || deliveredEntry?.performedAt || order.updatedAt;
    const daysSinceDelivery = Math.floor((Date.now() - new Date(deliveredDate)) / (1000 * 60 * 60 * 24));
    if (daysSinceDelivery > 30) {
      return res.status(400).json({ success: false, message: 'Return period has expired (30 days from delivery)' });
    }

    order.returnRequest = {
      requested: true,
      message: String(message).trim(),
      requestedAt: new Date(),
      status: 'pending'
    };
    order.timeline.push({
      action: 'return_requested',
      details: `Return requested: ${String(message).trim()}`,
      performedAt: new Date(),
      performedBy: 'customer'
    });
    await order.save();

    const orderNumber = order._id.toString().slice(-8);
    notifyOwner({
      subject: `Return requested for order #${orderNumber}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333;">Return request</h2>
          <p style="color: #666; font-size: 14px;">Order <strong>#${orderNumber}</strong> — a guest customer has requested a return.</p>
          <div style="background: #f8f8f8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 14px; color: #333; white-space: pre-wrap;">${escapeHtml(String(message).trim().slice(0, 800))}</div>
          <p style="color: #888; font-size: 13px;">Approve or reject it in the admin panel — approved returns restock inventory automatically.</p>
        </div>
      `,
      message: `Return requested for order #${orderNumber} (guest)`
    });

    return res.status(200).json({
      success: true,
      message: 'Return request submitted successfully',
      data: { orderId: order._id, returnRequest: order.returnRequest }
    });
  } catch (error) {
    console.error('Guest return request error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// Get order tracking information
const getOrderTracking = async (req, res) => {
  try {
    const order = await Order.findOne({
      _id: req.params.id,
      user: req.user.id
    }).populate('items.product', 'name images');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    return res.status(200).json({
      success: true,
      data: buildOrderTrackingPayload(order)
    });
  } catch (error) {
    console.error('Get order tracking error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Create reorder from existing order
const reorderFromOrder = async (req, res) => {
  try {
    const originalOrder = await Order.findOne({
      _id: req.params.id,
      user: req.user.id
    }).populate('items.product');

    if (!originalOrder) {
      return res.status(404).json({
        success: false,
        message: 'Original order not found'
      });
    }

    // Reorders must be priced and validated against the current catalog. Reusing
    // historical prices/items would let stale carts purchase changed/disabled
    // inventory at old prices and would bypass the normal reservation lifecycle.
    const unavailableItems = [];
    const items = [];
    let subtotal = 0;

    for (const item of originalOrder.items) {
      const product = item.product;
      if (!product || !(await isProductPubliclyOrderable(product))) {
        unavailableItems.push(item.name || product?.name || 'Unknown product');
        continue;
      }

      const quantity = parseOrderQuantity(item.quantity);
      if (!quantity) {
        unavailableItems.push(`${item.name || product.name || 'A product'} (invalid quantity)`);
        continue;
      }

      const selectedColor = typeof item.selectedColor === 'string' ? item.selectedColor : '';
      const selectedSize = typeof item.selectedSize === 'string' ? item.selectedSize : '';
      const inventoryError = validateOrderInventory(product, quantity, selectedSize, selectedColor);
      if (inventoryError) {
        unavailableItems.push(`${item.name || product.name || 'A product'} (${inventoryError})`);
        continue;
      }

      const price = resolveItemUnitPrice(product, selectedSize, selectedColor);
      const itemTotal = price * quantity;
      subtotal += itemTotal;
      items.push({
        product: product._id,
        name: product.name || item.name || 'Unknown Product',
        price,
        image: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : undefined,
        quantity,
        itemTotal,
        selectedColor,
        selectedSize
      });
    }

    if (unavailableItems.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Some items are no longer available: ${unavailableItems.join(', ')}`
      });
    }

    const shipping = shippingForSubtotal(subtotal);
    const total = subtotal + shipping;

    const newOrder = await createOrderWithInventory({
      user: req.user.id,
      items,
      subtotal,
      shipping,
      total,
      status: 'pending',
      paymentStatus: 'unpaid',
      shippingAddress: originalOrder.shippingAddress,
      isReorder: true,
      originalOrderId: originalOrder._id,
      timeline: [{
        action: 'Order Created',
        details: `Reorder created from order #${originalOrder._id.toString().slice(-8)} using current catalog pricing`,
        performedAt: new Date(),
        performedBy: req.user.id
      }]
    });
    await newOrder.populate('items.product', 'name images category');
    await newOrder.populate('user', 'name email');

    // Send confirmation email
    try {
      await sendOrderConfirmationEmail(newOrder.user, newOrder, { trackingUrl: trackingUrlForOrder(newOrder) });
    } catch (emailError) {
      console.error('Reorder confirmation email failed:', emailError);
    }

    return res.status(201).json({
      success: true,
      data: newOrder,
      message: 'Reorder created successfully'
    });
  } catch (error) {
    console.error('Reorder error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Get order statistics for user dashboard
const getMyOrderStats = async (req, res) => {
  try {
    const userId = req.user.id;

    const orders = await Order.find({ user: userId });

    const stats = {
      totalOrders: orders.length,
      totalSpent: orders
        .filter(order => order.paymentStatus === 'paid' && order.status !== 'cancelled')
        .reduce((sum, order) => sum + order.total, 0),
      statusCounts: {
        pending: orders.filter(o => o.status === 'pending').length,
        processing: orders.filter(o => o.status === 'processing').length,
        shipped: orders.filter(o => o.status === 'shipped').length,
        delivered: orders.filter(o => o.status === 'delivered').length,
        cancelled: orders.filter(o => o.status === 'cancelled').length
      },
      recentOrders: orders
        .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
        .slice(0, 5)
        .map(order => ({
          _id: order._id,
          status: order.status,
          total: order.total,
          createdAt: order.createdAt,
          itemCount: order.items.length
        }))
    };

    return res.status(200).json({
      success: true,
      data: stats
    });
  } catch (error) {
    console.error('Get order stats error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Request a return for an order
const requestReturn = async (req, res) => {
  try {
    const userId = req.user.id;
    const { id: orderId } = req.params;
    const { message } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a reason for the return'
      });
    }

    const order = await Order.findOne({ _id: orderId, user: userId });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (order.status !== 'delivered') {
      return res.status(400).json({
        success: false,
        message: 'Only delivered orders can be returned'
      });
    }

    if (order.returnRequest?.requested) {
      return res.status(400).json({
        success: false,
        message: 'A return request has already been submitted for this order'
      });
    }

    // Check if within 30 days of delivery. updatedAt is NOT acceptable as the
    // primary fallback: it bumps on every admin note, status touch and timeline
    // push, so any order that keeps being modified has a perpetually renewing
    // return window. Prefer the recorded delivery timestamp, then the delivered
    // timeline entry (status transitions always write one), then updatedAt only
    // as a last resort for legacy orders with neither.
    const deliveredEntry = (order.timeline || []).find((entry) => entry.newValue === 'delivered' || entry.action === 'delivered');
    const deliveredDate = order.shippingInfo?.actualDelivery || deliveredEntry?.performedAt || order.updatedAt;
    const daysSinceDelivery = Math.floor((Date.now() - new Date(deliveredDate)) / (1000 * 60 * 60 * 24));

    if (daysSinceDelivery > 30) {
      return res.status(400).json({
        success: false,
        message: 'Return period has expired (30 days from delivery)'
      });
    }

    order.returnRequest = {
      requested: true,
      message: message.trim(),
      requestedAt: new Date(),
      status: 'pending'
    };

    // Add to timeline
    order.timeline.push({
      action: 'return_requested',
      details: `Return requested: ${message.trim()}`,
      performedAt: new Date(),
      performedBy: 'customer'
    });

    await order.save();

    const orderNumber = order._id.toString().slice(-8);
    notifyOwner({
      subject: `Return requested for order #${orderNumber}`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333;">Return request</h2>
          <p style="color: #666; font-size: 14px;">Order <strong>#${orderNumber}</strong> — a customer has requested a return.</p>
          <div style="background: #f8f8f8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 14px; color: #333; white-space: pre-wrap;">${escapeHtml(message.trim().slice(0, 800))}</div>
          <p style="color: #888; font-size: 13px;">Approve or reject it in the admin panel — approved returns restock inventory automatically.</p>
        </div>
      `,
      message: `Return requested for order #${orderNumber}`
    });

    return res.status(200).json({
      success: true,
      message: 'Return request submitted successfully',
      data: {
        orderId: order._id,
        returnRequest: order.returnRequest
      }
    });
  } catch (error) {
    console.error('Request return error:', error);
    return res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Create guest order (no authentication required)

// Validate a client-supplied items array against the live catalog and build
// order items with authoritative pricing. Shared by guest and authenticated
// multi-item checkout so the two paths can never diverge.
async function buildValidatedOrderItems(items) {
  if (!items || !Array.isArray(items) || items.length === 0) {
    return { error: 'Order items are required' };
  }
  if (items.length > 20) {
    return { error: 'Invalid order input' };
  }
  let subtotal = 0;
  const orderItems = [];
  for (const item of items) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || !isObjectIdString(item.productId)) {
      return { error: 'Invalid order item input' };
    }
    const variantSelection = normalizedVariantSelection(item);
    if (!variantSelection) {
      return { error: 'Invalid variant selection' };
    }
    const product = await Product.findById(item.productId);
    if (!(await isProductPubliclyOrderable(product))) {
      return { error: 'A product in this order is not available' };
    }
    const price = resolveItemUnitPrice(product, variantSelection.selectedSize, variantSelection.selectedColor);
    const quantity = parseOrderQuantity(item.quantity);
    if (!quantity) {
      return { error: 'Invalid quantity in order' };
    }
    const inventoryError = validateOrderInventory(product, quantity, variantSelection.selectedSize, variantSelection.selectedColor);
    if (inventoryError) {
      return { error: inventoryError };
    }
    const itemTotal = price * quantity;
    subtotal += itemTotal;
    orderItems.push({
      product: product._id,
      name: product.name,
      price,
      image: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : undefined,
      quantity,
      itemTotal,
      selectedColor: variantSelection.selectedColor,
      selectedSize: variantSelection.selectedSize
    });
  }
  return { orderItems, subtotal };
}

// Create authenticated multi-item order from client-side cart
const createUserOrderFromItems = async (req, res) => {
  try {
    const { items, shippingAddress, orderNotes, paymentMethod } = req.body;

    if (!shippingAddress || !shippingAddressIsValid(shippingAddress)) {
      return res.status(400).json({ success: false, message: 'Missing or invalid shipping address fields' });
    }
    const customerFieldsValid = [orderNotes, paymentMethod]
      .every(value => value === undefined || value === null || (typeof value === 'string' && value.length <= 500));
    if (!customerFieldsValid) {
      return res.status(400).json({ success: false, message: 'Invalid order input' });
    }

    const built = await buildValidatedOrderItems(items);
    if (built.error) {
      return res.status(400).json({ success: false, message: built.error });
    }
    const { orderItems, subtotal } = built;

    // idempotency guard: the items-based checkout carries no consumable
    // server-side state, so without this two concurrent identical submissions
    // both become orders (the double-click/retry race). Keyed on the exact
    // order shape; failure paths release it so correct-and-retry works.
    const fingerprint = canonicalOrderFingerprint({
      payer: `user:${req.user.id}`,
      items,
      shippingAddress,
    });
    const guardAcquired = await acquireCheckoutGuard(fingerprint);
    if (!guardAcquired) {
      return res.status(409).json({
        success: false,
        message: 'This order is already being processed — check your orders before trying again'
      });
    }
    let guardReleased = false;
    const releaseGuard = async () => {
      if (guardReleased) return;
      guardReleased = true;
      await releaseCheckoutGuard(fingerprint);
    };

    const couponResult = await redeemRequestedCoupon(req.body.couponCode, subtotal, { userId: req.user.id });
    if (couponResult.error) {
      await releaseGuard();
      return res.status(400).json({ success: false, message: couponResult.error });
    }
    const discount = couponResult.discount || 0;
    const discountedSubtotal = roundMoney(subtotal - discount);
    const shipping = shippingForSubtotal(discountedSubtotal);
    const total = roundMoney(discountedSubtotal + shipping);

    const capError = manualUpiCapError(paymentMethod, total);
    if (capError) {
      await releaseCouponRedemption(couponResult.redemption);
      await releaseGuard();
      return res.status(400).json({ success: false, message: capError });
    }

    let order;
    try {
      order = await createOrderWithInventory({
        user: req.user.id,
        items: orderItems,
        subtotal,
        discount,
        couponCode: couponResult.redemption ? couponResult.redemption.coupon.code : '',
        shipping,
        total,
        status: 'pending',
        paymentStatus: 'unpaid',
        shippingAddress: {
          ...shippingAddress,
          country: shippingAddress.country || 'India'
        },
        paymentInfo: paymentInfoForMethod(paymentMethod),
        customerNotes: orderNotes || undefined
      });
    } catch (creationError) {
      await releaseCouponRedemption(couponResult.redemption);
      await releaseGuard();
      throw creationError;
    }

    await order.populate('items.product', 'name images category');
    return res.status(201).json({ success: true, data: order });
  } catch (error) {
    console.error('Create user order error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Server Error'
    });
  }
};

const createGuestOrder = async (req, res) => {
  try {
    const { items, shippingAddress, customerEmail, customerName, customerPhone, orderNotes, paymentMethod } = req.body;

    // Validate required fields
    if (!items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Order items are required' });
    }
    if (!shippingAddress) {
      return res.status(400).json({ success: false, message: 'Shipping address is required' });
    }
    if (!customerEmail) {
      return res.status(400).json({ success: false, message: 'Customer email is required' });
    }

    if (!shippingAddressIsValid(shippingAddress)) {
      return res.status(400).json({
        success: false,
        message: 'Missing or invalid shipping address fields'
      });
    }

    if (items.length > 20 || !isNonEmptyString(customerEmail, 254) || !/^\S+@\S+\.\S+$/.test(customerEmail.trim())) {
      return res.status(400).json({ success: false, message: 'Invalid guest order input' });
    }
    const customerFieldsValid = [customerName, customerPhone, orderNotes, paymentMethod]
      .every(value => value === undefined || value === null || (typeof value === 'string' && value.length <= 500));
    if (!customerFieldsValid) {
      return res.status(400).json({ success: false, message: 'Invalid guest order input' });
    }

    // Validate and build order items from product IDs
    let subtotal = 0;
    const orderItems = [];
    for (const item of items) {
      if (!item || typeof item !== 'object' || Array.isArray(item) || !isObjectIdString(item.productId)) {
        return res.status(400).json({ success: false, message: 'Invalid order item input' });
      }
      const variantSelection = normalizedVariantSelection(item);
      if (!variantSelection) {
        return res.status(400).json({ success: false, message: 'Invalid variant selection' });
      }
      const product = await Product.findById(item.productId);
      if (!(await isProductPubliclyOrderable(product))) {
        return res.status(400).json({ success: false, message: 'A product in this order is not available' });
      }
      const price = resolveItemUnitPrice(product, variantSelection.selectedSize, variantSelection.selectedColor);
      const quantity = parseOrderQuantity(item.quantity);
      if (!quantity) {
        return res.status(400).json({ success: false, message: `Invalid quantity for ${product.name}` });
      }
      const inventoryError = validateOrderInventory(product, quantity, variantSelection.selectedSize, variantSelection.selectedColor);
      if (inventoryError) {
        return res.status(400).json({ success: false, message: inventoryError });
      }
      const itemTotal = price * quantity;
      subtotal += itemTotal;
      orderItems.push({
        product: product._id,
        name: product.name,
        price,
        image: Array.isArray(product.images) && product.images.length > 0 ? product.images[0] : undefined,
        quantity,
        itemTotal,
        selectedColor: variantSelection.selectedColor,
        selectedSize: variantSelection.selectedSize
      });
    }

    const normalizedGuestEmail = String(customerEmail).trim().toLowerCase();

    // same idempotency guard as the account checkout — guest double-clicks
    // and retry storms produced duplicate orders exactly the same way
    const fingerprint = canonicalOrderFingerprint({
      payer: `guest:${normalizedGuestEmail}`,
      items,
      shippingAddress,
    });
    const guardAcquired = await acquireCheckoutGuard(fingerprint);
    if (!guardAcquired) {
      return res.status(409).json({
        success: false,
        message: 'This order is already being processed — please wait a moment or check your email before trying again'
      });
    }
    let guardReleased = false;
    const releaseGuard = async () => {
      if (guardReleased) return;
      guardReleased = true;
      await releaseCheckoutGuard(fingerprint);
    };

    const couponResult = await redeemRequestedCoupon(req.body.couponCode, subtotal, { guestEmail: normalizedGuestEmail });
    if (couponResult.error) {
      await releaseGuard();
      return res.status(400).json({ success: false, message: couponResult.error });
    }
    const discount = couponResult.discount || 0;
    const discountedSubtotal = roundMoney(subtotal - discount);
    const shipping = shippingForSubtotal(discountedSubtotal);
    const total = roundMoney(discountedSubtotal + shipping);

    const capError = manualUpiCapError(paymentMethod, total);
    if (capError) {
      await releaseCouponRedemption(couponResult.redemption);
      await releaseGuard();
      return res.status(400).json({ success: false, message: capError });
    }

    const guestAccessToken = generateGuestAccessToken();
    let order;
    try {
      order = await createOrderWithInventory({
        items: orderItems,
        subtotal,
        discount,
        couponCode: couponResult.redemption ? couponResult.redemption.coupon.code : '',
        shipping,
        total,
        status: 'pending',
        paymentStatus: 'unpaid',
        guestEmail: normalizedGuestEmail,
        guestAccessTokenHash: hashGuestAccessToken(guestAccessToken),
        guestName: customerName || shippingAddress.fullName,
        guestPhone: customerPhone || shippingAddress.phone,
        customerNotes: orderNotes || undefined,
        shippingAddress: {
          ...shippingAddress,
          country: shippingAddress.country || 'India'
        },
        paymentInfo: paymentInfoForMethod(paymentMethod)
      });
    } catch (creationError) {
      await releaseCouponRedemption(couponResult.redemption);
      await releaseGuard();
      throw creationError;
    }

    await order.populate('items.product', 'name images category');

    // Guests have no account, so this confirmation email is their only durable
    // proof-of-purchase beyond the access token. Send it just like registered orders.
    try {
      const storeBaseUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
      await sendOrderConfirmationEmail(
        { email: normalizedGuestEmail, name: order.guestName || 'Customer' },
        order,
        storeBaseUrl
          ? { trackingUrl: `${storeBaseUrl}/order-tracking/${order._id}#token=${encodeURIComponent(guestAccessToken)}` }
          : {}
      );
    } catch (emailError) {
      console.error('Guest order confirmation email failed:', emailError);
      // Don't fail order creation if email fails
    }

    const responseOrder = order.toObject();
    // This is the only time the plaintext capability token is exposed. Clients
    // need it for subsequent guest order/payment proof; only its hash is stored.
    delete responseOrder.guestAccessTokenHash;
    responseOrder.guestAccessToken = guestAccessToken;
    return res.status(201).json({ success: true, data: responseOrder });
  } catch (error) {
    console.error('Create guest order error:', error);
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Recover guest order access by email. Guests who lose their confirmation
// email have no other path back to their tracking link: the plaintext access
// token exists only in that email (only its hash is stored), so recovery must
// rotate the token — generating a fresh one invalidates every older link,
// which is the correct security posture for a recovery flow. Responds
// uniformly whether or not the order matches so the endpoint cannot be used
// to enumerate buyer emails or order ids.
const recoverGuestOrderAccess = async (req, res) => {
  const uniform = {
    success: true,
    message: 'If an order matches that email and order number, a fresh tracking link is on its way.'
  };
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const orderRef = String(req.body?.orderId || '').trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !/^[a-f0-9]{6,24}$/i.test(orderRef)) {
      return res.status(200).json(uniform);
    }

    let order = null;
    if (isObjectIdString(orderRef) && orderRef.length === 24) {
      order = await Order.findOne({ _id: orderRef, guestEmail: email });
    } else {
      // Customers know their order as the 8-character suffix printed in the
      // confirmation email, not the full Mongo id. Email-scoped scan, then
      // suffix match — bounded because a guest email owns few orders.
      const candidates = await Order.find({ guestEmail: email }).select('_id').limit(50);
      const match = candidates.find((c) => c._id.toString().toLowerCase().endsWith(orderRef));
      if (match) order = await Order.findById(match._id);
    }

    if (order) {
      const freshToken = generateGuestAccessToken();
      order.guestAccessTokenHash = hashGuestAccessToken(freshToken);
      await order.save({ validateBeforeSave: false });
      const storeBaseUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
      if (storeBaseUrl) {
        try {
          await order.populate('items.product', 'name images category');
          await sendOrderConfirmationEmail(
            { email, name: order.guestName || 'Customer' },
            order,
            { trackingUrl: `${storeBaseUrl}/order-tracking/${order._id}#token=${encodeURIComponent(freshToken)}` }
          );
        } catch (emailError) {
          console.error('Guest recovery email failed:', emailError.message);
        }
      }
    }
    return res.status(200).json(uniform);
  } catch (error) {
    console.error('Guest order recovery error:', error.message);
    return res.status(200).json(uniform);
  }
};

// Get guest order by ID and access token (legacy email fallback; no auth required)
const getGuestOrder = async (req, res) => {
  try {
    const { id } = req.params;
    const { accessToken = '' } = req.query;
    // The legacy email-only fallback was removed: guest order ids are
    // time-ordered Mongo ids, so email+id enumeration exposed full customer
    // PII (address, phone, items). Guests who only have an old email link use
    // POST /api/orders/guest/recover, which emails a fresh tokenized link.
    if (!accessToken) {
      return res.status(400).json({ success: false, message: 'Guest access token is required to view a guest order' });
    }
    const query = { _id: id };
    const order = await Order.findOne(query)
      .select('+guestAccessTokenHash')
      .populate('items.product', 'name images category');
    if (order && accessToken && !guestAccessTokenMatches(order, accessToken)) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    const responseOrder = order.toObject();
    delete responseOrder.guestAccessTokenHash;
    return res.status(200).json({ success: true, data: responseOrder });
  } catch (error) {
    console.error('Get guest order error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};


// Get guest order tracking by ID and access token (legacy email fallback; no auth required)
const getGuestOrderTracking = async (req, res) => {
  try {
    const { id } = req.params;
    const { accessToken = '' } = req.query;
    if (!accessToken) {
      return res.status(400).json({ success: false, message: 'Guest access token is required to track a guest order' });
    }
    const query = { _id: id };

    const order = await Order.findOne(query)
      .select('+guestAccessTokenHash')
      .populate('items.product', 'name images category');
    if (!order || (accessToken && !guestAccessTokenMatches(order, accessToken))) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    return res.status(200).json({
      success: true,
      data: buildOrderTrackingPayload(order)
    });
  } catch (error) {
    console.error('Get guest order tracking error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

module.exports = {
  createDirectOrder,
  createOrderFromCart,
  getMyOrders,
  getOrderById,
  cancelMyOrder,
  getOrderTracking,
  reorderFromOrder,
  getMyOrderStats,
  requestReturn,
  createGuestOrder,
  recoverGuestOrderAccess,
  createUserOrderFromItems,
  getGuestOrder,
  getGuestOrderTracking,
  cancelGuestOrder,
  requestGuestReturn,
  manualUpiCapError
};






