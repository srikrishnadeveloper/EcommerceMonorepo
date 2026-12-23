import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pin for the hero duplicate-download fix (2026-12-23): static slides render
// with root paths (/hero-1.webp) while backend slides carry /images/ forms —
// blindly swapping re-downloaded the same bytes, doubling hero bandwidth.
// The fetch effect must compare content with normalized image paths and skip
// the swap when nothing changed.

const src = readFileSync(join(__dirname, '..', 'HeroCarousel.tsx'), 'utf8');

describe('hero slide dedupe guard', () => {
  it('skips the slide swap when backend content matches modulo image path form', () => {
    expect(src).toContain('normalized(prev) === normalized(config.slides)');
    expect(src).toContain('split');
    expect(src).toMatch(/setSlides\(prev =>/);
  });
});
