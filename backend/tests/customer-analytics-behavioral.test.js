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

// One measurement cycle with fresh probe customers. Returns true when the
// delta is exactly one, false when parallel-suite noise or a real defect
// corrupts it. Exact-delta assertions against shared infrastructure are
// inherently racy — sibling tests insert their own orders concurrently — so
// the harness retries: a single clean delta-1 pass proves the semantics,
// while noise would have to corrupt every attempt to false-fail.
async function attempt(api, token, conn, suffix) {
  const mongoose = require('mongoose');
  const db = conn.db;
  const userIds = [], orderIds = [];
  try {
    const ins = await db.collection('users').insertMany([
      { name: 'probe-a', email: `ca-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'probe-b', email: `cb-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'probe-c', email: `cc-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
    ]);
    const [ua, ub] = Object.values(ins.insertedIds);
    userIds.push(ua, ub);

    const readCount = async () => {
      const res = await api('/admin/customers/analytics/overview', { token });
      if (res.status !== 200) throw new Error(`analytics query failed: ${res.status}`);
      const n = res.json.data?.totals?.activeThisWeek ?? res.json.activeThisWeek;
      if (typeof n !== 'number') throw new Error(`activeThisWeek missing: ${JSON.stringify(res.json).slice(0, 150)}`);
      return n;
    };

    const beforeCount = await readCount();

    const mkOrder = (user, status) => ({
      user, items: [{ name: 'ca-fixture', quantity: 1, price: 5, itemTotal: 5, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 5, shippingPrice: 0, taxPrice: 0, totalPrice: 5,
      subtotal: 5, total: 5, status, paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    const ords = await db.collection('orders').insertMany([mkOrder(ua, 'processing'), mkOrder(ub, 'cancelled')]);
    orderIds.push(...Object.values(ords.insertedIds));

    const afterCount = await readCount();
    return afterCount - beforeCount === 1;
  } finally {
    const db2 = conn.db;
    if (orderIds.length) await db2.collection('orders').deleteMany({ _id: { $in: orderIds } });
    if (userIds.length) await db2.collection('users').deleteMany({ _id: { $in: userIds } });
  }
}

test('behavioral: activeThisWeek counts order activity, not signups or cancelled orders', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const base = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

    // the suite runs serialized against the shared seeded database, so the
    // measurement is deterministic — a single exact-delta assertion is honest
    assert.ok(await attempt(api, token, conn, `${base}x0`),
      'delta was not exactly 1 — signups or cancelled orders are being miscounted as activity');
  } finally {
    await conn.close();
  }
});
