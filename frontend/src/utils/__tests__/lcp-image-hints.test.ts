import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Regression pins: the hero carousel renders its slide imagery as CSS
// backgrounds, so the only preload-scanner-discoverable copy is the hidden
// measurement <img>. Without explicit priority hints the LCP image queues at
// default priority behind every other resource — measurable money-path LCP
// regression. The product-detail main image is the LCP on product pages.
const hero = readFileSync(join(__dirname, '../../components/HeroCarousel.tsx'), 'utf8');
const detail = readFileSync(join(__dirname, '../../components/ProductDetailPage.tsx'), 'utf8');

describe('LCP image priority hints', () => {
  it('hero slide images carry eager+decoding+priority hints', () => {
    expect(hero).toContain('loading="eager"');
    expect(hero).toContain('decoding="async"');
    expect(hero).toContain("fetchPriority={index === activeIndex ? 'high' : 'low'}");
  });

  it('product-detail main image is high priority', () => {
    const idx = detail.indexOf('loading="eager"');
    expect(idx).toBeGreaterThan(-1);
    const window = detail.slice(idx - 700, idx + 200);
    expect(window).toContain('fetchPriority="high"');
    expect(window).toContain('decoding="async"');
  });

  it('below-fold lazy images decode async', () => {
    const lazyCount = (detail.match(/loading="lazy"/g) || []).length;
    const decodingCount = (detail.match(/decoding="async"/g) || []).length;
    // main image (1) + every lazy image must decode async
    expect(decodingCount).toBe(lazyCount + 1);
  });
});
