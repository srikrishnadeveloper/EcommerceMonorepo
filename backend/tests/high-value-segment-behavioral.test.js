const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the high-value segment definition: lifetime
// non-cancelled order value across the threshold counts, a single huge
// CANCELLED order does not. The original dead machinery matched single
// orders >= 50k — literally nobody, forever.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.94.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

const highValueCount = (json) => {
  const groups = json.data || [];
  const hv = groups.find((g) => g.id === 'high_value');
  return hv ? hv.count : undefined;
};

test('behavioral: lifetime small orders count, one huge cancelled order does not', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const userIds = [], orderIds = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;

    const ins = await db.collection('users').insertMany([
      { name: 'hv-a', email: `hv-a-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'hv-b', email: `hv-b-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
    ]);
    const [ua, ub] = Object.values(ins.insertedIds);
    userIds.push(ua, ub);

    const baseline = highValueCount((await api('/admin/emails/recipient-groups', { token })).json);
    assert.ok(typeof baseline === 'number', 'high_value group missing in response');

    const mkOrder = (user, total, status) => ({
      user, items: [{ name: 'hv-fixture', quantity: 1, price: total, itemTotal: total, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: total, shippingPrice: 0, taxPrice: 0, totalPrice: total,
      subtotal: total, total, status, paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    // user A: two small non-cancelled orders totalling 6,100 (over the 5,000 bar)
    // user B: one cancelled order of 99,999 — must NEVER count
    const ords = await db.collection('orders').insertMany([
      mkOrder(ua, 3100, 'delivered'), mkOrder(ua, 3000, 'processing'),
      mkOrder(ub, 99999, 'cancelled'),
    ]);
    orderIds.push(...Object.values(ords.insertedIds));

    const after = highValueCount((await api('/admin/emails/recipient-groups', { token })).json);
    assert.strictEqual(after - baseline, 1,
      `exactly one new high-value customer expected (lifetime 6100 over bar), delta was ${after - baseline} — either small-order lifetime is not summing or cancelled money is counting`);
  } finally {
    const db = conn.db;
    if (orderIds.length) await db.collection('orders').deleteMany({ _id: { $in: orderIds } });
    if (userIds.length) await db.collection('users').deleteMany({ _id: { $in: userIds } });
    await conn.close();
  }
});
