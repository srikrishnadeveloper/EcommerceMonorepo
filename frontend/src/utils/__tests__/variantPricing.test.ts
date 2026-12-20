import { describe, it, expect } from 'vitest';
import { resolveInitialPrice, findMatchingVariant } from '../variantPricing';

describe('resolveInitialPrice', () => {
  const base = {
    price: 500,
    sizes: [{ name: '250g' }, { name: '500g' }],
    colors: [{ name: 'Natural' }],
    variants: [
      { size: '250g', color: { name: 'Natural' }, price: 450, isActive: true },
      { size: '500g', color: { name: 'Natural' }, price: 800, isActive: true },
    ],
  };

  it('uses the first-size/first-color variant price, not the base price', () => {
    expect(resolveInitialPrice(base)).toBe(450);
  });

  it('falls back to base price when no variants exist', () => {
    expect(resolveInitialPrice({ price: 500 })).toBe(500);
  });

  it('falls back to base price when the initial selection matches no variant', () => {
    expect(resolveInitialPrice({ price: 500, sizes: [{ name: '1kg' }], colors: [], variants: base.variants })).toBe(500);
  });

  it('ignores inactive variants', () => {
    const inactive = { ...base, variants: [{ ...base.variants[0], isActive: false }, base.variants[1]] };
    expect(resolveInitialPrice(inactive)).toBe(500);
  });

  it('matches case-insensitively with whitespace tolerance', () => {
    expect(findMatchingVariant(base, ' 250G ', 'natural')?.price).toBe(450);
  });
});
