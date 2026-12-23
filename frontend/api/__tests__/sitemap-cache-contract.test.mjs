// Sitemap resilience contract: the edge cache must outlive backend outages
// (stale-while-revalidate window in hours, not minutes) so crawlers keep
// receiving the last good sitemap instead of hours of 503s — same resilience
// class as the public catalog API. The honest-503 path must remain for the
// cold-cache case. Updated 2026-12-24: the cold-cache failure path now
// serves a core-routes-only document (those routes verifiably exist) rather
// than a bare 503 — valid XML beats a retry signal for routes we know exist.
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

  it('backend failure degrades to a core-routes-only sitemap — never empty, never a bare 503', async () => {
    fetch.mockResolvedValue({ ok: false, status: 503 });
    const res = mockRes();
    await handler({}, res);
    // Static app routes verifiably exist during a backend outage, so the
    // degraded document serves exactly them — valid XML crawlers can use —
    // with product URLs omitted until the catalog recovers.
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('application/xml');
    expect(res.body).toContain('<urlset');
    expect(res.body).toContain('/products');
    expect(res.body).not.toContain('test-almonds');
    // Short cache so recovery propagates fast.
    expect(res.headers['cache-control']).toContain('max-age=300');
  });
});
