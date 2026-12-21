import { describe, it, expect, beforeEach } from 'vitest';
import { storeGuestOrderToken, getGuestOrderToken } from '../guestOrder';

// Guest order tracking tokens are the ONLY way a guest customer can ever see
// their order again — the money-adjacent contract: a write with missing
// inputs must no-op (never strand the order behind an empty token), and the
// read path must never throw or return garbage for unknown orders.

const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};

describe('guest order token storage', () => {
  beforeEach(() => store.clear());

  it('round-trips a stored token exactly', () => {
    storeGuestOrderToken('order-1', 'tok-abc');
    expect(getGuestOrderToken('order-1')).toBe('tok-abc');
  });

  it('a write with a missing token must no-op — an empty token would strand the order forever', () => {
    storeGuestOrderToken('order-1', undefined);
    expect(getGuestOrderToken('order-1')).toBe('');
    storeGuestOrderToken('order-1', '');
    expect(getGuestOrderToken('order-1')).toBe('');
  });

  it('a write with a missing order id must no-op — garbage keys pollute storage', () => {
    storeGuestOrderToken('', 'tok-abc');
    expect(store.size).toBe(0);
  });

  it('reading unknown or missing orders returns empty, never throws', () => {
    expect(getGuestOrderToken('never-existed')).toBe('');
    expect(getGuestOrderToken(undefined)).toBe('');
    expect(getGuestOrderToken('')).toBe('');
  });
});
