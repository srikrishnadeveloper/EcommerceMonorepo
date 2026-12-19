const test = require('node:test');
const assert = require('node:assert/strict');

// Reservation-sweep race defense. The unpaid-reservation sweeper used to
// release inventory BEFORE discovering at save() whether the order was still
// sweepable — a customer submitting their UPI reference in the same instant
// flipped the order to pending_verification, the sweep's save version-failed,
// and the units were already released while the order marched on to
// verification (inventory drift, potential oversell). The sweep now claims
// the cancellation atomically first and claims the release-right with an
// atomic flag flip: exactly one release per reservation, never a sweep of a
// payment-in-flight order.

async function makeFixtures(mongoose, suffix) {
  const Order = require('../src/models/Order');
  const Product = require('../src/models/Product');
  const Category = require('../src/models/Category');
  const category = (await Category.findOne({ slug: 'e2e-fixtures' })) || (await Category.findOne({}));
  const product = await Product.create({
    name: `SweepRace ${suffix}`, price: 10, categoryId: category._id,
    category: category.name, description: 'sweep race fixture',
    stockQuantity: 3, reservedQuantity: 2, trackInventory: true, inStock: true,
  });
  const mkOrder = async (extra = {}) => Order.create({
    guestEmail: `sweeprace${suffix}@test.local`, guestName: 'Race',
    items: [{ product: product._id, name: 'x', price: 10, quantity: 2, itemTotal: 20 }],
    subtotal: 20, shipping: 0, total: 20,
    shippingAddress: { fullName: 'R', addressLine1: `3 Sweep ${suffix}`, city: 'c', state: 's', postalCode: '1', phone: '9' },
    paymentMethod: 'upi', paymentStatus: 'unpaid', status: 'pending',
    inventoryReserved: true,
    inventoryReservedAt: new Date(Date.now() - 6 * 60 * 1000),
    timeline: [],
    ...extra,
  });
  return { Order, Product, product, mkOrder };
}

test('database: 5 concurrent sweep runs cancel exactly once and release exactly once', async () => {
  if (!process.env.DATABASE) return;
  process.env.ORDER_INVENTORY_RESERVATION_MINUTES = '5';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const suffix = Date.now().toString(36);
    const { Order, Product, product, mkOrder } = await makeFixtures(mongoose, suffix);
    const order = await mkOrder();
    const { releaseStaleOrderReservations } = require('../src/utils/orderInventory');

    const before = await Product.findById(product._id);
    // NOTE: the sweeps scan the whole shared database, so per-run release
    // counts are not a usable signal — the exact-once invariants below are
    // the real pins (a double-claim would corrupt both).
    await Promise.all(Array.from({ length: 5 }, () => releaseStaleOrderReservations()));

    const after = await Product.findById(product._id);
    const finalOrder = await Order.findById(order._id);
    assert.equal(finalOrder.status, 'cancelled');
    const expiryEntries = (finalOrder.timeline || []).filter((t) => t.action === 'Reservation Expired').length;
    assert.equal(expiryEntries, 1, `exactly one expiry timeline entry — got ${expiryEntries}`);
    // inventory model: reserving increments reservedQuantity only (stockQuantity
    // is untouched until consumption), so a correct release drops reservedQuantity
    // exactly once and never moves stockQuantity at all.
    assert.equal(
      after.stockQuantity, before.stockQuantity,
      `release must not touch stockQuantity — got ${before.stockQuantity} -> ${after.stockQuantity}`
    );
    assert.equal(
      before.reservedQuantity - after.reservedQuantity, 2,
      `reservation must be released exactly once — got ${before.reservedQuantity - after.reservedQuantity}`
    );

    await Order.deleteOne({ _id: order._id });
    await Product.deleteOne({ _id: product._id });
  } finally {
    await mongoose.disconnect();
  }
});

test('database: an order with a submitted UPI reference is never swept', async () => {
  if (!process.env.DATABASE) return;
  process.env.ORDER_INVENTORY_RESERVATION_MINUTES = '5';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const suffix = `pv${Date.now().toString(36)}`;
    const { Order, Product, product, mkOrder } = await makeFixtures(mongoose, suffix);
    const order = await mkOrder({
      paymentInfo: { method: 'manual_upi', status: 'pending_verification', upiTransactionId: 'TESTUTR12345' },
    });
    const { releaseStaleOrderReservations } = require('../src/utils/orderInventory');

    await releaseStaleOrderReservations();
    const finalOrder = await Order.findById(order._id);
    assert.equal(finalOrder.status, 'pending', 'payment-in-flight orders must never be swept');
    assert.equal(finalOrder.inventoryReserved, true);

    await Order.deleteOne({ _id: order._id });
    await Product.deleteOne({ _id: product._id });
  } finally {
    await mongoose.disconnect();
  }
});
