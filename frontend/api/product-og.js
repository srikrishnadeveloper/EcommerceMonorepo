// Vercel serverless function: crawler-targeted social-sharing meta for product
// pages. WhatsApp/Telegram/Slack link expanders don't execute JS, so the SPA's
// client-side og injection can't reach them — shared product links previewed
// as the generic store card. vercel.json rewrites crawler user-agents here;
// humans never see this output (the meta refresh + JS redirect is belt-and-
// braces for anyone who lands directly).

const BACKEND = 'https://backend-ghv0.onrender.com';
const STOREFRONT = 'https://nutrinuts-store-tan.vercel.app';

const escapeHtml = (value) =>
  String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function renderOgPage({ title, description, image, canonicalUrl, isProduct, price, jsonLd }) {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>${escapeHtml(title)}</title>
    <meta property="og:title" content="${escapeHtml(title)}" />
    <meta property="og:description" content="${escapeHtml(description)}" />
    ${image ? `<meta property="og:image" content="${escapeHtml(image)}" />` : ''}
    <meta property="og:url" content="${escapeHtml(canonicalUrl)}" />
    <meta property="og:type" content="${isProduct ? 'product' : 'website'}" />
    ${isProduct && price != null ? `<meta property="product:price:amount" content="${escapeHtml(String(price))}" />\n    <meta property="product:price:currency" content="INR" />` : ''}
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="${escapeHtml(title)}" />
    <meta name="twitter:description" content="${escapeHtml(description)}" />
    ${image ? `<meta name="twitter:image" content="${escapeHtml(image)}" />` : ''}
    <link rel="canonical" href="${escapeHtml(canonicalUrl)}" />
    <meta http-equiv="refresh" content="0; url=${escapeHtml(canonicalUrl)}" />
    ${jsonLd ? `<script type="application/ld+json">${jsonLd}</script>` : ''}
  </head>
  <body>
    <p>${escapeHtml(title)} — continue to <a href="${escapeHtml(canonicalUrl)}">NutriNuts</a>.</p>
    <script>window.location.replace(${JSON.stringify(canonicalUrl)});</script>
  </body>
</html>`;
}

const resolveImageUrl = (image) => {
  if (!image) return '';
  if (/^https?:\/\//.test(image)) return image;
  if (image.startsWith('/images/')) return `${BACKEND}${image}`;
  if (image.startsWith('/')) return `${STOREFRONT}${image}`;
  return `${BACKEND}/images/${image}`;
};

export default async function handler(req, res) {
  const id = Array.isArray(req.query.id) ? req.query.id[0] : req.query.id;
  if (!id || !/^[\w-]{1,120}$/.test(id)) {
    res.status(400).send('Bad request');
    return;
  }
  const canonicalUrl = `${STOREFRONT}/product/${encodeURIComponent(id)}`;

  let product = null;
  let upstreamGone = false;
  try {
    // Crawlers are patient but not infinitely so — bound the upstream wait.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const upstream = await fetch(`${BACKEND}/api/products/${encodeURIComponent(id)}`, {
      signal: controller.signal,
      headers: { 'user-agent': 'nutrinuts-og-renderer/1.0' },
    });
    clearTimeout(timer);
    if (upstream.ok) {
      const body = await upstream.json();
      product = body?.data || null;
    } else if (upstream.status === 404) {
      // A definitive upstream 404 means the product does not exist — distinct
      // from a cold start or 5xx, where the honest answer is the generic card.
      upstreamGone = true;
    }
  } catch {
    // backend cold start or network — degrade to the generic card below
  }

  res.setHeader('Content-Type', 'text/html; charset=utf-8');

  if (!product || typeof product.name !== 'string') {
    if (upstreamGone) {
      // Soft-404 correctness: deleted/nonexistent products must answer 404 or
      // crawlers index an unbounded space of junk product URLs and social
      // cards get cached for links that never existed. The page body stays
      // the branded generic card — only the status line changes.
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.status(404).send(renderOgPage({
        title: 'Product not found — NutriNuts',
        description: 'This product is no longer available. Browse premium dry fruits, nuts and healthy snacks at NutriNuts.',
        image: `${STOREFRONT}/og-image.webp`,
        canonicalUrl,
        isProduct: false,
      }));
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.status(200).send(renderOgPage({
      title: 'NutriNuts — Premium Dry Fruits',
      description: 'Premium dry fruits, nuts and healthy snacks delivered to your door.',
      image: `${STOREFRONT}/og-image.webp`,
      canonicalUrl,
      isProduct: false,
    }));
    return;
  }

  const finalCanonical = `${STOREFRONT}/product/${encodeURIComponent(product.slug || product._id || id)}`;
  const finalImage = resolveImageUrl(Array.isArray(product.images) ? product.images[0] : '');
  // JSON-LD cannot use HTML escaping (it would corrupt the JSON), so
  // neutralize the only dangerous sequence instead: `<` as \u003c —
  // a product named `</script><script>…` must not break out of the block.
  const inStock = product.inStock !== false
    && (product.trackInventory !== true || (product.stockQuantity ?? 0) - (product.reservedQuantity ?? 0) > 0);
  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: product.name,
    description: String(product.description || '').slice(0, 500) || undefined,
    image: finalImage || undefined,
    url: finalCanonical,
    offers: Number.isFinite(product.price) ? {
      '@type': 'Offer',
      price: product.price,
      priceCurrency: 'INR',
      availability: inStock ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock',
      url: finalCanonical,
    } : undefined,
    // Parity with the client-injected JSON-LD: star ratings in search results
    // are the single highest-CTR rich-result feature for products. Only emit
    // when both signals exist — a zero-review aggregate is invalid markup.
    aggregateRating: (Number.isFinite(product.rating) && product.rating > 0
      && Number.isFinite(product.reviews) && product.reviews > 0) ? {
      '@type': 'AggregateRating',
      ratingValue: product.rating,
      reviewCount: product.reviews,
    } : undefined,
  }).replace(/</g, '\\u003c');

  res.setHeader('Cache-Control', 'public, max-age=300');
  res.status(200).send(renderOgPage({
    title: `${product.name} — NutriNuts`,
    description: String(product.description || '').slice(0, 200) || 'Premium dry fruits, nuts and healthy snacks.',
    image: finalImage,
    canonicalUrl: finalCanonical,
    isProduct: true,
    price: Number.isFinite(product.price) ? product.price : null,
    jsonLd,
  }));
};
