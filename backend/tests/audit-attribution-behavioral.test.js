const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof: an authenticated admin CANNOT forge audit attribution by
// passing a colleague's identity in the request body. The static pins check
// the derivation exists in source; this drives the real API with a hostile
// body and inspects what was actually written to the order timeline.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.96.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

test('behavioral: forged adminId in body never reaches the audit timeline', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, `admin login failed: ${JSON.stringify(login.json).slice(0, 120)}`);
    const token = login.json.token;

    const db = conn.db;
    const prod = await db.collection('products').insertOne({
      name: `audit-probe-${Date.now()}`, slug: `audit-probe-${Date.now()}`,
      price: 10, stockQuantity: 50, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    ids.push({ product: prod.insertedId });
    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'audit-fixture', quantity: 1, price: 10, itemTotal: 10, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 10, shippingPrice: 0, taxPrice: 0, totalPrice: 10,
      subtotal: 10, total: 10,
      status: 'pending', paymentStatus: 'unpaid',
      createdAt: new Date(), updatedAt: new Date(),
    });
    ids.push(ord.insertedId);

    // hostile body: attempt to attribute the action to a forged colleague
    const res = await api(`/admin/orders/${ord.insertedId}/status`, {
      method: 'PATCH',
      token,
      body: { status: 'processing', adminId: 'forged-colleague', performedBy: 'forged-colleague' },
    });
    assert.strictEqual(res.status, 200, `status update failed: ${JSON.stringify(res.json).slice(0, 200)}`);

    const after = await db.collection('orders').findOne({ _id: ord.insertedId });
    const timeline = after.timeline || after.statusHistory || [];
    const serialized = JSON.stringify(timeline) + JSON.stringify(after);
    assert.ok(!serialized.includes('forged-colleague'),
      `forged identity reached the order record: ${JSON.stringify(timeline).slice(0, 300)}`);
    // positive control: the real admin identity (uitest-admin) SHOULD appear
    // if the endpoint writes attribution at all
    if (timeline.length > 0) {
      assert.ok(serialized.includes('uitest-admin'),
        `expected real admin attribution in timeline: ${JSON.stringify(timeline).slice(0, 300)}`);
    }
  } finally {
    const orderIds = ids.filter((x) => !x.product);
    const prodIds = ids.filter((x) => x.product).map((x) => x.product);
    if (orderIds.length) await conn.db.collection('orders').deleteMany({ _id: { $in: orderIds } });
    if (prodIds.length) await conn.db.collection('products').deleteMany({ _id: { $in: prodIds } });
    await conn.close();
  }
});
