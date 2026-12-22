import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('CSP preconnect integrity', () => {
  it('every preconnect origin is allowed by connect-src', () => {
    const html = readFileSync(join(__dirname, '..', '..', '..', 'index.html'), 'utf8');
    const vercel = JSON.parse(readFileSync(join(__dirname, '..', '..', '..', 'vercel.json'), 'utf8'));
    const cspEntry = vercel.headers
      .flatMap((h: any) => h.headers)
      .find((h: any) => h.key === 'Content-Security-Policy');
    expect(cspEntry).toBeTruthy();
    const connectSrc = cspEntry.value.match(/connect-src ([^;]+)/)?.[1] || '';
    const preconnectHosts = [...html.matchAll(/<link rel="preconnect" href="https:\/\/([^"/]+)/g)].map((m) => m[1]);
    expect(preconnectHosts.length).toBeGreaterThan(0);
    for (const host of preconnectHosts) {
      expect(connectSrc).toContain(`https://${host}`);
    }
  });
});
