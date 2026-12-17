import { describe, it, expect } from 'vitest';
import { getImageUrl, IMAGE_BASE_URL } from '../imageUrl';

// Regression tests for the admin-panel variant of the production 404 bug
// class: bare filenames must resolve under the backend's /images/ surface —
// the backend serves ONLY /images/:filename, and four ad-hoc resolvers in
// modals each mangled a different shape (missing slashes, double prefixes).
describe('getImageUrl (admin)', () => {
  it('passes through absolute http(s) URLs unchanged', () => {
    expect(getImageUrl('https://cdn.example.com/x.jpg')).toBe('https://cdn.example.com/x.jpg');
  });

  it('passes through data URLs unchanged', () => {
    const data = 'data:image/png;base64,AAAA';
    expect(getImageUrl(data)).toBe(data);
  });

  it('resolves bare filenames under the backend /images/ surface', () => {
    expect(getImageUrl('IMAGE_11.png')).toBe(`${IMAGE_BASE_URL}/images/IMAGE_11.png`);
  });

  it('normalizes root-anchored paths missing the /images/ prefix', () => {
    expect(getImageUrl('/IMAGE_11.png')).toBe(`${IMAGE_BASE_URL}/images/IMAGE_11.png`);
  });

  it('keeps correct /images/ paths as-is — no double prefix', () => {
    // The CustomerDetailModal bug: hardcoded `/images/` templates produced
    // /images//images/x for already-correct data.
    expect(getImageUrl('/images/photo.jpg')).toBe(`${IMAGE_BASE_URL}/images/photo.jpg`);
    expect(getImageUrl('/images/photo.jpg')).not.toContain('/images//images/');
  });

  it('falls back to the placeholder for empty input', () => {
    expect(getImageUrl('')).toContain('/images/placeholder.svg');
    expect(getImageUrl(null as any)).toContain('/images/placeholder.svg');
    expect(getImageUrl(undefined)).toContain('/images/placeholder.svg');
  });
});
