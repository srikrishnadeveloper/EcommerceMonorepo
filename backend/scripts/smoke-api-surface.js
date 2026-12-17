/*
 * Broad API surface smoke: hits every public GET endpoint and verifies no
 * 5xx crashes or accidental missing-route regressions. Assumes the API
 * server is already running (see smoke-guest-order.js for harness setup).
 *
 * This is a breadth-first complement to the depth-first lifecycle smokes:
 * it does not validate business logic, only that each public route answers
 * with a sane status and JSON shape.
 */
const baseUrl = process.env.SMOKE_BASE_URL || `http://localhost:${process.env.PORT || 5099}`;

const results = [];

async function probe(method, path, { expect = [200], body = null, headers = {} } = {}) {
  try {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    });
    let parsed = null;
    try { parsed = await response.json(); } catch { /* non-JSON */ }
    const ok = expect.includes(response.status);
    if (response.status >= 500) {
      results.push({ ok: false, path, status: response.status, note: 'SERVER ERROR — crash or unhandled rejection' });
    } else {
      results.push({ ok, path, status: response.status, note: ok ? '' : `expected ${expect.join('/')}` });
    }
    return { status: response.status, body: parsed };
  } catch (error) {
    results.push({ ok: false, path, status: 0, note: `unreachable: ${error.message}` });
    return { status: 0, body: null };
  }
}

(async () => {
  // --- public read endpoints ---
  // siteconfig/:key 404 means the key has never been written — legitimate on a
  // fresh deploy; the storefront renders built-in defaults in that case.
  await probe('GET', '/api/products');
  await probe('GET', '/api/products?limit=5');
  await probe('GET', '/api/products/hotdeals');
  await probe('GET', '/api/products/search?q=a');
  await probe('GET', '/api/categories');
  // Back-in-stock: invalid email must 400, missing body must 400 — the
  // endpoint existing at all is what this proves (a 404 would mean the
  // route wiring broke).
  await probe('POST', '/api/back-in-stock', { expect: [400], body: { productId: '000000000000000000000001', email: 'not-an-email' } });
  await probe('POST', '/api/orders/guest/000000000000000000000001/cancel', { expect: [400, 404], body: {} });
  // Guest self-service return: same token-gated family — 400/404 without a
  // valid token proves the route is wired; a 405/404-on-GET would mean the wiring broke.
  await probe('POST', '/api/orders/guest/000000000000000000000001/return', { expect: [400, 404], body: {} });
  // Newsletter: invalid email must 400 — proves the route wiring endures.
  await probe('POST', '/api/newsletter', { expect: [400], body: { email: 'not-an-email' } });
  await probe('GET', '/api/orders/guest/000000000000000000000001/return', { expect: [401, 404, 405] }); // 401 = falls through to an auth-gated handler, still safe
  // 404 means no About Us content written yet — the storefront renders
  // DEFAULT_ABOUT_US in that case, same as unwritten siteconfig keys.
  await probe('GET', '/api/aboutus', { expect: [200, 404] });
  await probe('GET', '/api/siteconfig/branding', { expect: [200, 404] }); // 404 = key not seeded yet, frontend degrades to defaults
  await probe('GET', '/api/siteconfig/footer', { expect: [200, 404] }); // 404 = key not seeded yet, frontend degrades to defaults
  await probe('GET', '/api/siteconfig/homepage', { expect: [200, 404] }); // 404 = key not seeded yet, frontend degrades to defaults
  await probe('GET', '/api/siteconfig/navigation', { expect: [200, 404] }); // 404 = key not seeded yet, frontend degrades to defaults
  await probe('GET', '/api/payment-settings/mode');
  await probe('GET', '/sitemap.xml', { expect: [200, 404] }); // 404 acceptable if sitemapRoutes is API-only
  await probe('GET', '/api/sitemap.xml', { expect: [200, 404] });

  // product detail — resolve a real id from the listing. A fresh database
  // (CI service container) legitimately has no products, so seed one
  // directly through mongoose rather than skipping the detail probes —
  // they cover real route behaviour the breadth probes cannot.
  let listing = await probe('GET', '/api/products?limit=1');
  let firstProduct = listing.body?.data?.products?.[0] || listing.body?.products?.[0] || listing.body?.data?.[0];
  if (!firstProduct?._id && process.env.DATABASE) {
    try {
      const mongoose = require('mongoose');
      await mongoose.connect(process.env.DATABASE);
      // The public listing only includes products whose categoryId references
      // an active Category document, so the seed must create both sides of
      // the relationship.
      const catInsert = await mongoose.connection.db.collection('categories').insertOne({
        name: `smoke-cat-${Date.now()}`,
        status: 'active',
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await mongoose.connection.db.collection('products').insertOne({
        name: 'smoke-seed-product',
        slug: `smoke-seed-${Date.now()}`,
        description: 'seeded by smoke-api-surface for detail probes',
        price: 100,
        category: 'smoke',
        categoryId: catInsert.insertedId,
        stock: 1,
        images: [],
        isActive: true,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      await mongoose.disconnect();
      listing = await probe('GET', '/api/products?limit=1');
      firstProduct = listing.body?.data?.products?.[0] || listing.body?.products?.[0] || listing.body?.data?.[0];
    } catch (seedError) {
      console.warn('smoke-api-surface: product seed failed:', seedError.message);
    }
  }
  if (firstProduct?._id) {
    // detail is ObjectId-only by design — the storefront routes on /product/:id
    // with the database id; non-ObjectId rejection is probed separately below.
    await probe('GET', `/api/products/${firstProduct._id}`);
    await probe('GET', `/api/reviews?product=${firstProduct._id}`, { expect: [200, 400, 404] });
  } else {
    results.push({ ok: false, path: '/api/products?limit=1', status: listing.status, note: 'no product returned — detail probes skipped' });
  }

  // --- auth-gated endpoints must reject cleanly (401/403, never 500) ---
  await probe('GET', '/api/auth/me', { expect: [401, 403] });
  await probe('GET', '/api/cart', { expect: [401, 403] });
  await probe('GET', '/api/wishlist', { expect: [401, 403, 200] }); // wishlist may allow guest read
  await probe('GET', '/api/orders', { expect: [401, 403] });
  await probe('GET', '/api/addresses', { expect: [401, 403] });
  await probe('GET', '/api/admin/orders', { expect: [401, 403] });
  await probe('GET', '/api/admin/customers', { expect: [401, 403] });
  await probe('GET', '/api/analytics', { expect: [401, 403] });
  await probe('GET', '/api/export', { expect: [401, 403, 404] });

  // --- malformed-input robustness: must be 4xx, never 5xx ---
  await probe('GET', '/api/products/not-a-real-id-xyz', { expect: [400, 404] });
  await probe('POST', '/api/auth/login', { body: {}, expect: [400, 401] });
  await probe('POST', '/api/coupons/validate', { body: {}, expect: [400, 401, 404, 429] });
  await probe('POST', '/api/contact', { body: {}, expect: [400, 422, 429] });

  const failures = results.filter((r) => !r.ok);
  for (const r of results) {
    console.log(`${r.ok ? 'ok  ' : 'FAIL'} ${String(r.status).padEnd(4)} ${r.path}${r.note ? ` — ${r.note}` : ''}`);
  }
  console.log(`\n${results.length - failures.length}/${results.length} probes passed`);
  if (failures.length > 0) process.exit(1);
})();
