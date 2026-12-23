/**
 * Regression pins for the product-listing availability honesty fixes (2026-12-24):
 *  1. The GRID card (default view) must surface out-of-stock state — previously only
 *     list view badged, so most users saw unavailable products as normal purchasable cards.
 *  2. The grid quick-action add-to-cart must be honestly disabled for unavailable products.
 *  3. Price-range inputs must accept decimals — integer-only parsing made exact
 *     filtering impossible and mangled typed decimals ("449.01" → digits concatenated).
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

const src = readFileSync(join(__dirname, '..', 'ProductListingPage.tsx'), 'utf8');

describe('product listing availability honesty pins', () => {
  it('grid view renders an out-of-stock badge keyed on product.inStock', () => {
    // The grid return block must contain its own inStock badge — not only the list branch
    const gridStart = src.indexOf('aspect-square bg-gradient-to-br');
    expect(gridStart).toBeGreaterThan(-1);
    const gridBlock = src.slice(gridStart, gridStart + 6000);
    expect(gridBlock).toContain('!product.inStock');
    expect(gridBlock).toContain('Out of Stock');
  });

  it('grid quick-action cart button disables honestly for unavailable products', () => {
    expect(src).toContain('disabled={inCart || !product.inStock}');
    expect(src).toContain('Currently out of stock');
  });

  it('price-range parsing accepts decimal boundaries', () => {
    expect(src).not.toContain('parseInt(minPriceInput, 10)');
    expect(src).not.toContain('parseInt(maxPriceInput, 10)');
    expect(src).toContain('parseFloat(minPriceInput)');
    expect(src).toContain('parseFloat(maxPriceInput)');
    // digit-only regex mangled typed decimals into concatenated digits
    expect(src).toContain('^\\d*\\.?\\d*$');
  });
});
