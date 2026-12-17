// SEO-friendly product URLs: prefer the slug, fall back to the raw id.
// The backend resolves both, so old bookmarks never break — this helper only
// decides what NEW links look like.
export const productUrl = (product: { slug?: string; _id?: string; id?: string } | null | undefined): string => {
  if (!product) return '/products';
  return `/product/${product.slug || product._id || product.id}`;
};
