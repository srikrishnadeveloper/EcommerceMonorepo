import { describe, it, expect } from 'vitest';
import { getImageUrl, IMAGE_BASE_URL } from '../imageUrl';

// Regression tests for the production 404 bug class: bare filenames and
// non-/images/ relative paths rendered as relative URLs against the Vercel
// origin, where no such assets exist. Every non-absolute image must resolve
// to the backend's /images/ surface.
describe('getImageUrl', () => {
  it('passes through absolute http(s) URLs unchanged', () => {
    expect(getImageUrl('https://cdn.example.com/x.jpg')).toBe('https://cdn.example.com/x.jpg');
    expect(getImageUrl('http://cdn.example.com/x.jpg')).toBe('http://cdn.example.com/x.jpg');
  });

  it('passes through data URLs unchanged', () => {
    const data = 'data:image/png;base64,AAAA';
    expect(getImageUrl(data)).toBe(data);
  });

  it('resolves bare filenames under the backend /images/ surface', () => {
    // THE production bug: 'IMAGE_11.png' used to render as a relative URL
    // -> browser resolved it against the storefront origin -> 404.
    expect(getImageUrl('IMAGE_11.png')).toBe(`${IMAGE_BASE_URL}/images/IMAGE_11.png`);
  });

  it('normalizes leading-slash paths missing the /images/ prefix', () => {
    expect(getImageUrl('/IMAGE_11.png')).toBe(`${IMAGE_BASE_URL}/images/IMAGE_11.png`);
  });

  it('keeps correct /images/ paths as-is (with backend origin)', () => {
    expect(getImageUrl('/images/photo.jpg')).toBe(`${IMAGE_BASE_URL}/images/photo.jpg`);
  });

  it('falls back to the placeholder for empty input', () => {
    expect(getImageUrl('')).toBe(`${IMAGE_BASE_URL}/images/placeholder.svg`);
    expect(getImageUrl(null as any)).toBe(`${IMAGE_BASE_URL}/images/placeholder.svg`);
    expect(getImageUrl(undefined)).toBe(`${IMAGE_BASE_URL}/images/placeholder.svg`);
  });

  it('never returns a relative URL for real input', () => {
    // Any output that lacks a scheme/host when a base is configured is a
    // regression toward the 404 bug class.
    for (const input of ['a.jpg', '/a.jpg', '/images/a.jpg', 'x/y/z.png']) {
      const out = getImageUrl(input);
      if (IMAGE_BASE_URL) {
        expect(out.startsWith(IMAGE_BASE_URL)).toBe(true);
      }
      expect(out).toContain('/images/');
    }
  });
});
