// Sitemap resilience contract: the edge cache must outlive backend outages
// (stale-while-revalidate window in hours, not minutes) so crawlers keep
// receiving the last good sitemap instead of hours of 503s — same resilience
// class as the public catalog API. The honest-503 path must remain for the
// cold-cache case.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import handler from '../sitemap.js';

function mockRes() {
  const headers = {};
  return {
    headers,
    statusCode: null,
    body: null,
    setHeader(k, v) { headers[k.toLowerCase()] = v; },
    status(code) { this.statusCode = code; return this; },
    send(b) { this.body = b; return this; },
  };
}

const oneProduct = {
  data: [{ _id: 'p1', slug: 'test-almonds', updatedAt: '2026-12-01T00:00:00Z' }],
  pagination: { hasNextPage: false },
};

describe('sitemap cache contract', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('successful renders carry a stale-while-revalidate window of at least 6 hours', async () => {
    fetch.mockResolvedValue({
      ok: true,
      json: async () => oneProduct,
    });
    const res = mockRes();
    await handler({}, res);
    expect(res.statusCode).toBe(200);
    const cc = res.headers['cache-control'] || '';
    const swr = cc.match(/stale-while-revalidate=(\d+)/);
    expect(swr, `missing swr in: ${cc}`).toBeTruthy();
    expect(Number(swr[1])).toBeGreaterThanOrEqual(6 * 3600);
    expect(res.body).toContain('test-almonds');
  });

  it('backend failure degrades to honest 503, never a silent empty sitemap', async () => {
    fetch.mockResolvedValue({ ok: false, status: 503 });
    const res = mockRes();
    await handler({}, res);
    expect(res.statusCode).toBe(503);
  });
});
