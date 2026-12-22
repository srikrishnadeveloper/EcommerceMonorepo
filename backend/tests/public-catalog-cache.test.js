const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const {
  PUBLIC_CATALOG_CACHE_CONTROL,
  PUBLIC_CATALOG_CACHE_TAG,
  publicCatalogCache,
} = require('../src/middleware/publicCatalogCache');

function runMiddleware(req) {
  const headers = {};
  let continued = false;
  publicCatalogCache(req, { set: (key, value) => { headers[key.toLowerCase()] = value; } }, () => { continued = true; });
  return { headers, continued };
}

test('anonymous catalog responses carry bounded edge-cache policy and purge tag', () => {
  const { headers, continued } = runMiddleware({});
  assert.strictEqual(continued, true);
  assert.strictEqual(headers['cdn-cache-control'], PUBLIC_CATALOG_CACHE_CONTROL);
  assert.strictEqual(headers['vercel-cdn-cache-control'], PUBLIC_CATALOG_CACHE_CONTROL);
  assert.strictEqual(headers['vercel-cache-tag'], PUBLIC_CATALOG_CACHE_TAG);
});

test('swr window is long enough to outlive a backend outage — the resilience contract', () => {
  // The storefront must stay browsable through backend cold starts, suspensions
  // and multi-hour outages (2026-12-22: the API was down for hours while the
  // shell still loaded — product pages went empty). Anything shorter than a
  // few hours fails that purpose; anything longer than a day risks unacceptable
  // staleness when the cache cannot be purged. Freshness in normal operation
  // is unchanged: max-age bounds it at 45s either way.
  const swr = PUBLIC_CATALOG_CACHE_CONTROL.match(/stale-while-revalidate=(\d+)/);
  assert.ok(swr, 'cache policy carries a stale-while-revalidate window');
  const seconds = Number(swr[1]);
  assert.ok(seconds >= 6 * 3600, `swr ${seconds}s too short to survive an outage`);
  assert.ok(seconds <= 24 * 3600, `swr ${seconds}s too long — staleness risk`);
  const maxAge = PUBLIC_CATALOG_CACHE_CONTROL.match(/max-age=(\d+)/);
  assert.ok(Number(maxAge[1]) <= 60, 'normal-time freshness must stay under a minute');
});

test('admin-expanded catalog responses are never marked edge-cacheable', () => {
  const { headers, continued } = runMiddleware({ admin: { id: 'admin' } });
  assert.strictEqual(continued, true);
  assert.deepStrictEqual(headers, {});
});

test('public catalog routes use the cache middleware while admin stats stay excluded', () => {
  const products = readFileSync(join(__dirname, '..', 'src', 'routes', 'productRoutes.js'), 'utf8');
  const categories = readFileSync(join(__dirname, '..', 'src', 'routes', 'categoryRoutes.js'), 'utf8');
  const siteconfig = readFileSync(join(__dirname, '..', 'src', 'routes', 'siteConfigRoutes.js'), 'utf8');

  assert.match(products, /router\.get\('\/', optionalAdmin, publicCatalogCache, getAllProducts\)/);
  assert.match(products, /router\.get\('\/:id', optionalAdmin, publicCatalogCache, getProductById\)/);
  assert.match(categories, /router\.get\('\/', optionalAdmin, publicCatalogCache, getCategories\)/);
  assert.match(siteconfig, /router\.get\('\/', optionalAdmin, publicCatalogCache, getSiteConfig\)/);
  assert.doesNotMatch(products, /stats',[^\n]*publicCatalogCache/);
  assert.doesNotMatch(categories, /stats\/overview',[^\n]*publicCatalogCache/);
  assert.doesNotMatch(siteconfig, /backup',[^\n]*publicCatalogCache/);
});

test('successful backend image responses carry the purge tag', () => {
  const server = readFileSync(join(__dirname, '..', 'server.js'), 'utf8');
  const occurrences = server.match(/Vercel-Cache-Tag', 'catalog-image'/g) || [];
  assert.strictEqual(occurrences.length, 2, 'database and static image paths are both tagged');
});

test('vercel rewrites enable cache honoring but do not force-cache upstream errors', () => {
  for (const rel of ['frontend/vercel.json', 'adminfrontend/vercel.json']) {
    const config = JSON.parse(readFileSync(join(__dirname, '..', '..', rel), 'utf8'));
    const image = config.headers.find((entry) => entry.source === '/images/(.*)');
    assert.ok(image, `${rel} image rewrite cache enablement exists`);
    assert.deepStrictEqual(image.headers, [{ key: 'x-vercel-enable-rewrite-caching', value: '1' }]);
  }
  const storefront = JSON.parse(readFileSync(join(__dirname, '..', '..', 'frontend/vercel.json'), 'utf8'));
  const api = storefront.headers.find((entry) => entry.source === '/api/(products|categories|siteconfig)(/.*)?');
  assert.ok(api, 'catalog API rewrite cache enablement exists');
  assert.deepStrictEqual(api.headers, [{ key: 'x-vercel-enable-rewrite-caching', value: '1' }]);
});
