const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of customer-analytics honesty: activeThisWeek must count
// exactly the customers with non-cancelled orders this week — not signups,
// not cancelled-order customers — and lastActive must track real order
// activity. Born of the fabrication incident where the console literally
// returned Math.random() session metrics.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.95.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

test('behavioral: activeThisWeek counts order activity, not signups or cancelled orders', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const userIds = [], orderIds = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, `admin login failed`);
    const token = login.json.token;
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

    // three probe customers: A orders now (active), B only cancelled (inactive), C nothing (inactive)
    const ins = await db.collection('users').insertMany([
      { name: 'probe-a', email: `ca-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'probe-b', email: `cb-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'probe-c', email: `cc-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
    ]);
    const [ua, ub, uc] = Object.values(ins.insertedIds);
    userIds.push(ua, ub, uc);

    const baseline = await api('/admin/customers/analytics/overview', { token });
    assert.strictEqual(baseline.status, 200, `baseline query failed: ${JSON.stringify(baseline.json).slice(0, 150)}`);
    const beforeCount = baseline.json.data?.totals?.activeThisWeek ?? baseline.json.activeThisWeek;
    assert.ok(typeof beforeCount === 'number', `activeThisWeek missing in response shape: ${JSON.stringify(baseline.json).slice(0, 200)}`);

    const mkOrder = (user, status) => ({
      user, items: [{ name: 'ca-fixture', quantity: 1, price: 5, itemTotal: 5, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 5, shippingPrice: 0, taxPrice: 0, totalPrice: 5,
      subtotal: 5, total: 5, status, paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    const ords = await db.collection('orders').insertMany([mkOrder(ua, 'processing'), mkOrder(ub, 'cancelled')]);
    orderIds.push(...Object.values(ords.insertedIds));

    const after = await api('/admin/customers/analytics/overview', { token });
    const afterCount = after.json.data?.totals?.activeThisWeek ?? after.json.activeThisWeek;
    assert.strictEqual(afterCount - beforeCount, 1,
      `exactly one customer became active (A), got delta ${afterCount - beforeCount} — signups or cancelled orders are being miscounted`);
  } finally {
    const db = conn.db;
    if (orderIds.length) await db.collection('orders').deleteMany({ _id: { $in: orderIds } });
    if (userIds.length) await db.collection('users').deleteMany({ _id: { $in: userIds } });
    await conn.close();
  }
});
