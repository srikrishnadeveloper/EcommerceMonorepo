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

    const mkProduct = (label, price) => ({
      name: `math-${label}-${suffix}`, slug: `math-${label}-${suffix}`,
      price, stockQuantity: 100, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: cat.insertedId,
      images: [{ url: '/images/x.png', publicId: 'x' }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const prod300 = await db.collection('products').insertOne(mkProduct('p300', 300));
    const prod500 = await db.collection('products').insertOne(mkProduct('p500', 500));
    cleanup.products.push(prod300.insertedId, prod500.insertedId);

    // 20% coupon: large enough to cross the ₹500 free-shipping boundary in
    // the coupon proof, so the test cannot pass if shipping is computed from
    // the pre-discount subtotal.
    const cp = await db.collection('coupons').insertOne({
      code: `MATH${suffix}`.toUpperCase().replace(/[^A-Z0-9]/g, 'X'),
      type: 'percent', value: 20, minOrderAmount: 0,
      usageLimit: null, perUserLimit: null, usageCount: 0,
      expiresAt: null, active: true,
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.coupons.push(cp.insertedId);
    const couponDoc = await db.collection('coupons').findOne({ _id: cp.insertedId });

    const guestBody = (productId, quantity, couponCode) => ({
      items: [{ productId: String(productId), quantity }],
      shippingAddress: { fullName: 'Probe', phone: '9999999999', addressLine1: '1 T', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      customerEmail: `math-${suffix}-${Math.random().toString(36).slice(2, 6)}@test.local`,
      customerName: 'Probe', customerPhone: '9999999999',
      paymentMethod: 'cod',
      ...(couponCode ? { couponCode } : {}),
    });

    const orderTotal = (json) => json.order?.total ?? json.data?.total ?? json.order?.totalPrice ?? json.data?.totalPrice;
    const create = async (productId, quantity, couponCode) => {
      const res = await api('/orders/guest', { method: 'POST', body: guestBody(productId, quantity, couponCode) });
      assert.strictEqual(res.status, 201, `checkout failed: ${JSON.stringify(res.json).slice(0, 200)}`);
      const oid = res.json.order?._id || res.json.data?._id;
      if (oid) cleanup.orders.push(new mongoose.Types.ObjectId(String(oid)));
      return orderTotal(res.json);
    };

    // 1. below ₹500: subtotal 300 + shipping 10 -> total 310
    assert.strictEqual(await create(prod300.insertedId, 1), 310, 'below-threshold order must include flat shipping');

    // 2. above ₹500: subtotal 600 -> free shipping -> total 600
    assert.strictEqual(await create(prod300.insertedId, 2), 600, 'above-threshold order must ship free');

    // 3. exactly ₹500 is not “over ₹500”: subtotal 500 + shipping 10 -> 510
    assert.strictEqual(await create(prod500.insertedId, 1), 510, 'exact-threshold order must still charge shipping');

    // 4. coupon is applied before shipping: 600 - 20% = 480, so shipping returns: 480 + 10 = 490
    assert.strictEqual(await create(prod300.insertedId, 2, couponDoc.code), 490,
      'shipping must be decided from the discounted subtotal');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.coupons.length) await db.collection('coupons').deleteMany({ _id: { $in: cleanup.coupons } });
    if (cleanup.categories.length) await db.collection('categories').deleteMany({ _id: { $in: cleanup.categories } });
    await conn.close();
  }
});
