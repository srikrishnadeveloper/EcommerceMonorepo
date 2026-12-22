// Cache only the anonymous public catalog projection at Vercel's edge.
// The backend owns this decision because it knows whether optionalAdmin found
// a valid admin; vercel.json cannot make that distinction safely.
const PUBLIC_CATALOG_CACHE_CONTROL = 'public, max-age=45, stale-while-revalidate=120';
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
