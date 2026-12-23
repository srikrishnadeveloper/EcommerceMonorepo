import { describe, it, expect, beforeEach, vi } from 'vitest';

// The service targets browser APIs; the suite runs in the node environment, so
// provide the minimal localStorage/window surface it actually touches.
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

// wishlistService is a singleton; re-import fresh per test via module reset.
const importService = async () => {
  vi.resetModules();
  const mod = await import('../wishlistService');
  return mod.default as any;
};

const product = (id: string) => ({ _id: id, name: `P${id}`, price: 100, images: [] });

const okJson = (body: any) => ({ ok: true, status: 200, json: async () => body }) as Response;

describe('wishlistService server integration', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('uses the server API for authenticated users and returns populated products', async () => {
    localStorage.setItem('token', 'tok');
    const items = [product('a1'), product('b2')];
    const fetchMock = vi.fn().mockResolvedValue(okJson({ success: true, data: items, count: 2 }));
    vi.stubGlobal('fetch', fetchMock);

    const svc = await importService();
    const res = await svc.getWishlist();

    expect(res.count).toBe(2);
    expect(res.data[0].name).toBe('Pa1');
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/wishlist',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: 'Bearer tok' }) })
    );
  });

  it('drops null entries from populated server data (deleted products)', async () => {
    localStorage.setItem('token', 'tok');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: [product('a1'), null], count: 2 })));
    const svc = await importService();
    const res = await svc.getWishlist();
    expect(res.count).toBe(1);
  });

  it('merges the guest wishlist into the account on first authenticated read, then clears it', async () => {
    localStorage.setItem('token', 'tok');
    localStorage.setItem('guestWishlist', JSON.stringify([product('g1'), product('g2')]));
    const calls: Array<[string, any]> = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation((url: string, opts: any) => {
      calls.push([url, opts]);
      return Promise.resolve(okJson({ success: true, data: [product('g1'), product('g2')], count: 2 }));
    }));
    const svc = await importService();
    await svc.getWishlist();

    const posts = calls.filter(([, opts]) => opts?.method === 'POST');
    expect(posts.map(([url]) => url)).toEqual(['/api/wishlist/g1', '/api/wishlist/g2']);
    expect(JSON.parse(localStorage.getItem('guestWishlist') || '[]')).toEqual([]);
  });

  it('does not clear the guest wishlist when the merge cannot reach the server', async () => {
    localStorage.setItem('token', 'tok');
    localStorage.setItem('guestWishlist', JSON.stringify([product('g1')]));
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));
    const svc = await importService();
    await svc.getWishlist();
    expect(JSON.parse(localStorage.getItem('guestWishlist') || '[]').length).toBe(1);
  });

  it('falls back to guest storage when unauthenticated', async () => {
    localStorage.setItem('guestWishlist', JSON.stringify([product('x1')]));
    vi.stubGlobal('fetch', vi.fn());
    const svc = await importService();
    const res = await svc.getWishlist();
    expect(res.count).toBe(1);
    expect(fetch).not.toHaveBeenCalledWith('/api/wishlist', expect.anything());
  });

  it('never stores a ghost placeholder product when the guest add fetch fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('api down')));
    const svc = await importService();
    const res = await svc.addToWishlist('zz');
    expect(res.success).toBe(false);
    expect(JSON.parse(localStorage.getItem('guestWishlist') || '[]')).toEqual([]);
  });

  it('guest add stores the real fetched product', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: product('p9') })));
    const svc = await importService();
    await svc.addToWishlist('p9');
    const stored = JSON.parse(localStorage.getItem('guestWishlist') || '[]');
    expect(stored[0].name).toBe('Pp9');
  });

  it('server removal routes through DELETE with auth and updates ids cache', async () => {
    localStorage.setItem('token', 'tok');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(okJson({ success: true, data: [], count: 0 })));
    const svc = await importService();
    await svc.removeFromWishlist('q1');
    expect(fetch).toHaveBeenCalledWith('/api/wishlist/q1', expect.objectContaining({ method: 'DELETE' }));
    expect(svc.isInWishlistSync('q1')).toBe(false);
  });
});

describe('guest-merge honesty (2026-12-24 partial-failure data-loss regression pins)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  const seedGuest = (ids: string[]) => {
    localStorage.setItem('guestWishlist', JSON.stringify(ids.map(product)));
    localStorage.setItem('token', 'tok');
  };
  const guestIds = () => {
    const raw = localStorage.getItem('guestWishlist');
    return raw ? JSON.parse(raw).map((p: any) => p._id) : [];
  };

  it('full success drains the guest list entirely', async () => {
    seedGuest(['a1', 'b2']);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/wishlist') return Promise.resolve(okJson({ success: true, data: [], count: 0 }));
      return Promise.resolve(okJson({ success: true }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const svc = await importService();
    await svc.getWishlist();
    expect(guestIds()).toEqual([]);
  });

  it('PIN: transient 500 keeps the failed item queued while successful ones leave', async () => {
    seedGuest(['a1', 'b2', 'c3']);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/wishlist') return Promise.resolve(okJson({ success: true, data: [], count: 0 }));
      if (url.endsWith('/b2')) return Promise.resolve({ ok: false, status: 500, json: async () => ({}) } as Response);
      return Promise.resolve(okJson({ success: true }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const svc = await importService();
    await svc.getWishlist();
    // a1 + c3 merged away; b2 survived the transient failure for retry —
    // before the fix the entire guest list was wiped and b2 was lost forever.
    expect(guestIds()).toEqual(['b2']);
  });

  it('PIN: network failure mid-merge keeps unmerged items and allows same-session retry', async () => {
    seedGuest(['a1', 'b2']);
    let failNetwork = true;
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/wishlist') return Promise.resolve(okJson({ success: true, data: [], count: 0 }));
      if (url.endsWith('/b2') && failNetwork) return Promise.reject(new TypeError('network down'));
      return Promise.resolve(okJson({ success: true }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const svc = await importService();
    await svc.getWishlist();
    expect(guestIds()).toEqual(['b2']);
    // same-session retry must be possible (the old _mergeAttempted latch blocked it)
    failNetwork = false;
    await svc.getWishlist();
    expect(guestIds()).toEqual([]);
  });

  it('404 drops unresolvable items instead of retrying forever', async () => {
    seedGuest(['gone']);
    const fetchMock = vi.fn().mockImplementation((url: string) => {
      if (url === '/api/wishlist') return Promise.resolve(okJson({ success: true, data: [], count: 0 }));
      return Promise.resolve({ ok: false, status: 404, json: async () => ({}) } as Response);
    });
    vi.stubGlobal('fetch', fetchMock);
    const svc = await importService();
    await svc.getWishlist();
    expect(guestIds()).toEqual([]);
  });
});
