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
