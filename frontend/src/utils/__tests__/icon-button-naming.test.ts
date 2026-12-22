import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Static guards for icon-only button naming — an icon-only <button> with no
// accessible name announces as a bare "button" to screen readers. The live
// axe audit of 2026-12-22 found exactly this in the mobile related-products
// carousel (critical in production); inspection then surfaced the same
// latent disease in the toast dismiss, the pagination controls, and the
// review star picker — all invisible to page-load scans because they render
// conditionally. These pins keep every one of them named.
const read = (rel: string) => readFileSync(join(__dirname, '..', '..', rel), 'utf8');

describe('icon-only button naming invariants', () => {
  it('related-products carousel buttons are named', () => {
    const src = read('components/ProductDetailPage.tsx');
    expect(src).toContain('aria-label="Previous related products"');
    expect(src).toContain('aria-label="Next related products"');
  });

  it('toast dismiss button is named — transient UI escapes page-load scans', () => {
    const src = read('components/Toast.tsx');
    expect(src).toContain('aria-label="Dismiss notification"');
  });

  it('pagination controls are named — they only render when totalPages > 1', () => {
    const src = read('components/ProductListingPage.tsx');
    expect(src).toContain('aria-label="Previous page"');
    expect(src).toContain('aria-label="Next page"');
  });

  it('star rating picker buttons announce their value', () => {
    const src = read('components/ProductReviews.tsx');
    expect(src).toContain('aria-label={`Rate ${star} out of 5 stars`}');
  });
});
