// Cache only the anonymous public catalog projection at Vercel's edge.
// The backend owns this decision because it knows whether optionalAdmin found
// a valid admin; vercel.json cannot make that distinction safely.
// max-age=45 keeps normal-time staleness at under a minute; the long
// stale-while-revalidate window is the outage-resilience mechanism: after the
// 45s fresh lifetime the edge serves the last good catalog while revalidating
// in the background, and when the origin cannot be revalidated at all —
// backend cold-starting, suspended, or down (the 2026-12-22 mass-suspension
// took the store's API down for many hours while the shell still loaded) —
// the stale copy keeps the storefront browsable for up to a day instead of
// every product page going empty the moment the backend blinks. SWR does not
// delay revalidation: the first request after max-age expiry always triggers
// it, so price/stock edits propagate on the same cadence as before.
const PUBLIC_CATALOG_CACHE_CONTROL = 'public, max-age=45, stale-while-revalidate=86400';
const PUBLIC_CATALOG_CACHE_TAG = 'catalog-api';

const publicCatalogCache = (req, res, next) => {
  if (!req.admin) {
    res.set('CDN-Cache-Control', PUBLIC_CATALOG_CACHE_CONTROL);
    res.set('Vercel-CDN-Cache-Control', PUBLIC_CATALOG_CACHE_CONTROL);
    res.set('Vercel-Cache-Tag', PUBLIC_CATALOG_CACHE_TAG);
  }
  next();
};

module.exports = {
  PUBLIC_CATALOG_CACHE_CONTROL,
  PUBLIC_CATALOG_CACHE_TAG,
  publicCatalogCache,
};
