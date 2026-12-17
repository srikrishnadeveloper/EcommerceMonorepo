import { describe, it, expect, vi, beforeEach } from 'vitest';

// The guest-facing order endpoints are the only visibility guests have into
// their money — regression here silently strands paying customers. These
// tests pin the request shapes (method, URL, token placement, body) of the
// service methods that call them.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
});

const postMock = vi.hoisted(() => vi.fn().mockResolvedValue({ data: { success: true } }));
vi.mock('axios', () => ({
  default: {
    create: () => ({
      post: postMock,
      get: vi.fn().mockResolvedValue({ data: {} }),
      interceptors: { request: { use: () => {} }, response: { use: () => {} } },
    }),
  },
}));

import orderService from '../orderService';

describe('orderService guest endpoints', () => {
  beforeEach(() => postMock.mockClear());

  it('requestGuestReturn posts message body to the tokenized guest return route', async () => {
    await (orderService as any).requestGuestReturn('order123', 'tok_abc', 'item arrived damaged');
    expect(postMock).toHaveBeenCalledTimes(1);
    const [url, body] = postMock.mock.calls[0];
    expect(url).toContain('/orders/guest/order123/return');
    expect(url).not.toContain('tok_abc'); // tokens never belong in URLs (log leakage)
    expect(JSON.stringify(body)).toContain('item arrived damaged');
    expect(JSON.stringify(body)).toContain('tok_abc'); // token travels in the body
  });

  it('requestReturn posts to the authenticated return route with the message', async () => {
    await (orderService as any).requestReturn('order456', 'wrong size ordered');
    const [url, body] = postMock.mock.calls[0];
    expect(url).toContain('/orders/order456/return');
    expect(JSON.stringify(body)).toContain('wrong size ordered');
  });
});
