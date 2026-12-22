const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the verify-payment input guard: a malformed verify
// call (missing the boolean `verified` key — the real-world typo was
// {approved: true}) must 400 WITHOUT moving any state. Before the fix the
// call fell through to the rejection branch and permanently consumed the
// order's pending_verification — a customer's real payment rejected by typo.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const ip = `10.81.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: malformed verify input rejects without consuming verification state', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  const prodIds = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    const prod = await db.collection('products').insertOne({
      name: `guard-probe-${Date.now()}`, slug: `guard-probe-${Date.now()}`,
      price: 100, stockQuantity: 20, reservedQuantity: 1,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    prodIds.push(prod.insertedId);
    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'guard-fixture', quantity: 1, price: 100, itemTotal: 100, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
      subtotal: 100, total: 100,
      status: 'pending', paymentStatus: 'unpaid',
      paymentInfo: { status: 'pending_verification', utr: `UTR${Date.now()}` },
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    ids.push(ord.insertedId);
    const oid = String(ord.insertedId);

    // 1. the original typo shape: {approved: true} — no verified key at all
    const typo = await api('/payment-settings/verify-payment', {
      method: 'POST', token, body: { orderId: oid, approved: true },
    });
    assert.strictEqual(typo.status, 400, `typo-shaped verify did not 400: ${typo.status}`);
    let after = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(after.paymentInfo.status, 'pending_verification',
      `typo consumed the verification state (${after.paymentInfo.status}) — the money-typo flaw is back!`);

    // 2. verified as a truthy non-boolean — must also reject without mutation
    const truthy = await api('/payment-settings/verify-payment', {
      method: 'POST', token, body: { orderId: oid, verified: 'yes' },
    });
    assert.strictEqual(truthy.status, 400, 'string-verified accepted');
    after = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(after.paymentInfo.status, 'pending_verification', 'truthy verify mutated state');

    // 3. positive control: a well-formed verify still works — the guard did
    //    not brick the legitimate path
    const good = await api('/payment-settings/verify-payment', {
      method: 'POST', token, body: { orderId: oid, verified: true, notes: 'positive control' },
    });
    assert.strictEqual(good.status, 200, `legitimate verify broke: ${JSON.stringify(good.json).slice(0, 150)}`);
    after = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(after.paymentStatus, 'paid', 'legitimate approval did not complete');
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    if (prodIds.length) await conn.db.collection('products').deleteMany({ _id: { $in: prodIds } });
    await conn.close();
  }
});
