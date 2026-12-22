const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof: rejecting a UPI payment releases the order's inventory
// reservation. The original defect — customer told to reorder while the dead
// order's reservation silently shrunk stock forever — is exercised through
// the real admin verify-payment endpoint.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.90.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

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

test('behavioral: payment rejection releases the inventory reservation', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    // product: 10 in stock, 3 reserved by the order under verification
    const prod = await db.collection('products').insertOne({
      name: `rej-test-${Date.now()}`, slug: `rej-test-${Date.now()}`,
      price: 100, stockQuantity: 10, reservedQuantity: 3,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'rej-fixture', quantity: 3, price: 100, itemTotal: 300, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 300, shippingPrice: 0, taxPrice: 0, totalPrice: 300,
      subtotal: 300, total: 300,
      status: 'pending', paymentStatus: 'unpaid',
      paymentInfo: { status: 'pending_verification', utr: `UTR${Date.now()}` },
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    // admin REJECTS the payment — verified: false
    const res = await api('/payment-settings/verify-payment', {
      method: 'POST', token,
      body: { orderId: String(ord.insertedId), verified: false, notes: 'behavioral probe rejection' },
    });
    assert.strictEqual(res.status, 200, `rejection failed: ${JSON.stringify(res.json).slice(0, 200)}`);

    const after = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(after.reservedQuantity, 0,
      `reservation must release on rejection, got ${after.reservedQuantity} — silent shrink regression!`);
    assert.strictEqual(after.stockQuantity, 10, 'stock must be untouched — nothing was ever consumed');

    const orderAfter = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.notStrictEqual(orderAfter.inventoryReserved === true && orderAfter.status !== 'cancelled', true,
      'order must not still claim a live reservation after rejection');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    await conn.close();
  }
});

test('behavioral: payment approval keeps the reservation locked until fulfilment', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    const prod = await db.collection('products').insertOne({
      name: `appr-test-${Date.now()}`, slug: `appr-test-${Date.now()}`,
      price: 100, stockQuantity: 10, reservedQuantity: 3,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const ord = await db.collection('orders').insertOne({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'appr-fixture', quantity: 3, price: 100, itemTotal: 300, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 300, shippingPrice: 0, taxPrice: 0, totalPrice: 300,
      subtotal: 300, total: 300,
      status: 'pending', paymentStatus: 'unpaid',
      paymentInfo: { status: 'pending_verification', utr: `UTR${Date.now()}` },
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    // admin APPROVES the payment — money verified: the reservation must
    // CONSUME (stock down, reservation down), never release-and-leave-stock
    const res = await api('/payment-settings/verify-payment', {
      method: 'POST', token,
      body: { orderId: String(ord.insertedId), verified: true, notes: 'behavioral probe approval' },
    });
    assert.strictEqual(res.status, 200, `approval failed: ${JSON.stringify(res.json).slice(0, 200)}`);

    // inventory lifecycle: reserve at checkout -> consume at DELIVERY.
    // Approval is a money event, not a fulfilment event — the units must stay
    // locked for this customer until the delivered transition consumes them.
    const after = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(after.stockQuantity, 10,
      `stock must not move at approval (nothing shipped yet), got ${after.stockQuantity}`);
    assert.strictEqual(after.reservedQuantity, 3,
      `reservation must survive approval — the units are this customer's until delivery, got ${after.reservedQuantity}`);

    const orderAfter = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(orderAfter.paymentStatus, 'paid', 'approved order must be paid');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    await conn.close();
  }
});
