const DEFAULT_STOREFRONT_ORIGIN = 'https://nutrinuts-store-tan.vercel.app';

// STOREFRONT_URL/FRONTEND_URL are the documented customer-link env vars used
// across email/CORS code, so they win in that existing order. STOREFRONT_ORIGIN
// is accepted only as a compatibility alias because the first dynamic-sitemap
// implementation used that undocumented name.
const resolveStorefrontOrigin = (env = process.env) => (
  env.STOREFRONT_URL ||
  env.FRONTEND_URL ||
  env.STOREFRONT_ORIGIN ||
  DEFAULT_STOREFRONT_ORIGIN
).replace(/\/+$/, '');

module.exports = { DEFAULT_STOREFRONT_ORIGIN, resolveStorefrontOrigin };
