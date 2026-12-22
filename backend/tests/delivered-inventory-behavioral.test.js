const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof: processing→delivered consumes the reservation. The
// regression — a directly-delivered order left units locked forever as
// invisible shrink — is exercised end-to-end through the real admin API.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.98.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function api(path, { method = 'GET', token, body, admin } = {}) {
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

test('behavioral: direct delivery consumes reservation exactly once', async (t) => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [], users: [] };
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, `admin login failed: ${JSON.stringify(login.json).slice(0, 120)}`);
    const token = login.json.token;

    const db = conn.db;
    // product fixture: 10 in stock, 2 reserved for this order
    const prod = await db.collection('products').insertOne({
      name: `inv-test-${Date.now()}`, slug: `inv-test-${Date.now()}`,
      price: 100, stockQuantity: 10, reservedQuantity: 2,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const uinsert = await db.collection('users').insertOne({
      name: 'behavioral-probe', email: `bhv${Date.now().toString(36)}@test.local`,
      password: 'x', role: 'user', createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.users.push(uinsert.insertedId);
    const user = { _id: uinsert.insertedId };
    const ord = await db.collection('orders').insertOne({
      user: user._id,
      items: [{ name: 'inv-test', quantity: 2, price: 100, itemTotal: 200, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9999999999', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 200, shippingPrice: 0, taxPrice: 0, totalPrice: 200, subtotal: 200, total: 200,
      status: 'processing', paymentStatus: 'unpaid',
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    // direct processing→delivered transition through the real admin endpoint
    const res = await api(`/admin/orders/${ord.insertedId}/status`, {
      method: 'PATCH', token, body: { status: 'delivered' },
    });
    assert.strictEqual(res.status, 200, `delivery rejected: ${JSON.stringify(res.json).slice(0, 200)}`);

    const after = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(after.stockQuantity, 8, `stock should drop 10→8, got ${after.stockQuantity}`);
    assert.strictEqual(after.reservedQuantity, 0, `reservation should release 2→0, got ${after.reservedQuantity}`);

    const orderAfter = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(orderAfter.inventoryUpdated, true, 'consumption flag not set');
    assert.strictEqual(orderAfter.status, 'delivered');

    // idempotency probe: re-consuming must never double-decrement
    const { consumeReservationForFulfilledOrder } = require('../src/utils/orderInventory');
    const again = await consumeReservationForFulfilledOrder(orderAfter);
    assert.strictEqual(again, false, 'second consume must be a no-op');
    const final = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(final.stockQuantity, 8, 'double consumption detected — silent shrink!');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.users.length) await db.collection('users').deleteMany({ _id: { $in: cleanup.users } });
    await conn.close();
  }
});
