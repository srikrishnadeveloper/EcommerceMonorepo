const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the topCustomers contract: cancelled money never
// crowns a customer. A user whose only order is a huge CANCELLED one must
// not appear; a user with large non-cancelled spend must top the list with
// exactly that spend.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.93.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

test('behavioral: topCustomers — cancelled money never crowns a customer', async () => {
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
      { name: 'tc-legit', email: `tc-a-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
      { name: 'tc-cancelled', email: `tc-b-${suffix}@test.local`, password: 'x', role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date() },
    ]);
    const [ua, ub] = Object.values(ins.insertedIds);
    userIds.push(ua, ub);

    const mkOrder = (user, total, status) => ({
      user, items: [{ name: 'tc-fixture', quantity: 1, price: total, itemTotal: total, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: total, shippingPrice: 0, taxPrice: 0, totalPrice: total,
      subtotal: total, total, status, paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    // legit: 900,000 non-cancelled; pretender: 999,999 all cancelled
    const ords = await db.collection('orders').insertMany([
      mkOrder(ua, 500000, 'delivered'), mkOrder(ua, 400000, 'processing'),
      mkOrder(ub, 999999, 'cancelled'),
    ]);
    orderIds.push(...Object.values(ords.insertedIds));

    const res = await api('/analytics/customers', { token });
    assert.strictEqual(res.status, 200, `query failed: ${JSON.stringify(res.json).slice(0, 150)}`);
    const top = res.json.data?.topCustomers || [];
    assert.ok(top.length > 0, 'topCustomers empty — the dead-widget regression is back');

    const legit = top.find((c) => c.email === `tc-a-${suffix}@test.local`);
    const pretender = top.find((c) => c.email === `tc-b-${suffix}@test.local`);
    assert.ok(legit, 'legitimate big spender missing from topCustomers');
    assert.strictEqual(legit.totalSpent, 900000, `spend must sum non-cancelled orders, got ${legit.totalSpent}`);
    assert.strictEqual(legit.orderCount, 2);
    assert.ok(!pretender, 'cancelled-only user crowned as top customer — cancelled money is counting');
    assert.strictEqual(top[0].email, `tc-a-${suffix}@test.local`, 'biggest non-cancelled spender must top the list');
  } finally {
    const db = conn.db;
    if (orderIds.length) await db.collection('orders').deleteMany({ _id: { $in: orderIds } });
    if (userIds.length) await db.collection('users').deleteMany({ _id: { $in: userIds } });
    await conn.close();
  }
});
