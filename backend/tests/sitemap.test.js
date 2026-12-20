const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Sitemap contract pins: the storefront's robots.txt and vercel rewrite were
// wired for /sitemap.xml long before the endpoint existed — every crawler hit
// a 404. The route must serve the live catalog, not a frozen snapshot, and
// must match the public visibility rule exactly (active categories only).

const src = readFileSync(join(__dirname, '..', 'src', 'routes', 'sitemapRoutes.js'), 'utf8');
const server = readFileSync(join(__dirname, '..', 'server.js'), 'utf8');

test('sitemap route is mounted on the server', () => {
  assert.match(server, /require\('\.\/src\/routes\/sitemapRoutes'\)/, 'server.js mounts the sitemap router');
});

test('sitemap derives product urls from live inventory, never a hardcoded list', () => {
  assert.match(src, /Product\.find\(/, 'products queried from the database');
  assert.match(src, /updatedAt/, 'lastmod derives from real update timestamps');
});

test('sitemap visibility matches the public catalog rule — active categories only', () => {
  assert.match(src, /Category\.find\(\{ status: 'active' \}\)/, 'same active-category filter as the public listing');
  assert.match(src, /categoryId: \{ \$in:/, 'products constrained to active categories');
});

test('customer-auth and utility routes stay out of the sitemap', () => {
  assert.ok(!src.includes("'/cart'"), 'cart excluded');
  assert.ok(!src.includes("'/checkout'"), 'checkout excluded');
  assert.ok(!src.includes("'/wishlist'"), 'wishlist excluded');
  assert.ok(!src.includes("'/upi-payment'"), 'upi-payment excluded');
});

test('xml output is escaped and cache-bounded', () => {
  assert.match(src, /escapeXml/, 'xml escaping applied');
  assert.match(src, /Cache-Control/, 'cache header set');
  assert.match(src, /application\/xml/, 'correct content type');
});

test('sitemap failures are honest 500s, never empty 200 xml', () => {
  assert.match(src, /res\.status\(500\)/, 'failure path exists');
  assert.ok(!src.includes("res.status(500).send('')"), 'no vacuous success-shaped failure');
});
test('sitemap router is mounted exactly once before the static storefront fallback', () => {
  const mounts = server.match(/require\('\.\/src\/routes\/sitemapRoutes'\)/g) || [];
  assert.equal(mounts.length, 1, 'duplicate mounts create contradictory ownership of the route');
  assert.ok(server.indexOf('sitemapRoutes') < server.indexOf('express.static(frontendDistPath)'), 'sitemap must win before SPA fallback');
});

test('storefront origin resolution honors documented env vars before compatibility alias', () => {
  const { resolveStorefrontOrigin, DEFAULT_STOREFRONT_ORIGIN } = require('../src/utils/storefrontOrigin');
  assert.equal(resolveStorefrontOrigin({}), DEFAULT_STOREFRONT_ORIGIN);
  assert.equal(resolveStorefrontOrigin({ STOREFRONT_URL: 'https://store.example/' }), 'https://store.example');
  assert.equal(resolveStorefrontOrigin({ FRONTEND_URL: 'https://front.example' }), 'https://front.example');
  assert.equal(resolveStorefrontOrigin({ STOREFRONT_ORIGIN: 'https://origin.example' }), 'https://origin.example');
  assert.equal(resolveStorefrontOrigin({
    STOREFRONT_URL: 'https://store.example',
    FRONTEND_URL: 'https://front.example',
    STOREFRONT_ORIGIN: 'https://origin.example',
  }), 'https://store.example');
});
