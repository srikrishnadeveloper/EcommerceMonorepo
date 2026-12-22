const FREE_SHIPPING_THRESHOLD = 500;
const FLAT_SHIPPING_FEE = 10;

// Free shipping strictly above the threshold of the discounted subtotal.
// Mirrors the storefront estimate in frontend/src/utils/pricing.ts.
function shippingForSubtotal(subtotal) {
  return subtotal > FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_FEE;
}

const DEFAULT_MAX_ITEM_QUANTITY = 99;

function maxOrderItemQuantity() {
  const parsed = parseInt(process.env.MAX_ORDER_ITEM_QUANTITY || String(DEFAULT_MAX_ITEM_QUANTITY), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_MAX_ITEM_QUANTITY;
}

function parseOrderQuantity(value) {
  if (typeof value === 'string' && !/^\d+$/.test(value.trim())) return null;
  const quantity = Number(value ?? 1);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > maxOrderItemQuantity()) return null;
  return quantity;
}

function normalizeVariantPart(value) {
  return (value || '').toString().trim().toLowerCase();
}

function findMatchingVariant(product, selectedSize, selectedColor) {
  if (!Array.isArray(product?.variants) || product.variants.length === 0) return null;
  const normalizedSize = normalizeVariantPart(selectedSize);
  const normalizedColor = normalizeVariantPart(selectedColor);
  if (!normalizedSize && !normalizedColor) return null;

  return product.variants.find((variant) => {
    const variantSize = normalizeVariantPart(variant.size);
    const variantColor = normalizeVariantPart(variant.color?.name);
    const sizeMatches = !normalizedSize || variantSize === normalizedSize;
    const colorMatches = !normalizedColor || variantColor === normalizedColor;
    return variant.isActive !== false && sizeMatches && colorMatches;
  }) || null;
}

function resolveItemUnitPrice(product, selectedSize, selectedColor) {
  const basePrice = Number(product?.price) || 0;
  const matchedVariant = findMatchingVariant(product, selectedSize, selectedColor);
  if (matchedVariant && Number.isFinite(Number(matchedVariant.price))) {
    return Number(matchedVariant.price);
  }

  const normalizedSize = normalizeVariantPart(selectedSize);
  if (normalizedSize && Array.isArray(product?.sizes) && product.sizes.length > 0) {
    const matchedSize = product.sizes.find((sizeOption) =>
      normalizeVariantPart(sizeOption.name) === normalizedSize
    );
    if (matchedSize && Number.isFinite(Number(matchedSize.price)) && Number(matchedSize.price) > 0) {
      return Number(matchedSize.price);
    }
  }

  return basePrice;
}

module.exports = {
  FREE_SHIPPING_THRESHOLD,
  FLAT_SHIPPING_FEE,
  shippingForSubtotal,
  parseOrderQuantity,
  resolveItemUnitPrice,
  findMatchingVariant,
  maxOrderItemQuantity,
};
