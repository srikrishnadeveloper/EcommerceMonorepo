import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const ogImagePath = join(__dirname, '../../../../images/og-image.webp');

const readVp8Dimensions = (bytes: Buffer) => {
  expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
  expect(bytes.subarray(8, 12).toString('ascii')).toBe('WEBP');
  expect(bytes.subarray(12, 16).toString('ascii')).toBe('VP8 ');
  return {
    width: bytes.readUInt16LE(26) & 0x3fff,
    height: bytes.readUInt16LE(28) & 0x3fff,
  };
};

describe('storefront social-preview evidence', () => {
  it('pins the shared OG image as a real-size 1200x630 product capture', () => {
    const bytes = readFileSync(ogImagePath);
    expect(readVp8Dimensions(bytes)).toEqual({ width: 1200, height: 630 });
    // The prior text-on-gradient card was ~13.7 KB; a real storefront capture
    // with product photography is substantially richer. The threshold is not a
    // compression target, only a regression guard against swapping back to a
    // flat text card.
    expect(bytes.length).toBeGreaterThan(20000);
  });

  it('references the canonical absolute OG asset for large-card crawlers', () => {
    const html = readFileSync(join(__dirname, '../../../index.html'), 'utf8');
    expect(html).toContain('og:image" content="https://nutrinuts-store-tan.vercel.app/og-image.webp"');
    expect(html).toContain('og:image:width" content="1200"');
    expect(html).toContain('og:image:height" content="630"');
    expect(html).toContain('twitter:card" content="summary_large_image"');
    expect(html).toContain('twitter:image" content="https://nutrinuts-store-tan.vercel.app/og-image.webp"');
  });
});
