// Regression pin: product pages must inject product-specific social-sharing
// meta AND restore the generic store meta on navigation away — overwriting
// the static index.html tags without restoration would leave the rest of
// the site with broken or absent og:* content.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../components/ProductDetailPage.tsx', import.meta.url), 'utf8');

describe('product social-sharing meta', () => {
  it('injects product-specific og and twitter meta', () => {
    expect(src).toContain('injectProductMeta(prod, canonicalUrl)');
    expect(src).toContain("'og:title'");
    expect(src).toContain("'og:image'");
    expect(src).toContain("'twitter:image'");
    expect(src).toContain("'product'");
  });

  it('uses the canonical product URL, never the homepage', () => {
    expect(src).toContain("setMetaTag('', 'property', 'og:url', productUrl)");
  });

  it('restores original generic meta on cleanup instead of removing it', () => {
    expect(src).toContain('removeProductMeta();');
    expect(src).toContain('originalMetaContent');
    expect(src).toContain("el.setAttribute('content', original)");
  });
});
