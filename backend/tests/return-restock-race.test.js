const test = require('node:test');
const assert = require('node:assert/strict');

// Return-restock double-fire defense. The pre-fix race was structural: two
// concurrent approvals each hold their OWN copy of the order document, so
// both pass the in-memory `restocked` flag check no matter how the event loop
// interleaves — and the loser's inventory increments land before its
// version-conflicting save fails. Whether a given environment reproduces it
// is mongo-latency timing, so this file pins the DEFENSE deterministically
// instead of chasing the timing: (1) the atomic claim the controller uses
// produces exactly one winner under a 10-way concurrent database race, and
// (2) end-to-end, two concurrent approvals restock exactly once.

test('database: 10 concurrent restock claims produce exactly one winner', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const Order = require('../src/models/Order');
    const suffix = Date.now().toString(36);
    const order = await Order.create({
      guestEmail: `claimrace${suffix}@test.local`, guestName: 'Race',
      items: [{ product: new mongoose.Types.ObjectId(), name: 'x', price: 1, quantity: 1, itemTotal: 1 }],
      subtotal: 1, shipping: 0, total: 1,
      shippingAddress: { fullName: 'R', addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      returnRequest: { requested: true, message: 'x', requestedAt: new Date(), status: 'pending' },
      timeline: [],
    });

    // the exact filter/update the controller uses for its atomic claim
    const fire = () => Order.findOneAndUpdate(
      { _id: order._id, 'returnRequest.restocked': { $ne: true } },
      { $set: { 'returnRequest.restocked': true } }
    );
    const results = await Promise.all(Array.from({ length: 10 }, fire));
    const winners = results.filter(Boolean).length;
    assert.equal(winners, 1, `exactly one of 10 concurrent claims must win — got ${winners}`);

    await Order.deleteOne({ _id: order._id });
  } finally {
    await mongoose.disconnect();
  }
});

test('live: concurrent return approvals restock exactly once', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const db = mongoose.connection.db;
    const suffix = Date.now().toString(36);

    const Product = require('../src/models/Product');
    const Order = require('../src/models/Order');

    const category = await db.collection('categories').findOne({ slug: 'e2e-fixtures' })
      || await db.collection('categories').findOne({});
    assert.ok(category, 'a category must exist for the fixture');
    const product = await Product.create({
      name: `Restock Race ${suffix}`, slug: `restock-race-${suffix}`,
      price: 100, description: 'race pin fixture',
      category: category?.name || 'E2E Fixtures', categoryId: category?._id,
      images: ['/images/placeholder.svg'], inStock: true, stockQuantity: 10,
    });

    const order = await Order.create({
      guestEmail: `retrace${suffix}@test.local`, guestName: 'Race',
      items: [{ product: product._id, name: product.name, price: 100, quantity: 4, itemTotal: 400 }],
      subtotal: 400, shipping: 0, total: 400,
      shippingAddress: { fullName: 'R', addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      // Mirror the real lifecycle: a delivered order consumed its inventory at
      // fulfillment, and consumption is what legitimizes restock-on-return.
      // Without these flags the fixture models an impossible order and the
      // consumption-verified restock guard (correctly) refuses.
      inventoryReserved: true, inventoryUpdated: true,
      returnRequest: { requested: true, message: 'race probe', requestedAt: new Date(), status: 'pending' },
      timeline: [],
    });

    // Two admins approve concurrently — the exact double-click shape.
    const { types } = require('node:util');
    const handler = require('../src/controllers/adminOrderController').respondToReturn;
    assert.ok(handler, 'respondToReturn must be exported');

    function fakeReq() {
      return {
        params: { id: order._id.toString() },
        body: { status: 'approved', adminResponse: 'race' },
        user: { id: new mongoose.Types.ObjectId().toString() },
      };
    }
    function fakeRes() {
      return {
        statusCode: 200, body: null,
        status(code) { this.statusCode = code; return this; },
        json(payload) { this.body = payload; return this; },
      };
    }

    const before = await Product.findById(product._id);
    const stockBefore = before.stockQuantity;

    const resA = new fakeRes(); const resB = new fakeRes();
    await Promise.all([
      handler(fakeReq(), resA).catch((e) => { resA.error = e; }),
      handler(fakeReq(), resB).catch((e) => { resB.error = e; }),
    ]);

    const after = await Product.findById(product._id);
    const delta = after.stockQuantity - stockBefore;
    assert.equal(delta, 4, `exactly one restock of 4 units must land — got delta ${delta} (double-restock race if 8)`);

    await Order.deleteOne({ _id: order._id });
    await Product.deleteOne({ _id: product._id });
  } finally {
    await mongoose.disconnect();
  }
});
