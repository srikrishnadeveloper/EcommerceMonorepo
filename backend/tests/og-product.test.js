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
  let insertedCategoryId = null;
  try {
    // Seed the active category too: CI mongo starts empty, and the route
    // correctly refuses products whose category reference is dangling.
    const categorySlug = 'og-pin-test-category-' + Date.now();
    const insertedCategory = await mongoose.connection.db.collection('categories').insertOne({
      name: 'OG Pin Test Category', slug: categorySlug, status: 'active',
      createdAt: new Date(), updatedAt: new Date(),
    });
    insertedCategoryId = insertedCategory.insertedId;
    const cat = { _id: insertedCategoryId, name: 'OG Pin Test Category' };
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

    // JSON-LD structured data must serve in the crawler HTML — the SPA's
    // client-side injection is invisible to non-rendering crawlers, so
    // without it here rich results are impossible for every product URL.
    const ldMatch = html.match(/application\/ld\+json">([^]+?)<\/script>/);
    assert.ok(ldMatch, 'JSON-LD block present in crawler html');
    const ld = JSON.parse(ldMatch[1]);
    assert.strictEqual(ld['@type'], 'Product');
    assert.strictEqual(ld.name, product.name);
    assert.strictEqual(ld.offers.price, product.price);
    assert.strictEqual(ld.offers.priceCurrency, 'INR');
    assert.ok(ld.offers.availability.endsWith('InStock'), 'in-stock product marked InStock');
    assert.ok(!ldMatch[1].includes('</script'), 'no script-breakout sequence in JSON payload');

    const missing = await fetch(`http://127.0.0.1:${port}/og-product/000000000000000000000000`);
    const missingHtml = await missing.text();
    assert.strictEqual(missing.status, 404);
    assert.ok(missingHtml.includes('NutriNuts — Premium Dry Fruits'), 'unknown id degrades to generic card');
  } finally {
    if (insertedId) { try { await mongoose.connection.db.collection('products').deleteOne({ _id: insertedId }); } catch { /* best-effort */ } }
    if (insertedCategoryId) { try { await mongoose.connection.db.collection('categories').deleteOne({ _id: insertedCategoryId }); } catch { /* best-effort */ } }
    server.close();
    await mongoose.disconnect();
  }
});
