// Storefront money rendering is uniformly two-decimal — totals already use
// toFixed(2) everywhere, and mixed raw interpolation rendered impossible
// prices like "₹499.5" for a ₹499.50 compare-at price (verified 2026-12-23).
export const formatINR = (value: number | string | null | undefined): string => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0.00';
  return n.toFixed(2);
};
