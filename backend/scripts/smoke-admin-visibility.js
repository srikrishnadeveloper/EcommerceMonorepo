const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const Category = require('../src/models/Category');
const Product = require('../src/models/Product');
const Admin = require('../src/models/Admin');

const base = `${process.env.BASE_URL || 'http://localhost:5099'}/api`;
const slug = `ci-hidden-${Date.now()}`;
async function json(path, token) {
  const res = await fetch(`${base}${path}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
(async () => {
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  const admin = await Admin.findOneAndUpdate(
    { username: 'ci-visibility-admin' },
    { username: 'ci-visibility-admin', password: 'not-used-in-optional-check', priority: 1, isActive: true },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const cat = await Category.create({ name: `CI Hidden ${Date.now()}`, slug, status: 'disabled' });
  const product = await Product.create({
    name: `CI hidden product ${Date.now()}`,
    price: 10,
    description: 'hidden smoke test product',
    category: cat.name,
    categoryId: cat._id,
    images: ['test.jpg'],
    stockQuantity: 1,
    inStock: true,
    hotDeal: true,
    bestseller: true
  });
  const token = jwt.sign({ id: admin._id, type: 'admin', jti: crypto.randomUUID() }, process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters', { audience: 'admin' });
  try {
    let r = await json('/categories');
    assert(!JSON.stringify(r.body).includes(slug), 'public categories exposed disabled category');
    r = await json('/categories?admin=true');
    assert(!JSON.stringify(r.body).includes(slug), 'unauthenticated admin=true exposed disabled category');
    r = await json('/products?admin=true&limit=100');
    assert(!JSON.stringify(r.body).includes(product.name), 'unauthenticated admin=true exposed hidden product');
    r = await json(`/products/${product._id}?admin=true`);
    assert(r.status === 404, `unauthenticated hidden product returned ${r.status}`);
    r = await json('/products/hotdeals?limit=100');
    assert(!JSON.stringify(r.body).includes(product.name), 'public hotdeals exposed hidden product');
    r = await json('/products/bestsellers?limit=100');
    assert(!JSON.stringify(r.body).includes(product.name), 'public bestsellers exposed hidden product');
    r = await json(`/products/category/${cat._id}`);
    assert(r.status === 404, `disabled category product listing returned ${r.status}`);
    const orderAttempt = await fetch(`${base}/orders/guest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ productId: product._id, quantity: 1 }],
        customerEmail: 'hidden-smoke@example.com',
        shippingAddress: {
          fullName: 'Hidden Smoke', addressLine1: '1 Test St', city: 'Chennai', state: 'TN', postalCode: '600001', phone: '9999999999'
        }
      })
    });
    assert(orderAttempt.status === 400, `hidden product must not be orderable, got ${orderAttempt.status}`);
    r = await json('/products?admin=true&limit=100', token);
    assert(JSON.stringify(r.body).includes(product.name), 'authenticated admin did not receive hidden product');
    r = await json('/categories', token);
    assert(JSON.stringify(r.body).includes(slug), 'authenticated admin did not receive disabled category');
    r = await json('/admin/orders/analytics/overview', token);
    assert(r.status === 200 && r.body?.success === true && Array.isArray(r.body?.data?.dailyTrends), `admin order analytics responds with aggregated trends, got ${r.status}`);
    console.log('Admin catalog visibility smoke test passed');
  } finally {
    await Product.deleteOne({ _id: product._id });
    await Category.deleteOne({ _id: cat._id });
    await mongoose.disconnect();
  }
})().catch(err => { console.error(err); process.exit(1); });
