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
    // The catalog mock must mirror the drop: getCart revalidates against live
    // catalog truth (the same truth the server charges at order time), so a
    // fixture still serving the pre-drop price is modeling an impossible world.
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 80, name: 'Almonds', images: [] } })));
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

describe('cart revalidation honesty (2026-12-24 deleted-product false-promise regression pins)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const seedAndImport = async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '', { name: 'Almonds', price: 100, images: [] });
    return svc;
  };

  it('PIN: a product deleted after add-to-cart is marked unavailable and priced out of totals', async () => {
    const svc = await seedAndImport();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 404, json: async () => ({}) }));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toMatch(/no longer available/);
    expect(cart.data.subtotal).toBe(0);
    expect(cart.data.totalItems).toBe(0);
    expect(cart.data.total).toBe(0);
  });

  it('PIN: zero-stock products are marked unavailable even while present in the catalog', async () => {
    const svc = await seedAndImport();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, inStock: false, stockQuantity: 0 } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toMatch(/out of stock/);
    expect(cart.data.subtotal).toBe(0);
  });

  it('PIN: network failure never accuses the catalog — items stay purchasable at snapshot values', async () => {
    const svc = await seedAndImport();
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toBeUndefined();
    expect(cart.data.subtotal).toBe(100);
  });

  it('PIN: a live price change replaces the stale snapshot in totals', async () => {
    const svc = await seedAndImport();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 140, inStock: true, stockQuantity: 9 } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].product.price).toBe(140);
    expect(cart.data.subtotal).toBe(140);
  });
});

describe('cart revalidation variant semantics (2026-12-24 variants-only false-OOS regression pins)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const variantProduct = {
    price: 299,
    inStock: true,
    stockQuantity: 0, // meaningless for variants-only products — stock lives on variants
    hasVariants: true,
    variants: [
      { size: '250g', price: 299, stockQuantity: 7, reservedQuantity: 0, inStock: true, isActive: true },
      { size: '500g', price: 549, stockQuantity: 0, reservedQuantity: 0, inStock: false, isActive: true },
      { size: '1kg', price: 999, stockQuantity: 12, reservedQuantity: 0, inStock: true, isActive: true },
    ],
  };

  it('PIN: variants-only products with healthy variant stock are NOT falsely flagged out of stock', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 2, '', '250g', { name: 'Trail Mix', price: 299, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: variantProduct })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toBeUndefined();
    expect(cart.data.subtotal).toBe(598);
  });

  it('PIN: zero-stock selected variant is honestly flagged', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '500g', { name: 'Trail Mix', price: 549, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: variantProduct })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toMatch(/out of stock/);
    expect(cart.data.subtotal).toBe(0);
  });

  it('PIN: live price for a variant line is the VARIANT price, never the base price', async () => {
    const svc = await importService();
    // line added at a stale price — revalidation must correct to the variant price 999, not base 299
    await svc.addToCart('p1', 1, '', '1kg', { name: 'Trail Mix', price: 950, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: variantProduct })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].product.price).toBe(999);
    expect(cart.data.subtotal).toBe(999);
  });

  it('PIN: untracked-inventory products are sellable even at zero stock numbers', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '', { name: 'Open Asset', price: 100, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, inStock: true, stockQuantity: 0, trackInventory: false } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toBeUndefined();
    expect(cart.data.subtotal).toBe(100);
  });

  it('PIN: fully-reserved variant stock counts as unavailable (reservedQuantity honored)', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '250g', { name: 'Trail Mix', price: 299, images: [] });
    const reserved = { ...variantProduct, variants: variantProduct.variants.map((v) => v.size === '250g' ? { ...v, reservedQuantity: 7 } : v) };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: reserved })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toMatch(/out of stock/);
  });
});

describe('variant-aware cart membership (2026-12-24 inCart variant-blindness pins)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('PIN: hasCartLine matches only the exact size+color composition', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, '', '250g', { name: 'Trail Mix', price: 299, images: [] });
    expect(await svc.hasCartLine('p1', '250g', '')).toBe(true);
    expect(await svc.hasCartLine('p1', '1kg', '')).toBe(false);
    expect(await svc.hasCartLine('p1', '', '')).toBe(false);
    expect(await svc.hasCartLine('p2', '250g', '')).toBe(false);
  });

  it('PIN: matching is case-insensitive and whitespace-tolerant', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 1, 'Black', '250g', { name: 'Trail Mix', price: 299, images: [] });
    expect(await svc.hasCartLine('p1', ' 250g ', 'black')).toBe(true);
  });
});

