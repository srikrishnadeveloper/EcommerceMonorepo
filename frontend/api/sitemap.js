// Vercel serverless sitemap: generates the same dynamic catalog sitemap the
// backend route would — but independently of the backend deployment. The
// production backend only redeploys manually, so the proxied /sitemap.xml was
// frozen out of reach; this function reads the live public products API
// (always current, it's data not code) and renders identical XML. When the
// backend eventually catches up, both paths produce the same document.

const BACKEND = 'https://backend-ghv0.onrender.com';
const STOREFRONT = 'https://nutrinuts-store-tan.vercel.app';

const CORE_ROUTES = [
  { path: '/', priority: '1.0', changefreq: 'weekly' },
  { path: '/products', priority: '0.9', changefreq: 'daily' },
  { path: '/about', priority: '0.4', changefreq: 'monthly' },
  { path: '/contact', priority: '0.4', changefreq: 'monthly' },
  { path: '/policies', priority: '0.2', changefreq: 'yearly' },
];

const escapeXml = (value) =>
  String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export default async function handler(req, res) {
  try {
    // The catalog is small enough for a single page today; follow pagination
    // honestly if it ever grows past one page rather than silently truncating.
    const products = [];
    let page = 1;
    for (;;) {
      const resp = await fetch(`${BACKEND}/api/products?limit=500&page=${page}`, {
        headers: { accept: 'application/json' },
        signal: AbortSignal.timeout(12000),
      });
      if (!resp.ok) throw new Error(`products api ${resp.status}`);
      const body = await resp.json();
      const batch = Array.isArray(body.data) ? body.data : [];
      products.push(...batch);
      if (!body.pagination?.hasNextPage || batch.length === 0) break;
      page += 1;
      if (page > 20) break; // hard cap — 10k products is far beyond any sane catalog
    }

    const urls = [];
    for (const route of CORE_ROUTES) {
      urls.push(
        `  <url><loc>${escapeXml(STOREFRONT + route.path)}</loc><changefreq>${route.changefreq}</changefreq><priority>${route.priority}</priority></url>`
      );
    }
    for (const product of products) {
      const id = (product._id || product.id || '').toString();
      if (!id) continue;
      // Slug URLs are the canonical form everywhere else (internal links,
      // og:url, canonical tags, the backend sitemap route). Emitting id URLs
      // here would tell crawlers the same product lives at two addresses and
      // split ranking signals across the duplicates.
      const loc = `${STOREFRONT}/product/${product.slug || id}`;
      const lastmod = product.updatedAt ? `<lastmod>${escapeXml(String(product.updatedAt).slice(0, 10))}</lastmod>` : '';
      urls.push(`  <url><loc>${escapeXml(loc)}</loc>${lastmod}<changefreq>weekly</changefreq><priority>0.7</priority></url>`);
    }

    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    // Same caching semantics as the backend route: sitemaps are hints, and
    // a few minutes of staleness is correct behavior for crawl cadence.
    // stale-while-revalidate extends the same outage-resilience the catalog
    // API now carries: during a backend outage the edge keeps serving the
    // last good sitemap (crawl hints tolerate staleness — product URLs rarely
    // change) instead of degrading to hours of 503s, while still revalidating
    // in the background so recovery propagates quickly.
    res.setHeader('Cache-Control', 'public, max-age=3600, s-maxage=3600, stale-while-revalidate=86400');
    res.status(200).send(xml);
  } catch {
    // Backend unreachable: degrade to the core-routes-only sitemap rather
    // than a bare 503. Those pages verifiably exist (they are static app
    // routes), so serving them is honest — the product URLs are simply
    // omitted until the catalog API recovers. A 503 here previously meant
    // crawlers lost the entire sitemap during any backend outage, and with
    // the external rewrite in vercel.json shadowing this function they got
    // Render's suspension HTML instead — not even valid XML.
    try {
      const urls = CORE_ROUTES.map((route) =>
        `  <url><loc>${escapeXml(STOREFRONT + route.path)}</loc><changefreq>${route.changefreq}</changefreq><priority>${route.priority}</priority></url>`
      );
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join('\n')}\n</urlset>`;
      res.setHeader('Content-Type', 'application/xml; charset=utf-8');
      // Short cache on the degraded document so recovery propagates fast.
      res.setHeader('Cache-Control', 'public, max-age=300, s-maxage=300');
      res.status(200).send(xml);
    } catch {
      res.status(503).send('Sitemap temporarily unavailable');
    }
  }
}
