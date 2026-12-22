const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral authorization proofs — the IDOR family: one customer's token
// must never read another customer's order, and a customer token must never
// open admin surfaces. Query-scoping is the source pattern; this proves the
// runtime enforcement end-to-end.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const ip = `10.83.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})), text: null };
}

test('behavioral: cross-user order access and customer-token admin access are impossible', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], users: [] };
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const mkUser = async (label) => {
      const email = `authz-${label}-${suffix}@test.local`;
      const ins = await db.collection('users').insertOne({
        name: `authz-${label}`, email, password: bcrypt.hashSync('Probe@12345', 10),
        role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date(),
      });
      cleanup.users.push(ins.insertedId);
      const login = await api('/auth/login', { method: 'POST', body: { email, password: 'Probe@12345' } });
      assert.strictEqual(login.status, 200, `login ${label} failed`);
      return { id: ins.insertedId, token: login.json.token };
    };
    const alice = await mkUser('alice');
    const bob = await mkUser('bob');

    // alice's order
    const ord = await db.collection('orders').insertOne({
      user: alice.id,
      items: [{ name: 'authz-fixture', quantity: 1, price: 100, itemTotal: 100, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'Alice Secret', phone: '9', addressLine1: '1 private lane', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
      subtotal: 100, total: 100, status: 'pending', paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    // 1. alice reads her own order — positive control
    const own = await api(`/orders/${ord.insertedId}`, { token: alice.token });
    assert.strictEqual(own.status, 200, `owner cannot read own order: ${own.status}`);

    // 2. bob cannot read alice's order — the IDOR boundary
    const cross = await api(`/orders/${ord.insertedId}`, { token: bob.token });
    assert.ok([403, 404].includes(cross.status),
      `cross-user order read succeeded with ${cross.status} — IDOR open, addresses/phone numbers exposed!`);

    // 3. bob cannot cancel alice's order either
    const crossCancel = await api(`/orders/${ord.insertedId}/cancel`, { method: 'PATCH', token: bob.token });
    assert.ok([403, 404].includes(crossCancel.status),
      `cross-user cancel succeeded with ${crossCancel.status}!`);
    const afterOrder = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(afterOrder.status, 'pending', 'cross-user cancel mutated the order');

    // 4. bob's customer token cannot reach admin surfaces
    for (const path of ['/admin/orders', '/admin/customers', '/analytics/revenue', '/admin/emails/recipient-groups']) {
      const res = await api(path, { token: bob.token });
      assert.ok([401, 403].includes(res.status),
        `customer token reached admin surface ${path} with ${res.status}!`);
    }

    // 5. alice's order list contains her order; bob's does not
    const aliceList = await api('/orders', { token: alice.token });
    const bobList = await api('/orders', { token: bob.token });
    const aliceIds = JSON.stringify(aliceList.json);
    const bobIds = JSON.stringify(bobList.json);
    assert.ok(aliceIds.includes(String(ord.insertedId)), 'owner list missing own order');
    assert.ok(!bobIds.includes(String(ord.insertedId)), "order list leaks other users' orders!");
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.users.length) await db.collection('users').deleteMany({ _id: { $in: cleanup.users } });
    await conn.close();
  }
});
