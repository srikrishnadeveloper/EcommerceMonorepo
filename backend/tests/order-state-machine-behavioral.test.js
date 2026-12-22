const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the order state machine: legal forward transitions
// succeed (pending→processing→shipped→delivered), backwards jumps reject,
// terminal states are terminal, and impossible skips reject — the machine
// that guards inventory effects can't be bypassed by arbitrary status writes.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const ip = `10.78.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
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

async function adminToken() {
  const r = await api('/admin-auth/login', { method: 'POST', body: { username: 'uitest-admin', password: 'UiTest@12345' } });
  assert.strictEqual(r.status, 200, 'admin login failed — is the harness seeded?');
  return r.json.token;
}

test('behavioral: order state machine rejects backwards/illegal transitions', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const token = await adminToken();

    const prod = await db.collection('products').insertOne({
      name: `sm-probe-${suffix}`, slug: `sm-probe-${suffix}`,
      price: 100, stockQuantity: 5, reservedQuantity: 1,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const mkOrder = async (status) => {
      const ins = await db.collection('orders').insertOne({
        items: [{ name: 'sm-fixture', quantity: 1, price: 100, itemTotal: 100, product: prod.insertedId }],
        shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
        paymentMethod: 'cod', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
        subtotal: 100, total: 100, status, paymentStatus: 'unpaid',
        inventoryReserved: true,
        createdAt: new Date(), updatedAt: new Date(),
      });
      cleanup.orders.push(ins.insertedId);
      return ins.insertedId;
    };
    const transition = (id, status) =>
      api(`/admin/orders/${id}/status`, { method: 'PATCH', token, body: { status } });

    // 1. legal forward path: pending → processing → shipped → delivered
    const fwd = await mkOrder('pending');
    for (const step of ['processing', 'shipped', 'delivered']) {
      const r = await transition(fwd, step);
      assert.strictEqual(r.status, 200, `legal transition to ${step} rejected: ${JSON.stringify(r.json).slice(0, 150)}`);
    }
    const finalDoc = await db.collection('orders').findOne({ _id: fwd });
    assert.strictEqual(finalDoc.status, 'delivered');

    // 2. backwards jump: delivered → processing must reject
    const back = await transition(fwd, 'processing');
    assert.strictEqual(back.status, 400, `backwards transition delivered→processing accepted!`);
    const stillDelivered = await db.collection('orders').findOne({ _id: fwd });
    assert.strictEqual(stillDelivered.status, 'delivered', 'rejected transition still mutated state!');

    // 3. illegal skip: pending → delivered must reject
    const skipOrder = await mkOrder('pending');
    const skip = await transition(skipOrder, 'delivered');
    assert.strictEqual(skip.status, 400, `illegal skip pending→delivered accepted!`);

    // 4. terminal: cancelled order accepts no further transition
    const cancelOrder = await mkOrder('cancelled');
    const term = await transition(cancelOrder, 'processing');
    assert.strictEqual(term.status, 400, `terminal cancelled→processing accepted!`);
    const stillCancelled = await db.collection('orders').findOne({ _id: cancelOrder });
    assert.strictEqual(stillCancelled.status, 'cancelled');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    await conn.close();
  }
});
