import { describe, it, expect } from 'vitest';
import { getImageUrl, IMAGE_BASE_URL } from '../imageUrl';

// Regression tests for the production 404 bug classes: bare filenames must
// resolve to the backend's /images/ surface (product images live in the
// database), while root-anchored repo-static assets must pass through
// untouched (they serve from the vite publicDir mirror at the server root).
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

  it('passes root-anchored static assets through unchanged', () => {
    // Repo-static assets (heroes, brand) live in the vite publicDir mirror and
    // serve at the server ROOT — /hero-1.webp is a real static file. Routing
    // these through the backend /images/ surface 404s because the static
    // variants do not exist in the database (production-verified 2026-12-21:
    // every hero on the homepage was a 404). The /images/ prefix remains the
    // sole marker of a backend database image.
    expect(getImageUrl('/hero-1.webp')).toBe('/hero-1.webp');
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
    for (const input of ['a.jpg', '/images/a.jpg', 'x/y/z.png']) {
      const out = getImageUrl(input);
      if (IMAGE_BASE_URL) {
        expect(out.startsWith(IMAGE_BASE_URL)).toBe(true);
      }
      expect(out).toContain('/images/');
    }
    // root-anchored static assets are the deliberate exception — they resolve
    // against the publicDir mirror at the server root, not the backend.
    expect(getImageUrl('/a.jpg')).toBe('/a.jpg');
  });
});
