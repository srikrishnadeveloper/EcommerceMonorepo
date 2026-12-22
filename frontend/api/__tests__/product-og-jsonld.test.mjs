// Behavioral proof: the live crawler path (this serverless function IS what
// social crawlers hit — the vercel rewrite sends them here) emits valid
// Product JSON-LD with correct price/currency/stock-aware availability, and
// admin-controlled product names can never break out of the script block.
import { describe, it, expect, vi, beforeEach } from 'vitest';
import handler from '../product-og.js';

function mockRes() {
  return {
    statusCode: 0, headers: {}, body: '',
    status(c) { this.statusCode = c; return this; },
    setHeader(k, v) { this.headers[k] = v; },
    send(b) { this.body = b; return this; },
  };
}

function mockFetchWith(product) {
  vi.stubGlobal('fetch', async () => ({
    ok: true,
    json: async () => ({ data: product }),
  }));
}

describe('product-og serverless crawler response', () => {
  beforeEach(() => vi.unstubAllGlobals());

  it('carries valid Product JSON-LD with offers', async () => {
    mockFetchWith({
      _id: 'abc123', name: 'Test Almonds', description: 'Fine nuts',
      price: 499, slug: 'test-almonds', images: ['/images/almonds.webp'], inStock: true,
    });
    const res = mockRes();
    await handler({ query: { id: 'test-almonds' } }, res);
    const ldMatch = res.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/);
    expect(ldMatch, 'JSON-LD block missing — rich results impossible').toBeTruthy();
    // the [^<]+ match itself is the breakout proof: zero raw `<` inside the block
    const ld = JSON.parse(ldMatch[1]);
    expect(ld['@type']).toBe('Product');
    expect(ld.offers.price).toBe(499);
    expect(ld.offers.priceCurrency).toBe('INR');
    expect(ld.offers.availability).toBe('https://schema.org/InStock');
  });

  it('flips availability to OutOfStock when inventory is exhausted', async () => {
    mockFetchWith({
      _id: 'x', name: 'Gone', price: 100, trackInventory: true, stockQuantity: 5, reservedQuantity: 5,
    });
    const res = mockRes();
    await handler({ query: { id: 'x' } }, res);
    const ld = JSON.parse(res.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    expect(ld.offers.availability).toBe('https://schema.org/OutOfStock');
  });

  it('hostile product names cannot break out of the script block', async () => {
    mockFetchWith({ _id: 'y', name: 'Evil </script><script>alert(1)</script>', price: 1 });
    const res = mockRes();
    await handler({ query: { id: 'y' } }, res);
    expect(res.body.includes('</script><script>alert')).toBe(false);
    expect(res.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/), 'JSON-LD corrupted by hostile input').toBeTruthy();
  });

  it('emits aggregateRating for rated products and omits it for unrated ones', async () => {
    mockFetchWith({ _id: 'r', name: 'Rated', price: 100, rating: 4.6, reviews: 78 });
    const res = mockRes();
    await handler({ query: { id: 'r' } }, res);
    const ld = JSON.parse(res.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    expect(ld.aggregateRating).toEqual({ '@type': 'AggregateRating', ratingValue: 4.6, reviewCount: 78 });

    // zero-review products must not carry an invalid zero aggregate
    mockFetchWith({ _id: 'r2', name: 'Unrated', price: 100, rating: 0, reviews: 0 });
    const res2 = mockRes();
    await handler({ query: { id: 'r2' } }, res2);
    const ld2 = JSON.parse(res2.body.match(/<script type="application\/ld\+json">([^<]+)<\/script>/)[1]);
    expect(ld2.aggregateRating).toBeUndefined();
  });
});
