const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of review integrity: a delivered purchase auto-approves
// as a verified-purchase review; a non-buyer's review lands in the
// moderation queue instead of publishing — fake-review inflation is bounded
// by design, proven end-to-end.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const ip = `10.79.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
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

test('behavioral: verified purchase auto-approves, non-buyer review moderates', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { users: [], orders: [], products: [], reviews: [] };
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const mkUser = async (label) => {
      const email = `rev-${label}-${suffix}@test.local`;
      const ins = await db.collection('users').insertOne({
        name: `rev-${label}`, email, password: bcrypt.hashSync('Probe@12345', 10),
        role: 'user', cart: [], createdAt: new Date(), updatedAt: new Date(),
      });
      cleanup.users.push(ins.insertedId);
      const login = await api('/auth/login', { method: 'POST', body: { email, password: 'Probe@12345' } });
      assert.strictEqual(login.status, 200);
      return { id: ins.insertedId, token: login.json.token };
    };
    const buyer = await mkUser('buyer');
    const nonbuyer = await mkUser('nonbuyer');

    const prod = await db.collection('products').insertOne({
      name: `review-probe-${suffix}`, slug: `review-probe-${suffix}`,
      price: 100, stockQuantity: 10, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    // buyer has a DELIVERED order containing the product
    const ord = await db.collection('orders').insertOne({
      user: buyer.id,
      items: [{ name: 'review-fixture', quantity: 1, price: 100, itemTotal: 100, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
      subtotal: 100, total: 100, status: 'delivered', paymentStatus: 'paid',
      inventoryUpdated: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    const reviewBody = { productId: String(prod.insertedId), rating: 5, title: 'Probe review', comment: 'behavioral probe comment' };

    // 1. buyer's review — verified purchase, auto-approved
    const r1 = await api('/reviews', { method: 'POST', token: buyer.token, body: reviewBody });
    assert.strictEqual(r1.status, 201, `buyer review failed: ${JSON.stringify(r1.json).slice(0, 200)}`);
    const created1 = r1.json.data || r1.json.review || r1.json;
    assert.strictEqual(created1.isVerifiedPurchase, true, 'buyer review not marked verified');
    assert.strictEqual(created1.status, 'approved', `buyer review not auto-approved: ${created1.status}`);
    if (created1._id) cleanup.reviews.push(new mongoose.Types.ObjectId(String(created1._id)));

    // 2. non-buyer's review — must NOT auto-publish: moderation queue
    const r2 = await api('/reviews', { method: 'POST', token: nonbuyer.token, body: { ...reviewBody, rating: 1, title: 'Fake bad review' } });
    assert.strictEqual(r2.status, 201, `non-buyer review failed: ${JSON.stringify(r2.json).slice(0, 200)}`);
    const created2 = r2.json.data || r2.json.review || r2.json;
    assert.strictEqual(created2.isVerifiedPurchase, false, 'non-buyer marked as verified purchase!');
    assert.strictEqual(created2.status, 'pending',
      `non-buyer review auto-published with status ${created2.status} — fake-review inflation is open!`);
    if (created2._id) cleanup.reviews.push(new mongoose.Types.ObjectId(String(created2._id)));
  } finally {
    const db = conn.db;
    for (const [coll, key] of [['reviews', 'reviews'], ['orders', 'orders'], ['products', 'products'], ['users', 'users']]) {
      if (cleanup[key].length) await db.collection(coll).deleteMany({ _id: { $in: cleanup[key] } });
    }
    await conn.close();
  }
});
