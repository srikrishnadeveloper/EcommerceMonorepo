import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createHash } from 'node:crypto';

// The storefront CSP is strict (script-src 'self' + razorpay), so the inline
// JSON-LD structured-data blocks only survive because their exact sha256
// hashes are allowlisted in vercel.json. Anyone editing the JSON-LD in
// index.html MUST update the hashes — this test fails otherwise.

describe('CSP / JSON-LD hash drift', () => {
  it('every inline ld+json block is hash-allowlisted in vercel.json CSP', () => {
    const html = readFileSync(join(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    const vercel = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'vercel.json'), 'utf8'));
    const cspEntry = vercel.headers
      .flatMap((h: any) => h.headers)
      .find((h: any) => h.key === 'Content-Security-Policy');
    expect(cspEntry).toBeTruthy();
    const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)];
    expect(blocks.length).toBeGreaterThan(0);
    for (const m of blocks) {
      const hash = 'sha256-' + createHash('sha256').update(m[1] as string, 'utf8').digest('base64');
      expect(cspEntry.value).toContain(`'${hash}'`);
    }
  });

  it('every preconnect origin is allowed by connect-src', () => {
    const html = readFileSync(join(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    const vercel = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'vercel.json'), 'utf8'));
    const cspEntry = vercel.headers
      .flatMap((h: any) => h.headers)
      .find((h: any) => h.key === 'Content-Security-Policy');
    const connectSrc = cspEntry.value.match(/connect-src ([^;]+)/)?.[1] || '';
    const preconnectHosts = [...html.matchAll(/<link rel="preconnect" href="https:\/\/([^"/]+)/g)].map((m) => m[1]);
    expect(preconnectHosts.length).toBeGreaterThan(0);
    for (const host of preconnectHosts) {
      expect(connectSrc).toContain(`https://${host}`);
    }
  });
});
