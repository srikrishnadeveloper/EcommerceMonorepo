const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of the first link in the inventory lifecycle: checkout
// RESERVES units without consuming them. Stock must not move at order time
// (nothing shipped), the reservation must reflect exactly the ordered
// quantity, and an order exceeding available stock must fail cleanly with
// nothing reserved.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', body, ip }) {
  const useIp = ip || `10.89.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `${useIp}, 127.0.0.1`,
      'x-vercel-forwarded-for': useIp,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const guestBody = (productId, quantity, suffix) => ({
  items: [{ productId: String(productId), quantity }],
  shippingAddress: { fullName: 'Probe', phone: '9999999999', addressLine1: '1 T', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
  customerEmail: `guest-${suffix}@test.local`,
  customerName: 'Probe', customerPhone: '9999999999',
  paymentMethod: 'cod',
});

test('behavioral: checkout reserves exactly, consumes nothing, oversell fails clean', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const db = conn.db;
    const suffix = Date.now().toString(36);
    const cat = await db.collection('categories').insertOne({
      name: `probe-cat-${suffix}`, slug: `probe-cat-${suffix}`, status: 'active',
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.categories = [cat.insertedId];
    const prod = await db.collection('products').insertOne({
      name: `checkout-probe-${suffix}`, slug: `checkout-probe-${suffix}`,
      price: 100, stockQuantity: 10, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: cat.insertedId,
      images: [{ url: '/images/x.png', publicId: 'x' }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    // 1. order 4 of 10 — reservation exactly 4, stock untouched at 10
    const r1 = await api('/orders/guest', { method: 'POST', body: guestBody(prod.insertedId, 4, suffix) });
    assert.strictEqual(r1.status, 201, `checkout failed: ${JSON.stringify(r1.json).slice(0, 200)}`);
    const mid = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(mid.reservedQuantity, 4, `reservation must be exactly 4, got ${mid.reservedQuantity}`);
    assert.strictEqual(mid.stockQuantity, 10, `stock must not move at checkout, got ${mid.stockQuantity}`);

    // 2. order 7 more — only 6 available (10 - 4 reserved) — must fail with NOTHING newly reserved
    const r2 = await api('/orders/guest', { method: 'POST', body: guestBody(prod.insertedId, 7, suffix) });
    assert.strictEqual(r2.status, 400, `oversell accepted — the integrity boundary is open! status ${r2.status}`);
    const after = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(after.reservedQuantity, 4,
      `failed checkout leaked a reservation: ${after.reservedQuantity} — silent drift!`);

    // 3. exactly-available order (6) must succeed — the boundary is inclusive
    const r3 = await api('/orders/guest', { method: 'POST', body: guestBody(prod.insertedId, 6, suffix) });
    assert.strictEqual(r3.status, 201, `exactly-available order rejected: ${JSON.stringify(r3.json).slice(0, 150)}`);
    const final = await db.collection('products').findOne({ _id: prod.insertedId });
    assert.strictEqual(final.reservedQuantity, 10, `cumulative reservation must be 10, got ${final.reservedQuantity}`);

    // cleanup the created orders properly through cancellation semantics:
    // these probes hold reservations — delete the orders AND reset the probe
    // product so no phantom drift outlives the test
    const orderIds = [r1.json.order?._id || r1.json.data?._id, r3.json.order?._id || r3.json.data?._id].filter(Boolean);
    cleanup.orders.push(...orderIds.map((id) => new mongoose.Types.ObjectId(String(id))));
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.categories?.length) await db.collection('categories').deleteMany({ _id: { $in: cleanup.categories } });
    await conn.close();
  }
});
