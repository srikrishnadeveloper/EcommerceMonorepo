// Deployment-contract regression: external rewrites may honor deliberate
// upstream cache policy, but vercel.json must never force-cache upstream
// responses. Forced CDN headers cached even an upstream 503 in production.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

type VercelHeader = { key: string; value: string };
type VercelHeaderBlock = { source: string; headers: VercelHeader[] };
type VercelConfig = { headers: VercelHeaderBlock[] };

const readVercelConfig = (path: string): VercelConfig => JSON.parse(readFileSync(path, 'utf8'));
const headerBlock = (config: VercelConfig, source: string): VercelHeaderBlock => {
  const block = config.headers.find((entry) => entry.source === source);
  if (!block) throw new Error(`missing vercel header block: ${source}`);
  return block;
};

const expectOriginControlledOnly = (block: VercelHeaderBlock) => {
  expect(block.headers).toEqual([
    { key: 'x-vercel-enable-rewrite-caching', value: '1' },
  ]);
};

describe('storefront vercel external-rewrite cache contract', () => {
  const vercel = readVercelConfig('vercel.json');

  it('enables origin-controlled caching for images without forcing cacheability', () => {
    expectOriginControlledOnly(headerBlock(vercel, '/images/(.*)'));
  });

  it('enables origin-controlled caching for exactly bounded public catalog APIs', () => {
    expectOriginControlledOnly(headerBlock(vercel, '/api/(products|categories|siteconfig)(/.*)?'));
  });

  it('does not override CDN cache policy or tags at the edge layer', () => {
    const forbidden = new Set(['CDN-Cache-Control', 'Vercel-CDN-Cache-Control', 'Vercel-Cache-Tag']);
    for (const source of ['/images/(.*)', '/api/(products|categories|siteconfig)(/.*)?']) {
      const keys = headerBlock(vercel, source).headers.map((header: { key: string }) => header.key);
      expect(keys.filter((key: string) => forbidden.has(key))).toEqual([]);
    }
  });
});

describe('admin vercel external-rewrite cache contract', () => {
  it('keeps admin image proxy caching origin-controlled too', () => {
    const adminVercel = readVercelConfig('../adminfrontend/vercel.json');
    expectOriginControlledOnly(headerBlock(adminVercel, '/images/(.*)'));
  });
});
