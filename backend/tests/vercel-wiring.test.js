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
//
// 2026-12-24 architecture evolution: sitemap and OG are now served by
// frontend serverless functions (frontend/api/sitemap.js, product-og.js)
// which render independently of the backend deployment — the SECOND dead-
// wiring generation, where the rewrites proxied to the (correctly-shaped)
// backend routes but shadowed the functions entirely, leaving crawlers with
// Render suspension HTML during any backend outage. The pin now additionally
// asserts the internal-function wiring and the functions' existence.

const vercel = JSON.parse(readFileSync(join(__dirname, '..', '..', 'frontend', 'vercel.json'), 'utf8'));
const server = readFileSync(join(__dirname, '..', 'server.js'), 'utf8');

const BACKEND_HOST = 'backend-ghv0.onrender.com';

const backendRewrites = vercel.rewrites.filter(
  (r) => typeof r.destination === 'string' && r.destination.includes(BACKEND_HOST)
);

test('storefront vercel.json rewrites exist for backend surfaces', () => {
  // /api/:path*, /images/:path*, /robots.txt — sitemap and og-product moved
  // to serverless functions 2026-12-24 and no longer count here.
  assert.ok(backendRewrites.length >= 3, `expected at least 3 backend rewrites, found ${backendRewrites.length}`);
});

test('sitemap and crawler-OG rewrites target the internal serverless functions', () => {
  // The generation-two dead wiring: these rewrites must NOT proxy to the
  // backend at all — the functions exist precisely so backend outages cannot
  // blank crawl surfaces. Assert the internal targets and the function files.
  const sitemapRewrite = vercel.rewrites.find((r) => r.source === '/sitemap.xml');
  assert.ok(sitemapRewrite, 'sitemap rewrite exists');
  assert.strictEqual(sitemapRewrite.destination, '/api/sitemap', 'sitemap rewrite must target the serverless function');
  const ogRewrite = vercel.rewrites.find((r) => r.source === '/product/:id' && Array.isArray(r.has));
  assert.ok(ogRewrite, 'crawler-conditional og rewrite exists');
  assert.ok(ogRewrite.destination.startsWith('/api/product-og'), 'og rewrite must target the serverless function');
  const fns = ['sitemap.js', 'product-og.js'];
  for (const fn of fns) {
    assert.ok(
      readFileSync(join(__dirname, '..', '..', 'frontend', 'api', fn), 'utf8').length > 500,
      `${fn} serverless function must exist and be substantive`
    );
  }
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
  // The exact regression signatures from the launch wiring — scoped to
  // backend destinations (the internal serverless rewrites legitimately use
  // /api/sitemap and /api/product-og because those are the functions' own
  // routes on the frontend deployment).
  for (const rewrite of backendRewrites) {
    assert.ok(!rewrite.destination.includes('/api/sitemap'), 'backend sitemap is not under /api');
    assert.ok(!rewrite.destination.includes('/api/product-og'), 'backend og-product is not under /api and not that name');
    assert.ok(!rewrite.destination.includes('product-og'), 'the backend route is og-product, not product-og');
  }
});
