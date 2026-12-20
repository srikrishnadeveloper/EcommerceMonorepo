// Shared variant-first price resolution. The product detail page displays this
// price and checkout resolves the same way — the schema.org JSON-LD must match
// what the page initially displays, or Google rich results show a price that
// differs from the page (a structured-data guidelines violation).

type VariantLike = {
  size?: string;
  color?: { name?: string };
  price?: number | string;
  originalPrice?: number | string;
  isActive?: boolean;
};

type ProductLike = {
  price: number;
  originalPrice?: number;
  variants?: VariantLike[];
};

const normalize = (value?: string): string => (value || '').trim().toLowerCase();

export function findMatchingVariant(
  product: ProductLike,
  sizeName?: string | null,
  colorName?: string | null,
): VariantLike | null {
  if (!product?.variants?.length) return null;
  const normalizedSize = normalize(sizeName ?? undefined);
  const normalizedColor = normalize(colorName ?? undefined);
  if (!normalizedSize && !normalizedColor) return null;

  return (
    product.variants.find((variant) => {
      const variantSize = normalize(variant.size);
      const variantColor = normalize(variant.color?.name);
      const sizeMatches = !normalizedSize || variantSize === normalizedSize;
      const colorMatches = !normalizedColor || variantColor === normalizedColor;
      return variant.isActive !== false && sizeMatches && colorMatches;
    }) || null
  );
}

// The price a first-time visitor (and a search crawler) sees: the page
// auto-selects the first size and first color on load.
export function resolveInitialPrice(product: ProductLike & {
  sizes?: { name?: string }[];
  colors?: { name?: string }[];
}): number {
  const firstSize = product.sizes?.[0]?.name;
  const firstColor = product.colors?.[0]?.name;
  const variant = findMatchingVariant(product, firstSize, firstColor);
  if (variant && Number.isFinite(Number(variant.price))) {
    return Number(variant.price);
  }
  return product.price;
}
