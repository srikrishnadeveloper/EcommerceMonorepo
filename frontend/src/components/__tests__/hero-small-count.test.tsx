import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pin for the small-count carousel fix (2026-12-23): with 1-2 configured
// slides the carousel rendered the same slide in multiple positions —
// triplicated side-by-side in the storefront. Small configurations must
// render only the active slide.

describe('hero carousel small-count rendering', () => {
  const src = readFileSync(join(__dirname, '..', 'HeroCarousel.tsx'), 'utf8');

  it('short-circuits to center-only rendering below 3 slides', () => {
    expect(src).toMatch(/if \(total < 3\) \{/);
    expect(src).toMatch(/return \[\{ slide: slides\[activeIndex\], index: activeIndex, position: 'center' \}\];/);
  });

  it('the three-position layout only builds after the small-count guard', () => {
    const guardIdx = src.indexOf('if (total < 3)');
    const leftIdx = src.indexOf("position: 'left'");
    expect(guardIdx).toBeGreaterThan(-1);
    expect(leftIdx).toBeGreaterThan(guardIdx);
  });
});
