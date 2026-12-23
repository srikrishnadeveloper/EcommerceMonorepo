const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Category = require('../models/Category');
const { resolveStorefrontOrigin } = require('../utils/storefrontOrigin');

// Dynamic sitemap so search engines index the real catalog, not a frozen
// snapshot — product URLs derive from live inventory. Core routes are static
// and stable; customer-auth and utility routes are excluded (also disallowed
// in robots.txt).
const CORE_ROUTES = [
  { path: '/', priority: '1.0', changefreq: 'weekly' },
  { path: '/products', priority: '0.9', changefreq: 'daily' },
  { path: '/about', priority: '0.4', changefreq: 'monthly' },
  { path: '/contact', priority: '0.4', changefreq: 'monthly' },
  { path: '/policies', priority: '0.2', changefreq: 'yearly' },
];

const escapeXml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Crawlers poll sitemaps repeatedly; the catalog changes far less often than
// the crawl cadence, so cache the generated document in-process. A stale-by-
// minutes sitemap is correct semantics here — search engines treat it as a
// hint, not a transactional record.
const CACHE_TTL_MS = 15 * 60 * 1000;
let cachedXml = null;
let cachedAt = 0;

router.get('/sitemap.xml', async (req, res) => {
  try {
    if (cachedXml && Date.now() - cachedAt < CACHE_TTL_MS) {
      res.set('Content-Type', 'application/xml; charset=utf-8');
      res.set('Cache-Control', 'public, max-age=3600');
      return res.send(cachedXml);
    }
    const origin = resolveStorefrontOrigin();
    // Same visibility rule as the public catalog: only products in active
    // categories are reachable, so only those belong in the sitemap.
    const activeCategories = await Category.find({ status: 'active' }).select('_id').lean();
    const products = await Product.find({ categoryId: { $in: activeCategories.map((c) => c._id) } })
      .select('_id slug updatedAt')
      .lean();

    const urls = [];
    for (const route of CORE_ROUTES) {
      urls.push(
        `  <url><loc>${escapeXml(origin + route.path)}</loc><changefreq>${route.changefreq}</changefreq><priority>${route.priority}</priority></url>`
      );
    }
    for (const product of products) {
      const lastmod = product.updatedAt ? product.updatedAt.toISOString().slice(0, 10) : null;
      urls.push(
        `  <url><loc>${escapeXml(`${origin}/product/${product.slug || product._id}`)}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.8</priority></url>`
      );
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;

    cachedXml = xml;
    cachedAt = Date.now();
    res.set('Content-Type', 'application/xml; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=3600');
    res.send(xml);
  } catch (error) {
    console.error('sitemap generation failed:', error.message);
    res.status(500).send('sitemap unavailable');
  }
});

// robots.txt is served by the backend (like the sitemap) so the sitemap URL
// always derives from the real storefront origin instead of a hardcoded host
// that silently drifts when the domain changes. Private/customer-auth routes
// are disallowed — they carry no indexing value and leak URL structure.
router.get('/robots.txt', (req, res) => {
  const origin = resolveStorefrontOrigin();
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...[
      '/account', '/cart', '/checkout', '/orders', '/order-confirmation',
      '/order-tracking', '/upi-payment', '/login', '/signup', '/reset-password', '/logout',
    ].map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${origin}/sitemap.xml`,
    '',
  ];
  res.set('Content-Type', 'text/plain; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=86400');
  res.send(lines.join('\n'));
});

module.exports = router;
