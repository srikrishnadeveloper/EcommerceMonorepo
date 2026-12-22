const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral race probe: two simultaneous admin transitions on the same
// order — exactly one may win the atomic claim, the loser gets 409, and the
// inventory effects fire exactly once (never double-released reservations).

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body, ip } = {}) {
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

test('behavioral: concurrent admin transitions — exactly one wins the claim', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const login = await api('/admin-auth/login', { method: 'POST', ip: '10.77.1.1', body: { username: 'uitest-admin', password: 'UiTest@12345' } });
    assert.strictEqual(login.status, 200);
    const token = login.json.token;

    const prod = await db.collection('products').insertOne({
      name: `race-probe-${suffix}`, slug: `race-probe-${suffix}`,
      price: 100, stockQuantity: 5, reservedQuantity: 1,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    const order = await db.collection('orders').insertOne({
      items: [{ name: 'race-fixture', quantity: 1, price: 100, itemTotal: 100, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
      subtotal: 100, total: 100, status: 'pending', paymentStatus: 'unpaid',
      inventoryReserved: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(order.insertedId);

    // Fire both a cancel and a processing transition at the exact same time
    const fire = (status, ipSuffix) =>
      api(`/admin/orders/${order.insertedId}/status`, { method: 'PATCH', token, ip: `10.77.2.${ipSuffix}`, body: { status } });
    const results = await Promise.all([fire('cancelled', 1), fire('processing', 2)]);
    const statuses = results.map(r => r.status).sort();
    const ok = statuses.filter(s => s === 200).length;
    // The loser can surface two honest ways depending on who won: 409 when the
    // atomic version claim fails (both transitions individually legal), or 400
    // when the winner moved the order into a state where the loser's transition
    // is illegal outright (e.g. processing-from-cancelled). Both prove the
    // double-claim race is closed; only a second 200 would be a defect.
    const rejected = statuses.filter(s => s === 409 || s === 400).length;
    assert.strictEqual(ok, 1, `expected exactly one winner, got statuses ${statuses} — double-claim race is open!`);
    assert.ok(rejected === 1, `loser should get 409 conflict or 400 illegal-transition, got statuses ${statuses}`);

    // inventory effect fired exactly once: if cancel won, reservedQuantity
    // dropped by exactly 1 (not 2); verify against fixture baseline
    const prodAfter = await db.collection('products').findOne({ _id: prod.insertedId });
    const orderAfter = await db.collection('orders').findOne({ _id: order.insertedId });
    if (orderAfter.status === 'cancelled') {
      assert.strictEqual(prodAfter.reservedQuantity, 0,
        `reservation double-released or unreleased: ${prodAfter.reservedQuantity} (baseline was 1)`);
    } else {
      assert.strictEqual(prodAfter.reservedQuantity, 1, 'processing winner must not touch reservations');
    }
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    await conn.close();
  }
});