describe('cart over-quantity clamping (2026-12-24 order-blocking regression pins)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('PIN: quantity exceeding live stock clamps to availability with a visible notice', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 5, '', '250g', { name: 'Trail Mix', price: 299, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: {
      price: 299, inStock: true, stockQuantity: 0, hasVariants: true,
      variants: [{ size: '250g', price: 299, stockQuantity: 3, reservedQuantity: 0, inStock: true, isActive: true }],
    } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].quantity).toBe(3);
    expect(cart.data.items[0].quantityClamped).toMatch(/Only 3 in stock/);
    expect(cart.data.items[0].unavailable).toBeUndefined();
    expect(cart.data.subtotal).toBe(299 * 3);
  });

  it('PIN: reserved stock reduces what clamping allows', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 5, '', '', { name: 'Almonds', price: 100, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, inStock: true, stockQuantity: 4, reservedQuantity: 2 } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].quantity).toBe(2);
  });

  it('PIN: untracked products are never clamped', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 15, '', '', { name: 'Open', price: 100, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, inStock: true, stockQuantity: 3, trackInventory: false } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].quantity).toBe(15);
    expect(cart.data.items[0].quantityClamped).toBeUndefined();
  });

  it('PIN: zero-available lines stay unavailable-flagged rather than clamped to zero', async () => {
    const svc = await importService();
    await svc.addToCart('p1', 3, '', '', { name: 'Almonds', price: 100, images: [] });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, inStock: false, stockQuantity: 0 } })));
    const cart = await svc.getCart();
    expect(cart.data.items[0].unavailable).toMatch(/out of stock/);
    expect(cart.data.items[0].quantity).toBe(3);
  });
});

describe('productData-less quick-add path (listing/search/related call signature)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: { price: 100, name: 'Trail Mix', images: [] } })));
  });

  it('adds without throwing when no productData is passed upfront — regression pin for the productOnce TDZ crash that killed every quick-add (2026-12-23)', async () => {
    const svc = await importService();
    // This exact call shape — no fifth argument — is what every listing,
    // search, related-products and wishlist quick-add uses. A TDZ
    // ReferenceError here once made all of them silently dead.
    const res = await svc.addToCart('p-quick', 1, '', '');
    expect(res).not.toBeNull();
    expect(res.data.totalItems).toBe(1);
    // Price must come from the fetched product (100), not collapse to zero.
    expect(res.data.subtotal).toBe(100);
  });

  it('reuses one fetch for the price probe and name hydration', async () => {
    const svc = await importService();
    const fetchMock = globalThis.fetch as any;
    await svc.addToCart('p-once', 1, '', '');
    expect(fetchMock.mock.calls.length).toBeLessThanOrEqual(1);
  });
});

describe('cross-tab race closure (2026-12-23)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('a concurrent write landing mid-add is not obliterated — the final write merges fresh state', async () => {
    // The race: tab A reads the cart, awaits the product fetch, then writes.
    // Tab B writes in between. Pre-fix A wrote its stale snapshot and B's item
    // vanished. The fetch mock mutates the store mid-flight to simulate tab B.
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      // Tab B writes a different product while tab A's fetch is in flight.
      localStorage.setItem('guestCart', JSON.stringify([{ productId: 'p-other', quantity: 1, price: 50, name: 'Other', images: [] }]));
      return okJson({ success: true, data: { price: 100, name: 'Trail Mix', images: [] } });
    }));
    const svc = await importService();
    const res = await svc.addToCart('p-quick', 1, '', '');
    expect(res).not.toBeNull();
    const raw = JSON.parse(localStorage.getItem('guestCart') || '[]');
    const ids = raw.map((i: any) => i.productId).sort();
    expect(ids).toEqual(['p-other', 'p-quick']);
  });
});
