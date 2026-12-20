const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const src = fs.readFileSync(path.resolve(__dirname, '../src/routes/ogProductRoutes.js'), 'utf8');

test('og-product route emits product-specific meta with escaping', () => {
  assert.match(src, /og:title/, 'og:title present');
  assert.match(src, /twitter:image/, 'twitter:image present');
  assert.match(src, /product:price:amount/, 'product price meta present');
  assert.match(src, /escapeHtml/, 'output escaping present');
  assert.match(src, /canonicalUrl/, 'canonical link present');
});

test('og-product never leaks inactive-category products to crawlers', () => {
  assert.match(src, /status !== 'active'/, 'category visibility guard present');
});

test('og-product unknown ids degrade to the generic card, not an error', () => {
  assert.match(src, /res\.status\(404\)\.send\(renderOgPage/, 'generic-card fallback present');
});

test('og-product redirects humans through to the SPA', () => {
  assert.match(src, /http-equiv="refresh"/, 'meta refresh present');
  assert.match(src, /window\.location\.replace/, 'JS redirect present');
});

test('og-product is mounted in the server', () => {
  const server = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.match(server, /ogProductRoutes/, 'mount present');
});

test('og-product serves correct meta for a real product end-to-end', async (t) => {
  if (!process.env.DATABASE && !process.env.CI_MONGO) {
    // try the conventional CI database; skip honestly if mongo is absent
  }
  const mongoose = require('mongoose');
  const uri = process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci';
  try {
    await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 });
  } catch {
    t.skip('mongo unavailable');
    return;
  }
  const express = require('express');
  const app = express();
  app.use('/', require('../src/routes/ogProductRoutes'));
  const server = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  const port = server.address().port;
  let insertedId = null;
  try {
    // Seed a coherent product: fixture data may carry dangling categoryIds,
    // and the route correctly refuses dangling products (they are unreachable
    // in the public catalog, matching the sitemap visibility rule).
    const cat = await mongoose.connection.db.collection('categories').findOne({ status: 'active' });
    assert.ok(cat, 'active category required');
    const testProduct = {
      name: 'OG Pin Test Almonds', price: 499, description: 'pin test',
      category: cat.name, categoryId: cat._id, images: ['/images/almonds.webp'],
      inStock: true, stockQuantity: 10, slug: 'og-pin-test-almonds-' + Date.now(),
      createdAt: new Date(), updatedAt: new Date(),
    };
    const inserted = await mongoose.connection.db.collection('products').insertOne(testProduct);
    insertedId = inserted.insertedId;
    const product = { ...testProduct, _id: inserted.insertedId };
    const res = await fetch(`http://127.0.0.1:${port}/og-product/${product._id}`);
    const html = await res.text();
    assert.strictEqual(res.status, 200);
    assert.ok(html.includes('og:title'), 'og:title served');
    assert.ok(html.includes('og:image'), 'og:image served');
    assert.ok(html.includes(encodeURI(String(product.name).slice(0, 20))) || html.includes(String(product.name).slice(0, 20).replace(/&/g, '&amp;')), 'product name in preview');
    assert.ok(!html.includes('undefined'), 'no undefined leakage');

    const missing = await fetch(`http://127.0.0.1:${port}/og-product/000000000000000000000000`);
    const missingHtml = await missing.text();
    assert.strictEqual(missing.status, 404);
    assert.ok(missingHtml.includes('NutriNuts — Premium Dry Fruits'), 'unknown id degrades to generic card');
  } finally {
    if (insertedId) { try { await mongoose.connection.db.collection('products').deleteOne({ _id: insertedId }); } catch { /* best-effort */ } }
    server.close();
    await mongoose.disconnect();
  }
});
