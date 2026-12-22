// Deployment-contract regression: external rewrites may honor deliberate
// upstream cache policy, but vercel.json must never force-cache upstream
// responses. Forced CDN headers cached even an upstream 503 in production.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const vercel = JSON.parse(readFileSync('vercel.json', 'utf8'));
const headerBlock = (source: string) =>
  vercel.headers.find((entry: { source: string }) => entry.source === source);

describe('vercel external-rewrite cache contract', () => {
  it('enables origin-controlled caching for images without forcing cacheability', () => {
    const images = headerBlock('/images/(.*)');
    expect(images).toBeDefined();
    expect(images.headers).toEqual([
      { key: 'x-vercel-enable-rewrite-caching', value: '1' },
    ]);
  });

  it('enables origin-controlled caching for exactly bounded public catalog APIs', () => {
    const api = headerBlock('/api/(products|categories|siteconfig)(/.*)?');
    expect(api).toBeDefined();
    expect(api.headers).toEqual([
      { key: 'x-vercel-enable-rewrite-caching', value: '1' },
    ]);
  });

  it('does not override CDN cache policy or tags at the edge layer', () => {
    const forbidden = new Set(['CDN-Cache-Control', 'Vercel-CDN-Cache-Control', 'Vercel-Cache-Tag']);
    for (const source of ['/images/(.*)', '/api/(products|categories|siteconfig)(/.*)?']) {
      const keys = headerBlock(source).headers.map((header: { key: string }) => header.key);
      expect(keys.filter((key: string) => forbidden.has(key))).toEqual([]);
    }
  });
});
