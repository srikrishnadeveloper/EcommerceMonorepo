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
const responseErrorHandler = vi.hoisted(() => ({ current: null as null | ((error: unknown) => Promise<never>) }));
vi.mock('axios', () => ({
  default: {
    create: () => ({
      post: postMock,
      get: vi.fn().mockResolvedValue({ data: {} }),
      interceptors: {
        request: { use: () => {} },
        response: { use: (_success: unknown, errorHandler: (error: unknown) => Promise<never>) => { responseErrorHandler.current = errorHandler; } },
      },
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


  it('forced 401 auth expiry erases legacy and owner-scoped checkout drafts', async () => {
    const sessionData = new Map<string, string>();
    vi.stubGlobal('window', {
      location: { pathname: '/orders', href: '' },
      sessionStorage: {
        get length() { return sessionData.size; },
        key: (index: number) => Array.from(sessionData.keys())[index] ?? null,
        getItem: (key: string) => (sessionData.has(key) ? sessionData.get(key)! : null),
        setItem: (key: string, value: string) => { sessionData.set(key, String(value)); },
        removeItem: (key: string) => { sessionData.delete(key); },
      },
    });
    store.set('token', 'expired-token');
    store.set('user', JSON.stringify({ _id: 'customer-a' }));
    sessionData.set('checkout-draft', 'legacy');
    sessionData.set('checkout-draft:user:customer-a', 'sensitive');
    sessionData.set('unrelated', 'keep');

    await expect(responseErrorHandler.current?.({ response: { status: 401 } })).rejects.toBeTruthy();

    expect(sessionData.has('checkout-draft')).toBe(false);
    expect(sessionData.has('checkout-draft:user:customer-a')).toBe(false);
    expect(sessionData.get('unrelated')).toBe('keep');
  });

  it('requestReturn posts to the authenticated return route with the message', async () => {
    await (orderService as any).requestReturn('order456', 'wrong size ordered');
    const [url, body] = postMock.mock.calls[0];
    expect(url).toContain('/orders/order456/return');
    expect(JSON.stringify(body)).toContain('wrong size ordered');
  });
});
