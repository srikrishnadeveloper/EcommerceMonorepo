const test = require('node:test');
const assert = require('node:assert/strict');

// Refund double-fire defense — the most severe race in the admin surface:
// concurrent refunds both passed the cumulative-cap validation on their own
// stale copies and BOTH fired the gateway/manual refund before either ledger
// write landed (direct money loss). The leased atomic mutex makes exactly one
// refund process at a time. Same pinning discipline as the return-restock
// race: deterministic database-level claim race + end-to-end behavior.

test('database: 10 concurrent refund-lock claims produce exactly one winner', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const Order = require('../src/models/Order');
    const suffix = Date.now().toString(36);
    const order = await Order.create({
      guestEmail: `refundrace${suffix}@test.local`, guestName: 'Race',
      items: [{ product: new mongoose.Types.ObjectId(), name: 'x', price: 1, quantity: 1, itemTotal: 1 }],
      subtotal: 1, shipping: 0, total: 100,
      shippingAddress: { fullName: 'R', addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      timeline: [],
    });

    // the exact claim shape the controller uses
    const lease = new Date(Date.now() + 5 * 60 * 1000);
    const fire = () => Order.findOneAndUpdate(
      {
        _id: order._id,
        $or: [
          { refundLockUntil: { $exists: false } },
          { refundLockUntil: null },
          { refundLockUntil: { $lt: new Date() } },
        ],
      },
      { $set: { refundLockUntil: lease } }
    );
    const results = await Promise.all(Array.from({ length: 10 }, fire));
    const winners = results.filter(Boolean).length;
    assert.equal(winners, 1, `exactly one of 10 concurrent claims must win — got ${winners}`);

    // lease expiry: an expired lock must be re-claimable (crash recovery)
    await Order.updateOne({ _id: order._id }, { $set: { refundLockUntil: new Date(Date.now() - 1000) } });
    const reclaim = await fire();
    assert.ok(reclaim, 'expired lease must be re-claimable');

    await Order.deleteOne({ _id: order._id });
  } finally {
    await mongoose.disconnect();
  }
});

test('live: concurrent refunds on one order — exactly one succeeds, ledger never overdraws', async () => {
  const base = process.env.E2E_API_URL || 'http://localhost:5099/api';
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const db = mongoose.connection.db;
    const suffix = Date.now().toString(36);
    const Order = require('../src/models/Order');
    const order = await Order.create({
      guestEmail: `refundlive${suffix}@test.local`, guestName: 'Race',
      items: [{ product: new mongoose.Types.ObjectId(), name: 'x', price: 100, quantity: 1, itemTotal: 100 }],
      subtotal: 100, shipping: 0, total: 100,
      shippingAddress: { fullName: 'R', addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      paymentInfo: { method: 'manual_upi', status: 'completed' },
      timeline: [],
    });

    // admin login
    const login = await fetch(`${base}/admin-auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
    });
    assert.equal(login.status, 200, 'admin login must succeed');
    const token = (await login.json()).token;

    const fire = () => fetch(`${base}/admin/orders/${order._id}/refund`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ amount: 60, reason: 'race probe' }),
    });
    const results = await Promise.all([fire(), fire(), fire()]);
    const statuses = results.map((r) => r.status).sort();
    const successes = statuses.filter((s) => s === 200).length;
    // EXACTLY one — at-most-one passes vacuously when the refund endpoint is broken
    assert.equal(successes, 1, `exactly one concurrent refund must succeed — got ${successes} (statuses ${statuses})`);

    const final = await Order.findById(order._id).lean();
    const refunded = final.refundInfo?.totalRefundedAmount || 0;
    assert.equal(refunded, 60, `exactly one 60-unit refund may land — got ${refunded} (upper bound 100 is the overdraw line)`);

    // the lock must be released afterwards — a follow-up refund path is open.
    // Poll rather than read once: the response flushes at res.json() while the
    // release write lands in the handler's finally a moment later — a single
    // read races that window and flakes in CI even though the implementation
    // is correct.
    let lockReleased = false;
    for (let attempt = 0; attempt < 20 && !lockReleased; attempt += 1) {
      const check = await Order.findById(order._id).lean();
      lockReleased = !check.refundLockUntil || new Date(check.refundLockUntil) < new Date(Date.now() + 4 * 60 * 1000);
      if (!lockReleased) await new Promise((resolve) => setTimeout(resolve, 150));
    }
    assert.ok(lockReleased, 'lock released or near-expiry');

    await db.collection('orders').deleteOne({ _id: order._id });
  } finally {
    await mongoose.disconnect();
  }
});
