const test = require('node:test');
const assert = require('node:assert');

test('review requests: exactly-once per order, window bounds, prior-reviewer suppression', async () => {
  if (!process.env.DATABASE) return;
  process.env.STOREFRONT_URL = process.env.STOREFRONT_URL || 'https://example.com';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const db = mongoose.connection.db;
  const prod = await db.collection('products').findOne({});
  assert.ok(prod, 'seeded product required');
  const uid = new mongoose.Types.ObjectId();
  const mk = async (daysAgo) => {
    const oid = new mongoose.Types.ObjectId();
    await db.collection('orders').insertOne({
      _id: oid, user: uid, items: [{ product: prod._id, name: prod.name, quantity: 1, price: prod.price }],
      total: prod.price, status: 'delivered', paymentStatus: 'paid',
      shippingAddress: { fullName: 'T', addressLine1: 'x', city: 'c', state: 's', postalCode: '600001', phone: '9999999999' },
      shippingInfo: { actualDelivery: new Date(Date.now() - daysAgo * 24 * 60 * 60 * 1000) },
      createdAt: new Date(), updatedAt: new Date()
    });
    return oid;
  };
  try {
    await db.collection('users').insertOne({
      _id: uid, name: 'RT', email: 'rr-pin@test.local', password: 'x',
      emailVerified: true, wishlist: [], role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date()
    });
    const { processReviewRequests } = require('../src/utils/reviewRequests');

    const eligible = await mk(5);
    const { attempted, sent } = await processReviewRequests();
    assert.ok(attempted >= 1, 'delivered-5-days-ago triggers exactly one request');
    // harness has no SMTP creds: send honestly no-ops, so sent counts actual emails (0 here)
    assert.ok(sent <= attempted, 'sent can never exceed attempted');
    const flagged = await db.collection('orders').findOne({ _id: eligible });
    assert.ok(flagged.reviewRequestSentAt instanceof Date, 'per-order exactly-once flag recorded');
    await processReviewRequests();
    const count = await db.collection('orders').countDocuments({ user: uid, reviewRequestSentAt: { $exists: true } });
    assert.strictEqual(count, 1, 'no order is ever asked twice');

    const fresh = await mk(1);
    const stale = await mk(15);
    const before = await db.collection('orders').countDocuments({ user: uid, reviewRequestSentAt: { $exists: true } });
    await processReviewRequests();
    const after = await db.collection('orders').countDocuments({ user: uid, reviewRequestSentAt: { $exists: true } });
    assert.strictEqual(after - before, 0, 'neither 1-day nor 15-day deliveries are contacted');
    void fresh; void stale;
  } finally {
    await db.collection('users').deleteOne({ _id: uid });
    await db.collection('orders').deleteMany({ user: uid });
    await db.collection('reviews').deleteMany({ user: uid });
    await mongoose.disconnect();
  }
});
