const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the cumulative refund cap: partial refunds leave the
// order paid and the endpoint repeatable, so without cumulative enforcement
// two 60% refunds both pass and 120% of the order total goes out — direct
// money loss. Drives the real admin refund endpoint through the sequence.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.88.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

test('behavioral: cumulative refunds can never exceed the order total', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'refund-fixture', quantity: 1, price: 1000, itemTotal: 1000, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 1000, shippingPrice: 0, taxPrice: 0, totalPrice: 1000,
      subtotal: 1000, total: 1000,
      status: 'delivered', paymentStatus: 'paid',
      paymentInfo: { status: 'completed', method: 'upi' },
      inventoryUpdated: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    ids.push(ord.insertedId);
    const oid = String(ord.insertedId);

    // 1. partial refund 600 — must succeed
    const r1 = await api(`/admin/orders/${oid}/refund`, {
      method: 'POST', token, body: { amount: 600, reason: 'probe partial' },
    });
    assert.strictEqual(r1.status, 200, `first partial refund failed: ${JSON.stringify(r1.json).slice(0, 200)}`);

    // 2. second refund of 500 — cumulative 1100 > 1000 — MUST REJECT (the money-loss vector)
    const r2 = await api(`/admin/orders/${oid}/refund`, {
      method: 'POST', token, body: { amount: 500, reason: 'probe over-refund' },
    });
    assert.strictEqual(r2.status, 400,
      `over-refund accepted with status ${r2.status} — 110% payout possible, direct money loss!`);

    // 3. exact remainder 400 — must succeed (cumulative exactly 1000)
    const r3 = await api(`/admin/orders/${oid}/refund`, {
      method: 'POST', token, body: { amount: 400, reason: 'probe remainder' },
    });
    assert.strictEqual(r3.status, 200, `exact-remainder refund rejected: ${JSON.stringify(r3.json).slice(0, 200)}`);

    // 4. any further refund — must reject, the total is fully paid out
    const r4 = await api(`/admin/orders/${oid}/refund`, {
      method: 'POST', token, body: { amount: 1, reason: 'probe one rupee too far' },
    });
    assert.ok([400, 409].includes(r4.status),
      `refund beyond fully-paid-out total accepted with status ${r4.status}!`);

    // 5. the ledger must reflect both refunds cumulatively — no overwrite
    const after = await db.collection('orders').findOne({ _id: ord.insertedId });
    const refunded = after.refundInfo?.totalRefundedAmount
      ?? (after.refundInfo?.amount || 0)
      ?? (after.refunds || []).reduce((s, r) => s + (r.amount || 0), 0);
    assert.strictEqual(refunded, 1000,
      `refund ledger must total exactly 1000 across both partial refunds, got ${refunded} — overwrite corruption!`);
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});

test('behavioral: concurrent identical refunds — exactly one fires', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'race-fixture', quantity: 1, price: 500, itemTotal: 500, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 500, shippingPrice: 0, taxPrice: 0, totalPrice: 500,
      subtotal: 500, total: 500,
      status: 'delivered', paymentStatus: 'paid',
      paymentInfo: { status: 'completed', method: 'upi' },
      inventoryUpdated: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    ids.push(ord.insertedId);
    const oid = String(ord.insertedId);

    // the double-click race: two admins (or one impatient one) fire the same
    // refund simultaneously — the leased mutex must admit exactly one
    const [r1, r2] = await Promise.all([
      api(`/admin/orders/${oid}/refund`, { method: 'POST', token, body: { amount: 500, reason: 'race probe a' } }),
      api(`/admin/orders/${oid}/refund`, { method: 'POST', token, body: { amount: 500, reason: 'race probe b' } }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    const successes = statuses.filter((s) => s === 200).length;
    assert.strictEqual(successes, 1,
      `exactly one concurrent refund may succeed, got statuses ${statuses} — double payout possible!`);

    // ledger: exactly one refund of 500 recorded, never 1000
    const after = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(after.refundInfo?.totalRefundedAmount, 500,
      `double-fire reached the ledger: ${after.refundInfo?.totalRefundedAmount} — money loss!`);
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});
