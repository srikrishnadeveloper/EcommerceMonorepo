import { describe, it, expect, beforeEach, vi } from 'vitest';

// Minimal browser shims for the node test environment (same pattern as
// wishlistService.test.ts).
const store = new Map<string, string>();
const localStorageShim = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => { store.set(k, String(v)); },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
};
const windowShim = {
  addEventListener: () => {},
  dispatchEvent: () => true,
};
vi.stubGlobal('localStorage', localStorageShim);
vi.stubGlobal('window', windowShim);

const importService = async () => {
  vi.resetModules();
  const mod = await import('../cartService');
  return mod.default as any;
};

const okJson = (body: any) => ({ ok: true, status: 200, json: async () => body }) as Response;

describe('cartService guest cart math', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, name: 'X', images: [] } })));
  });

  it('adds items and computes subtotal with flat shipping below the threshold', async () => {
    const svc = await importService();
    const res = await svc.addToCart('p1', 2, '', '', { name: 'Almonds', price: 20, images: [] });
    expect(res.data.subtotal).toBe(40);
    expect(res.data.shipping).toBe(10); // ₹40 < ₹500 threshold → flat fee
    expect(res.data.total).toBe(50);
    expect(res.data.totalItems).toBe(2);
  });

  it('ships free strictly above the ₹500 threshold', async () => {
    const svc = await importService();
    const res = await svc.addToCart('p1', 3, '', '', { name: 'Almonds', price: 200, images: [] });
    expect(res.data.subtotal).toBe(600);
    expect(res.data.shipping).toBe(0);
    expect(res.data.total).toBe(600);
  });

  it('at exactly ₹500 the flat fee still applies (boundary is strict)', async () => {
    const svc = await importService();
    const res = await svc.addToCart('p1', 5, '', '', { name: 'Almonds', price: 100, images: [] });
    expect(res.data.subtotal).toBe(500);
    expect(res.data.shipping).toBe(10);
  });

  it('quantity updates enforce the same merchandise cap as additions', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '', { name: 'Almonds', price: 1000, images: [] });
    const res = await svc.updateCartItem('p1_0', 3);
    expect(res.data.items[0].quantity).toBe(2);
    expect(res.data.subtotal).toBe(2000);
  });

  it('merges same product+variant into one line but keeps different variants separate', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, 'red', 'M', { name: 'Shirt', price: 30, images: [] });
    await svc.addToCart('p1', 2, 'red', 'M', { name: 'Shirt', price: 30, images: [] });
    await svc.addToCart('p1', 1, 'blue', 'M', { name: 'Shirt', price: 30, images: [] });
    const cart = await svc.getCart();
    const redM = cart.data.items.filter((it: any) => it.selectedColor === 'red');
    expect(redM).toHaveLength(1);
    expect(redM[0].quantity).toBe(3);
    expect(cart.data.items).toHaveLength(2);
  });

  it('empty cart carries no shipping fee', async () => {
    const svc = await importService();
    const cart = await svc.getCart();
    expect(cart.data.shipping).toBe(0);
    expect(cart.data.total).toBe(0);
  });

  it('merchandise cap blocks additions past ₹2,000 subtotal, not shipping-inclusive total', async () => {
    const svc = await importService();
    // ₹1,995 in cart: subtotal under cap, total over cap with shipping.
    await svc.addToCart('p1', 1, '', '', { name: 'Big', price: 1995, images: [] });
    // A ₹4 addition keeps subtotal at ₹1,999 — allowed under the merchandise cap
    // even though shipping-inclusive math would exceed ₹2,000.
    const res = await svc.addToCart('p2', 1, '', '', { name: 'Small', price: 4, images: [] });
    expect(res).not.toBeNull();
    expect(res.data.subtotal).toBe(1999);
  });

  it('refuses new items that push subtotal past the cap and returns null', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '', { name: 'Big', price: 1995, images: [] });
    const res = await svc.addToCart('p2', 1, '', '', { name: 'Over', price: 10, images: [] });
    expect(res).toBeNull();
    const cart = await svc.getCart();
    expect(cart.data.totalItems).toBe(1); // unchanged
  });

  it('re-adding an existing item refreshes its price from fresh product data', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '', { name: 'Almonds', price: 100, images: [] });
    // Price drops before the second add — the cart must not keep charging the stale price.
    await svc.addToCart('p1', 1, '', '', { name: 'Almonds', price: 80, images: [] });
    const cart = await svc.getCart();
    expect(cart.data.subtotal).toBe(160);
  });

  it('corrupted localStorage data resets to an empty cart instead of throwing', async () => {
    localStorage.setItem('guestCart', '{not json');
    const svc = await importService();
    const cart = await svc.getCart();
    expect(cart.data.items).toHaveLength(0);
  });
});
