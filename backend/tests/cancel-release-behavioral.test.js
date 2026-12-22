const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the cancel-release lifecycle link: a customer
// cancelling their own pending order must release its inventory reservation
// exactly — units return to availability, stock untouched (nothing consumed
// yet), and the release is idempotent.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const ip = `10.84.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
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
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: customer cancel releases the reservation exactly once', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [], users: [] };
  try {
    const db = conn.db;
    const bcrypt = require('bcryptjs');
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const email = `cancel-rel-${suffix}@test.local`;
    const uinsert = await db.collection('users').insertOne({
      name: 'cancel-probe', email, password: bcrypt.hashSync('Probe@12345', 10),
      role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.users.push(uinsert.insertedId);

    const login = await api('/auth/login', { method: 'POST', body: { email, password: 'Probe@12345' } });
    assert.strictEqual(login.status, 200, `login failed: ${JSON.stringify(login.json).slice(0, 120)}`);
    const token = login.json.token;

    // product with the reservation the cancelling order holds
    const prod = await db.collection('products').insertOne({
      name: `cancel-probe-${suffix}`, slug: `cancel-probe-${suffix}`,
      price: 100, stockQuantity: 10, reservedQuantity: 2,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const ord = await db.collection('orders').insertOne({
      user: uinsert.insertedId,
      items: [{ name: 'cancel-fixture', quantity: 2, price: 100, itemTotal: 200, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 200, shippingPrice: 0, taxPrice: 0, totalPrice: 200,
      subtotal: 200, total: 200,
      status: 'pending', paymentStatus: 'unpaid',
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    const res = await api(`/orders/${ord.insertedId}/cancel`, { method: 'PATCH', token });
    assert.strictEqual(res.status, 200, `cancel failed: ${JSON.stringify(res.json).slice(0, 200)}`);

    const after = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(after.reservedQuantity, 0,
      `reservation must fully release on cancel, got ${after.reservedQuantity} — silent shrink!`);
    assert.strictEqual(after.stockQuantity, 10,
      `stock must be untouched by a pre-fulfilment cancel, got ${after.stockQuantity} — phantom restore!`);

    const orderAfter = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(orderAfter.status, 'cancelled');
    assert.notStrictEqual(orderAfter.inventoryReserved, true, 'cancelled order must not still claim the reservation');

    // idempotency: a second cancel attempt must not double-release into negative
    const again = await api(`/orders/${ord.insertedId}/cancel`, { method: 'PATCH', token });
    assert.strictEqual(again.status, 400, 'double-cancel accepted');
    const final = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(final.reservedQuantity, 0, `double-release drove reservation negative/corrupt: ${final.reservedQuantity}`);
    assert.strictEqual(final.stockQuantity, 10, 'double-cancel phantom-restocked');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.users.length) await db.collection('users').deleteMany({ _id: { $in: cleanup.users } });
    await conn.close();
  }
});
