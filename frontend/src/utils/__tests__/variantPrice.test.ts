import { describe, expect, it } from 'vitest';
import { variantPriceContext } from '../variantPrice';

describe('variantPriceContext', () => {
  it('returns base price without prefix for simple products', () => {
    expect(variantPriceContext({ price: 449 })).toEqual({ price: 449, fromPrefix: false });
  });
  it('prefixes "from" with the cheapest option when variant prices diverge', () => {
    const p = { price: 299, variants: [
      { size: '250g', price: 299, isActive: true },
      { size: '500g', price: 549, isActive: true },
      { size: '1kg', price: 999, isActive: true },
    ]};
    expect(variantPriceContext(p)).toEqual({ price: 299, fromPrefix: true });
  });
  it('no prefix when variant prices are uniform', () => {
    const p = { price: 299, variants: [
      { size: 'a', price: 299 }, { size: 'b', price: 299 },
    ]};
    expect(variantPriceContext(p).fromPrefix).toBe(false);
  });
  it('falls back to variant minimum when base price is absent', () => {
    const p = { price: 0, variants: [{ size: 'a', price: 199 }, { size: 'b', price: 399 }] };
    expect(variantPriceContext(p)).toEqual({ price: 199, fromPrefix: true });
  });
  it('never anchors on a base price no variant actually costs', () => {
    const p = { price: 99, variants: [{ size: 'a', price: 299 }, { size: 'b', price: 549 }] };
    const r = variantPriceContext(p);
    expect(r.price).toBe(299);
    expect(r.fromPrefix).toBe(true);
  });
  it('ignores inactive variants when active ones exist', () => {
    const p = { price: 299, variants: [
      { size: 'cheap-inactive', price: 99, isActive: false },
      { size: 'a', price: 299, isActive: true },
    ]};
    expect(variantPriceContext(p).price).toBe(299);
  });
});
