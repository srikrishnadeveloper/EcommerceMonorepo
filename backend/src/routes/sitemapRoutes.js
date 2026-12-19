const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Category = require('../models/Category');

const STATIC_PAGES = [
  { path: '/', priority: '1.0', changefreq: 'daily' },
  { path: '/products', priority: '0.9', changefreq: 'daily' },
  { path: '/contact', priority: '0.4', changefreq: 'monthly' },
  { path: '/about', priority: '0.4', changefreq: 'monthly' },
  { path: '/faq', priority: '0.4', changefreq: 'monthly' },
  { path: '/policies', priority: '0.3', changefreq: 'yearly' },
  { path: '/privacy-policy', priority: '0.3', changefreq: 'yearly' },
  { path: '/refund-policy', priority: '0.3', changefreq: 'yearly' },
  { path: '/terms-conditions', priority: '0.3', changefreq: 'yearly' },
];

const CACHE_TTL_MS = 60 * 60 * 1000;
const cache = new Map();

const xmlEscape = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

async function buildSitemap(origin) {
  const activeCategories = await Category.find({ status: 'active' }).select('_id').lean();
  const activeCategoryIds = activeCategories.map((category) => category._id.toString());
  const products = await Product.find({ categoryId: { $in: activeCategoryIds } })
    .select('_id updatedAt slug')
    .sort({ updatedAt: -1 })
    .limit(5000)
    .lean();

  const urls = [];
  for (const page of STATIC_PAGES) {
    urls.push(`  <url><loc>${xmlEscape(origin)}${page.path}</loc><changefreq>${page.changefreq}</changefreq><priority>${page.priority}</priority></url>`);
  }
  for (const product of products) {
    const lastmod = product.updatedAt ? new Date(product.updatedAt).toISOString().slice(0, 10) : null;
    urls.push(`  <url><loc>${xmlEscape(origin)}/product/${product.slug || product._id}</loc>${lastmod ? `<lastmod>${lastmod}</lastmod>` : ''}<changefreq>weekly</changefreq><priority>0.7</priority></url>`);
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.join('\n')}
</urlset>
`;
}

// Dynamic storefront sitemap. Products come from the live catalog so crawlers
// always see current inventory without a rebuild. Cached per host for an hour.
router.get('/sitemap.xml', async (req, res) => {
  try {
    // The sitemap must reference the STOREFRONT origin, not whatever host the
    // request arrived on: in production the storefront proxies /sitemap.xml to
    // this API service, so the request host is the backend domain — indexing
    // those URLs would send searchers to JSON endpoints instead of the store.
    const configured = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const proto = req.headers['x-forwarded-proto'] || req.protocol || 'https';
    const host = req.headers['x-forwarded-host'] || req.get('host');
    const origin = configured || `${proto}://${host}`;
    const now = Date.now();
    const cached = cache.get(origin);
    if (cached && cached.expiresAt > now) {
      return res.type('application/xml').send(cached.xml);
    }
    const xml = await buildSitemap(origin);
    cache.set(origin, { xml, expiresAt: now + CACHE_TTL_MS });
    if (cache.size > 20) {
      const oldestKey = cache.keys().next().value;
      cache.delete(oldestKey);
    }
    res.type('application/xml').send(xml);
  } catch (error) {
    console.error('Sitemap generation error:', error);
    res.status(500).type('text/plain').send('Sitemap temporarily unavailable');
  }
});

module.exports = router;
