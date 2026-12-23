// Honest variant-price display: when a product's variants carry differing
// prices, rendering the bare base price anchors the customer on a number most
// options don't cost. The honest pattern is "from ₹X" where X is the cheapest
// purchasable option. Returns the display price and whether the "from" prefix
// is needed (only when prices genuinely diverge — uniform pricing needs no
// qualifier and adding one would be noise).
export function variantPriceContext(product: any): { price: number; fromPrefix: boolean } {
  const base = Number(product?.price) || 0;
  if (!Array.isArray(product?.variants) || product.variants.length === 0) {
    return { price: base, fromPrefix: false };
  }
  const active = product.variants.filter((v: any) => v && v.isActive !== false);
  const pool = active.length > 0 ? active : product.variants;
  const prices = pool
    .map((v: any) => Number(v.price))
    .filter((n: number) => Number.isFinite(n) && n > 0);
  if (prices.length === 0) return { price: base, fromPrefix: false };
  const min = Math.min(...prices);
  const max = Math.max(...prices);
  if (max === min) return { price: base > 0 ? base : min, fromPrefix: false };
  // The base price is NOT a purchasable option when variants exist — checkout
  // charges the variant price — so the anchor must be the cheapest variant,
  // never the base, or "from" itself would lie.
  return { price: min, fromPrefix: true };
}
