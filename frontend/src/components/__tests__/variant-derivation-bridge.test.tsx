/**
 * Regression pins for the variants-derivation bridge (2026-12-24):
 * the size selector historically read only the legacy `sizes` array, so products
 * carrying the richer `variants` model (the one checkout enforcement keys on)
 * rendered no selector, falsely claimed zero inventory, and were unsellable.
 */
import { describe, it, expect } from 'vitest';
import { deriveSizeOptions } from '../ProductDetailPage';

describe('deriveSizeOptions bridge', () => {
  it('prefers the legacy sizes array when present', () => {
    const sizes = [{ name: '500g', price: 449 }];
    expect(deriveSizeOptions({ sizes, variants: [{ size: '1kg', price: 900 }], price: 100 })).toEqual(sizes);
  });

  it('derives options from variants when sizes is empty — exact fixture shape', () => {
    const out = deriveSizeOptions({
      sizes: [],
      price: 299,
      variants: [
        { size: '250g', price: 299, stockQuantity: 7, isActive: true },
        { size: '500g', price: 549, stockQuantity: 0, isActive: true },
        { size: '1kg', price: 999, stockQuantity: 12, isActive: true },
      ],
    });
    expect(out).toEqual([
      { name: '250g', price: 299 },
      { name: '500g', price: 549 },
      { name: '1kg', price: 999 },
    ]);
  });

  it('skips inactive variants and dedupes sizes case-insensitively', () => {
    const out = deriveSizeOptions({
      price: 100,
      variants: [
        { size: '250g', price: 299, isActive: false },
        { size: '250g', price: 310, isActive: true },
        { size: '250G', price: 320, isActive: true },
      ],
    });
    expect(out).toEqual([{ name: '250g', price: 310 }]);
  });

  it('falls back to the product price when a variant carries no usable price', () => {
    const out = deriveSizeOptions({ price: 150, variants: [{ size: 'S', price: 0, isActive: true }] });
    expect(out).toEqual([{ name: 'S', price: 150 }]);
  });

  it('returns empty for products with neither model', () => {
    expect(deriveSizeOptions({ price: 100 })).toEqual([]);
    expect(deriveSizeOptions(null)).toEqual([]);
  });
});
