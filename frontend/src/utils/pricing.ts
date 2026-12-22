export interface OrderEstimate {
  discountedSubtotal: number;
  estimatedShipping: number;
  estimatedTotal: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Mirrors the server's shipping logic: free shipping over ₹500 of the
// discounted subtotal, otherwise a flat ₹10.
export const FREE_SHIPPING_THRESHOLD = 500;
export const FLAT_SHIPPING_FEE = 10;

export function computeOrderEstimate(cartSubtotal: number, couponDiscount = 0): OrderEstimate {
  const subtotal = Number.isFinite(cartSubtotal) ? Math.max(0, cartSubtotal) : 0;
  const discount = Number.isFinite(couponDiscount) ? Math.max(0, couponDiscount) : 0;
  const discountedSubtotal = round2(Math.max(0, subtotal - discount));
  const estimatedShipping = discountedSubtotal > FREE_SHIPPING_THRESHOLD ? 0 : FLAT_SHIPPING_FEE;
  return {
    discountedSubtotal,
    estimatedShipping,
    estimatedTotal: round2(discountedSubtotal + estimatedShipping)
  };
}
