const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of end-to-end checkout money math through real guest
// checkout: subtotal, coupon discount, shipping threshold interaction, and
// the exact final total a customer is charged.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', body } = {}) {
  const ip = `10.87.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: checkout total is exactly subtotal - coupon + shipping-on-discounted', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [], coupons: [], categories: [] };
  try {
    const db = conn.db;
    const suffix = Date.now().toString(36);

    const cat = await db.collection('categories').insertOne({
      name: `math-cat-${suffix}`, slug: `math-cat-${suffix}`, status: 'active',
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.categories.push(cat.insertedId);

    // product priced 30 — below the free-shipping threshold math matters
    const prod = await db.collection('products').insertOne({
      name: `math-probe-${suffix}`, slug: `math-probe-${suffix}`,
      price: 30, stockQuantity: 100, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: cat.insertedId,
      images: [{ url: '/images/x.png', publicId: 'x' }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);

    // 10% coupon
    const cp = await db.collection('coupons').insertOne({
      code: `MATH${suffix}`.toUpperCase().replace(/[^A-Z0-9]/g, 'X'),
      type: 'percent', value: 10, minOrderAmount: 0,
      usageLimit: null, perUserLimit: null, usageCount: 0,
      expiresAt: null, active: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.coupons.push(cp.insertedId);
    const couponDoc = await db.collection('coupons').findOne({ _id: cp.insertedId });

    const guestBody = (quantity, couponCode) => ({
      items: [{ productId: String(prod.insertedId), quantity }],
      shippingAddress: { fullName: 'Probe', phone: '9999999999', addressLine1: '1 T', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      customerEmail: `math-${suffix}-${Math.random().toString(36).slice(2, 6)}@test.local`,
      customerName: 'Probe', customerPhone: '9999999999',
      paymentMethod: 'cod',
      ...(couponCode ? { couponCode } : {}),
    });

    const orderTotal = (json) => json.order?.total ?? json.data?.total ?? json.order?.totalPrice ?? json.data?.totalPrice;

    // 1. no coupon, qty 1: subtotal 30 <= 50 threshold -> shipping 10 -> total 40
    const r1 = await api('/orders/guest', { method: 'POST', body: guestBody(1) });
    assert.strictEqual(r1.status, 201, `plain checkout failed: ${JSON.stringify(r1.json).slice(0, 200)}`);
    const t1 = orderTotal(r1.json);
    assert.strictEqual(t1, 40, `30 + 10 shipping must be 40, got ${t1}`);

    // 2. no coupon, qty 2: subtotal 60 > 50 -> free shipping -> total 60
    const r2 = await api('/orders/guest', { method: 'POST', body: guestBody(2) });
    assert.strictEqual(r2.status, 201);
    const t2 = orderTotal(r2.json);
    assert.strictEqual(t2, 60, `60 free-shipping must be 60, got ${t2}`);

    // 3. coupon crossing the shipping boundary: qty 2 = 60, minus 10% = 54 still
    //    free shipping -> 54. AND qty 1 with coupon: 30 - 3 = 27 + 10 shipping = 37
    const r3 = await api('/orders/guest', { method: 'POST', body: guestBody(2, couponDoc.code) });
    assert.strictEqual(r3.status, 201, `coupon checkout failed: ${JSON.stringify(r3.json).slice(0, 200)}`);
    const t3 = orderTotal(r3.json);
    assert.strictEqual(t3, 54, `60 - 6 coupon + 0 shipping must be 54, got ${t3}`);

    const r4 = await api('/orders/guest', { method: 'POST', body: guestBody(1, couponDoc.code) });
    assert.strictEqual(r4.status, 201);
    const t4 = orderTotal(r4.json);
    assert.strictEqual(t4, 37, `30 - 3 coupon + 10 shipping must be 37, got ${t4} — shipping must price on the DISCOUNTED subtotal`);

    // cleanup orders
    for (const r of [r1, r2, r3, r4]) {
      const oid = r.json.order?._id || r.json.data?._id;
      if (oid) cleanup.orders.push(new mongoose.Types.ObjectId(String(oid)));
    }
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.coupons.length) await db.collection('coupons').deleteMany({ _id: { $in: cleanup.coupons } });
    if (cleanup.categories.length) await db.collection('categories').deleteMany({ _id: { $in: cleanup.categories } });
    await conn.close();
  }
});
