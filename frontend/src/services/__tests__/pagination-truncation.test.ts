// Pagination-truncation pin: merchandising sections that filter the catalog
// client-side must request the bounded maximum, not the default first page
// (10). Born 2026-12-19: the homepage sale section silently filtered only the
// first 10 products — discounted items beyond that never appeared.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

const SRC = readFileSync(join(__dirname, '..', 'dataService.js'), 'utf8');

describe('pagination truncation guard', () => {
  it('getOnSaleProducts requests the bounded maximum, not the default page', () => {
    const fnStart = SRC.indexOf('getOnSaleProducts');
    const block = SRC.slice(fnStart, fnStart + 900);
    expect(block).toMatch(/products\?limit=50/);
    expect(block).not.toMatch(/apiRequest\(`\/products`\)/);
  });

  it('no merchandising fetch hits the bare /products endpoint', () => {
    expect(SRC).not.toMatch(/apiRequest\([`'"]\/products[`'"]\)/);
  });

  it('catalog-wide client filters never call getProducts bare — the first page is not the catalog', () => {
    // related-products carousels drew only from the first 10 catalog entries
    expect(SRC).not.toMatch(/getProducts\(\)/);
  });
});
