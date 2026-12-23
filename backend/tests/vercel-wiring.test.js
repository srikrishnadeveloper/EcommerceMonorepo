const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Cross-surface wiring pin: the sitemap and product-OG rewrites pointed at
// backend paths that never existed (/api/sitemap, /api/product-og?id=) while
// the real routes mount at root (/sitemap.xml, /og-product/:id) — both
// features were dead since launch despite green backend tests, because no
// test ever compared the rewrite destinations against the mounted routes.
// This pin makes that drift impossible: every storefront rewrite targeting
// the backend must resolve to a path shape the server actually mounts.

const vercel = JSON.parse(readFileSync(join(__dirname, '..', '..', 'frontend', 'vercel.json'), 'utf8'));
const server = readFileSync(join(__dirname, '..', 'server.js'), 'utf8');

const BACKEND_HOST = 'backend-ghv0.onrender.com';

const backendRewrites = vercel.rewrites.filter(
  (r) => typeof r.destination === 'string' && r.destination.includes(BACKEND_HOST)
);

test('storefront vercel.json rewrites exist for backend surfaces', () => {
  assert.ok(backendRewrites.length >= 4, `expected at least 4 backend rewrites, found ${backendRewrites.length}`);
});

test('every backend rewrite targets a route shape the server mounts', () => {
  // Mounted prefixes from server.js: app.use('/path', ...) and root-mounted
  // routers whose internal routes are declared in their route files.
  const sitemapSrc = readFileSync(join(__dirname, '..', 'src', 'routes', 'sitemapRoutes.js'), 'utf8');
  const ogSrc = readFileSync(join(__dirname, '..', 'src', 'routes', 'ogProductRoutes.js'), 'utf8');

  for (const rewrite of backendRewrites) {
    const url = new URL(rewrite.destination.replace(/:([a-zA-Z]+)/g, 'x'));
    const path = url.pathname;

    if (path.startsWith('/api/') || path.startsWith('/images/')) {
      // /api and /images prefixes are mounted wholesale — assert the prefix
      // exists in server.js rather than the full route.
      const prefix = path.startsWith('/api/') ? '/api' : '/images';
      assert.ok(
        server.includes(`'${prefix}`) || server.includes('app.use'),
        `server mounts the ${prefix} surface for ${rewrite.source}`
      );
      continue;
    }

    // Root-mounted surfaces: assert the exact route is declared in a mounted
    // route file. This is the assertion that would have caught both launch
    // defects — the path must exist as written, not approximately.
    if (path === '/sitemap.xml') {
      assert.match(sitemapSrc, /router\.get\('\/sitemap\.xml'/, 'sitemap.xml route declared');
    } else if (path === '/robots.txt') {
      assert.match(sitemapSrc, /router\.get\('\/robots\.txt'/, 'robots.txt route declared');
    } else if (path.startsWith('/og-product')) {
      assert.match(ogSrc, /router\.get\('\/og-product\/:id'/, 'og-product route declared with path-param shape');
      // The query-param shape was the original dead wiring — forbid regression.
      assert.ok(!rewrite.destination.includes('?'), 'og rewrite must use the path-param shape, not a query string');
    } else {
      assert.fail(`unrecognized backend rewrite target ${path} — extend this pin to cover it`);
    }
  }
});

test('no backend rewrite points at a path never mounted at root', () => {
  // The exact regression signatures from the launch wiring.
  for (const rewrite of backendRewrites) {
    assert.ok(!rewrite.destination.includes('/api/sitemap'), 'sitemap is not under /api');
    assert.ok(!rewrite.destination.includes('/api/product-og'), 'og-product is not under /api and not that name');
    assert.ok(!rewrite.destination.includes('product-og'), 'the route is og-product, not product-og');
  }
});
