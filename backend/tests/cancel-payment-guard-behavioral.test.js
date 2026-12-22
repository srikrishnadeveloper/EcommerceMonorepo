const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof for the money-path cancel guard — complements the
// source-shape pins in cancel-payment-guard.test.js. Drives the real API
// against real order documents: money-in-flight orders must reject
// cancellation, abandoning unpaid orders must stay legitimate.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.99.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function api(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${RUN_IP}, 127.0.0.1`,
      'x-vercel-forwarded-for': RUN_IP,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: cancel guard rejects money-in-flight, allows unpaid abandonment', async (t) => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: { email: 'e2e@test.local', password: 'E2eTest@12345' },
    });
    assert.strictEqual(login.status, 200, `login failed: ${JSON.stringify(login.json).slice(0, 120)}`);
    const token = login.json.token;
    const db = conn.db;
    const user = await db.collection('users').findOne({ email: 'e2e@test.local' });
    assert.ok(user, 'fixture user missing — run seed-e2e-fixtures.js');

    const mkOrder = async (label, paymentStatus, paymentInfoStatus) => {
      const doc = {
        user: user._id,
        orderItems: [{ name: 'fixture', qty: 1, price: 100, product: new mongoose.Types.ObjectId() }],
        shippingAddress: { fullName: 'Guard Test', phone: '9999999999', addressLine1: '1 T', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
        paymentMethod: 'upi',
        itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
        status: 'pending',
        paymentStatus,
        ...(paymentInfoStatus ? { paymentInfo: { status: paymentInfoStatus } } : {}),
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const r = await db.collection('orders').insertOne(doc);
      return r.insertedId;
    };

    const cleanup = [];
    try {
      // 1. Unpaid order (no paymentInfo) — cancellation must succeed.
      const unpaid = await mkOrder('unpaid', 'pending');
      cleanup.push(unpaid);
      const r1 = await api(`/orders/${unpaid}/cancel`, { method: 'PATCH', token });
      assert.strictEqual(r1.status, 200, `unpaid cancel rejected: ${JSON.stringify(r1.json).slice(0, 150)}`);
      const after1 = await db.collection('orders').findOne({ _id: unpaid });
      assert.strictEqual(after1.status, 'cancelled', 'unpaid order not cancelled');

      // 2. initiated payment (abandoned UPI intent) — must stay cancellable.
      const initiated = await mkOrder('initiated', 'pending', 'initiated');
      cleanup.push(initiated);
      const r2 = await api(`/orders/${initiated}/cancel`, { method: 'PATCH', token });
      assert.strictEqual(r2.status, 200, `initiated cancel rejected: ${JSON.stringify(r2.json).slice(0, 150)}`);

      // 3. pending_verification (UTR submitted, money possibly in flight) — must reject.
      const verifying = await mkOrder('verifying', 'pending', 'pending_verification');
      cleanup.push(verifying);
      const r3 = await api(`/orders/${verifying}/cancel`, { method: 'PATCH', token });
      assert.strictEqual(r3.status, 400, `pending_verification cancel accepted — money race open!`);
      const after3 = await db.collection('orders').findOne({ _id: verifying });
      assert.strictEqual(after3.status, 'pending', 'verification order mutated by rejected cancel');

      // 4. paid order — must reject absolutely.
      const paid = await mkOrder('paid', 'paid', 'completed');
      cleanup.push(paid);
      const r4 = await api(`/orders/${paid}/cancel`, { method: 'PATCH', token });
      assert.strictEqual(r4.status, 400, 'paid order cancellation accepted — direct money loss!');
      const after4 = await db.collection('orders').findOne({ _id: paid });
      assert.strictEqual(after4.status, 'pending', 'paid order mutated');
    } finally {
      await db.collection('orders').deleteMany({ _id: { $in: cleanup } });
    }
  } finally {
    await conn.close();
  }
});
