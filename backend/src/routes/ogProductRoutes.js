const express = require('express');
const router = express.Router();
const Product = require('../models/Product');
const Category = require('../models/Category');
const { resolveStorefrontOrigin } = require('../utils/storefrontOrigin');

// Server-side social-sharing meta for product pages. The storefront is an
// SPA: its static index.html carries only generic store og:* tags, and the
// client-side injection covers rendering crawlers only. Non-rendering link
// expanders (WhatsApp, Telegram, Slack, Facebook/Twitter bots) read raw HTML,
// so shared product links previewed as the generic homepage — no product
// name, no product image. Vercel rewrites crawler user-agents here; humans
// never see this page (the meta refresh + JS redirect is belt-and-braces for
// anyone who lands here directly).

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// og:image must be an absolute URL. Product images resolve either against
// the backend's own /images surface (database-stored) or the storefront
// origin (repo-static paths).
const resolveImageUrl = (image, apiOrigin, storefrontOrigin) => {
  if (!image) return '';
  if (/^https?:\/\//.test(image)) return image;
  if (image.startsWith('/images/')) return `${apiOrigin}${image}`;
  if (image.startsWith('/')) return `${storefrontOrigin}${image}`;
  return `${apiOrigin}/images/${image}`;
};

router.get('/og-product/:id', async (req, res) => {
  try {
    const storefrontOrigin = resolveStorefrontOrigin();
    const apiOrigin = `${req.protocol}://${req.get('host')}`;
    const { id } = req.params;

    const product = await Product.findOne({
      $or: [{ slug: id }, ...(id.match(/^[a-f0-9]{24}$/) ? [{ _id: id }] : [])],
    }).lean();

    // Products in inactive categories are unreachable in the public catalog —
    // resolving them for crawlers would leak deliberately-hidden inventory.
    // The reference is categoryId (ObjectId); category is a display name.
    if (product && product.categoryId) {
      const category = await Category.findById(product.categoryId).select('status').lean();
      if (!category || category.status !== 'active') {
        return res.status(404).send('Not found');
      }
    }

    const productPath = `/product/${product ? product.slug || product._id : id}`;
    const canonicalUrl = `${storefrontOrigin}${productPath}`;

    if (!product) {
      // Unknown product: respond with the generic store card rather than an
      // error — a shared stale link should still render a sensible preview.
      res.set('Content-Type', 'text/html; charset=utf-8');
      return res.status(404).send(renderOgPage({
        title: 'NutriNuts — Premium Dry Fruits',
        description: 'Premium dry fruits, nuts and healthy snacks delivered to your door.',
        image: `${storefrontOrigin}/og-image.webp`,
        canonicalUrl,
      }));
    }

    const priceText = Number.isFinite(product.price) ? ` — ₹${product.price}` : '';
    const imageUrl = resolveImageUrl(product.images?.[0], apiOrigin, storefrontOrigin);
    // Product structured data: the SPA injects JSON-LD client-side, which
    // non-rendering crawlers never see — without it here, Google rich results
    // (price/availability in search) are impossible for every product URL.
    const inStock = product.inStock !== false && (product.trackInventory !== true || (product.stockQuantity ?? 0) - (product.reservedQuantity ?? 0) > 0);
    const jsonLd = {
      '@context': 'https://schema.org',
      '@type': 'Product',
      name: product.name,
      description: (product.description || '').slice(0, 500) || undefined,
      image: imageUrl || undefined,
      url: canonicalUrl,
      offers: {
        '@type': 'Offer',
        price: product.price,
        priceCurrency: 'INR',
        availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
        url: canonicalUrl,
      },
    };
    res.set('Content-Type', 'text/html; charset=utf-8');
    res.set('Cache-Control', 'public, max-age=300');
    return res.send(renderOgPage({
      title: `${product.name} — NutriNuts`,
      description: (product.description || '').slice(0, 200) || 'Premium dry fruits, nuts and healthy snacks.',
      image: imageUrl,
      canonicalUrl,
      extras: [
        '<meta property="og:type" content="product" />',
        `<meta property="product:price:amount" content="${escapeHtml(String(product.price ?? ''))}" />`,
        '<meta property="product:price:currency" content="INR" />',
        // JSON-LD cannot use HTML escaping (it would corrupt the JSON), so
        // neutralize the only dangerous sequence instead: `<` as \u003c —
        // a product named `</script><script>…` must not break out of the block.
        `<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>`,
      ].join('\n    '),
      heading: `${product.name}${priceText}`,
    }));
  } catch (err) {
    // Never leak internals to a crawler-facing surface.
    res.status(500).send('Unable to render preview');
  }
});

function renderOgPage({ title, description, image, canonicalUrl, extras = '', heading = '' }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : ''}
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
    ${extras}
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta http-equiv="refresh" content="0; url=${escapeHtml(canonicalUrl)}" />
  </head>
  <body>
    <p>${escapeHtml(heading || title)} — continue to <a href="${escapeHtml(canonicalUrl)}">NutriNuts</a>.</p>
    <script>window.location.replace(${JSON.stringify(canonicalUrl)});</script>
  </body>
</html>`;
}

module.exports = router;
