const STORAGE_KEY = 'guestWishlist';

// The wishlist backend (routes/wishlistRoutes.js) is the authoritative store
// for signed-in users: it syncs across devices and survives cache clears.
// Guests keep the localStorage wishlist, which merges into their account the
// first time an authenticated wishlist read happens after login.

const readGuestWishlist = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

const writeGuestWishlist = (items) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
};

// Guest wishlist snapshots go stale: a price change after wishlisting never
// reflected, so the customer saw a price that no longer existed (verified in
// the wishlist sweep — authenticated users were unaffected because the server
// populates fresh documents). Revalidate each guest snapshot against the live
// catalog on read: price/availability/imagery refresh, dead products are
// flagged unavailable rather than dropped silently (the wishlist is the
// user's data — deletion loses their record, a badge preserves it honestly).
const revalidateGuestWishlist = async (items) => {
  if (!Array.isArray(items) || items.length === 0) return items;
  const refreshed = await Promise.all(items.map(async (item) => {
    const pid = String(item._id || item.id || '');
    if (!pid) return item;
    try {
      const res = await fetch(`/api/products/${pid}`);
      if (!res.ok) {
        return { ...item, inStock: false, unavailable: true };
      }
      const json = await res.json();
      const live = json.data || json;
      if (!live || !(live._id || live.id)) {
        return { ...item, inStock: false, unavailable: true };
      }
      return {
        ...item,
        price: live.price,
        compareAtPrice: live.compareAtPrice,
        inStock: live.inStock,
        images: live.images || item.images,
        image: live.image || item.image,
        name: live.name || item.name,
        sizes: live.sizes || item.sizes,
        variants: live.variants || item.variants,
      };
    } catch {
      // Network failure: keep the snapshot rather than blank the wishlist —
      // a stale price is a risk but an empty page is worse. The cart still
      // revalidates authoritatively before any purchase.
      return item;
    }
  }));
  const changed = JSON.stringify(refreshed) !== JSON.stringify(items);
  if (changed) writeGuestWishlist(refreshed);
  return refreshed;
};

const getToken = () => {
  try {
    return localStorage.getItem('token');
  } catch {
    return null;
  }
};

const authHeaders = () => ({
  'Content-Type': 'application/json',
  Authorization: `Bearer ${getToken()}`,
});

// Server populate returns null entries for products deleted after they were
// wishlisted — drop them so the UI never renders ghost rows.
const dropNullProducts = (items) => (items || []).filter((p) => p && (p._id || p.id));

class WishlistService {
  constructor() {
    this._ids = new Set();
    this._ready = false;
    this._mergeAttempted = false;
    try {
      window.addEventListener('wishlist:changed', () => {
        this.refreshIds();
      });
    } catch {
      // Intentionally ignore: best-effort operation.
    }
  }

  get isAuthenticated() {
    return !!getToken();
  }

  _notify() {
    try { window.dispatchEvent(new Event('wishlist:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
  }

  refreshIds() {
    // Cheap path used by badges/icons. For authenticated users the server is
    // authoritative and ids arrive via setIdsFromProducts — overwriting them
    // from the guest list here would unfill every heart right after add.
    if (this.isAuthenticated) {
      this._ready = true;
      return this._ids;
    }
    const items = readGuestWishlist();
    this._ids = new Set(items.map((p) => String(p._id || p.id)));
    this._ready = true;
    return this._ids;
  }

  setIdsFromProducts(products) {
    this._ids = new Set(dropNullProducts(products).map((p) => String(p._id || p.id)));
    this._ready = true;
  }

  async getWishlistIds() {
    if (!this._ready) {
      await this.getWishlist().catch(() => this.refreshIds());
    }
    return this._ids;
  }

  isInWishlistSync(productId) {
    return this._ids.has(String(productId));
  }

  // Merge the guest wishlist into the account once per session after login —
  // items picked before signing in must not vanish at authentication.
  async _mergeGuestIntoAccount() {
    if (this._mergeAttempted) return;
    this._mergeAttempted = true;
    const guestItems = readGuestWishlist();
    if (!guestItems.length) return;
    // 2026-12-24 audit: the previous merge wiped the ENTIRE guest list when
    // any single item merged — items whose POST hit a transient 500 (or a
    // network error after earlier successes) were silently lost forever.
    // Guest wishlist items are user data: only an item that provably landed
    // in the account (or that references a deleted product, unresolvable)
    // may leave guest storage. Transient failures stay queued for retry.
    const byId = new Map(guestItems.map((p) => [String(p._id || p.id), p]));
    const ids = [...byId.keys()].filter(Boolean);
    const unmerged = new Set(ids);
    let aborted = false;
    for (const id of ids) {
      try {
        const res = await fetch(`/api/wishlist/${id}`, { method: 'POST', headers: authHeaders() });
        if (res.ok || res.status === 404 || res.status === 400) {
          // ok: landed in the account. 404/400: product gone or id invalid —
          // the item can never merge, keeping it would retry forever.
          unmerged.delete(id);
        } else if (res.status === 401) {
          aborted = true; // token invalid — stop hammering, keep everything else queued
          break;
        }
        // other statuses (5xx etc.): leave in unmerged for retry
      } catch {
        aborted = true; // network down — keep remaining items queued for retry
        break;
      }
    }
    const remaining = guestItems.filter((p) => unmerged.has(String(p._id || p.id)));
    if (remaining.length !== guestItems.length) writeGuestWishlist(remaining);
    if (aborted || unmerged.size > 0) {
      // Allow a later read in this session to retry the leftovers — the flag
      // only guards against re-entering a merge that fully drained.
      this._mergeAttempted = false;
    }
  }

  async _serverRequest(path, options = {}) {
    const res = await fetch(path, { ...options, headers: authHeaders() });
    if (res.status === 401) {
      const err = new Error('unauthorized');
      err.status = 401;
      throw err;
    }
    const json = await res.json();
    if (!res.ok) throw new Error(json.message || 'Wishlist request failed');
    return json;
  }

  async getWishlist() {
    if (this.isAuthenticated) {
      try {
        await this._mergeGuestIntoAccount();
        const json = await this._serverRequest('/api/wishlist');
        const items = dropNullProducts(json.data);
        this.setIdsFromProducts(items);
        return { success: true, data: items, count: items.length };
      } catch (err) {
        if (err.status !== 401) {
          // Server unreachable: fall back to guest data rather than blank the page
        }
      }
    }
    const items = await revalidateGuestWishlist(readGuestWishlist());
    this.setIdsFromProducts(items);
    return { success: true, data: items, count: items.length };
  }

  async addToWishlist(productId) {
    const pid = String(productId);
    if (this.isAuthenticated) {
      try {
        const json = await this._serverRequest(`/api/wishlist/${pid}`, { method: 'POST' });
        const items = dropNullProducts(json.data);
        this.setIdsFromProducts(items);
        this._notify();
        return { success: true, data: items, count: items.length };
      } catch (err) {
        if (err.status !== 401) {
          // fall through to guest behavior
        }
      }
    }

    const items = readGuestWishlist();
    if (items.some((p) => String(p._id || p.id) === pid)) {
      return { success: true, data: items, count: items.length };
    }
    let fetchedProduct = null;
    try {
      const res = await fetch(`/api/products/${productId}`);
      const json = await res.json();
      const product = json.data || json;
      if (product && (product._id || product.id)) {
        fetchedProduct = product;
      }
    } catch {
      // Never store a placeholder ghost product — a failed fetch simply skips the add.
      return { success: false, data: items, count: items.length, message: 'Could not load product details' };
    }
    // Cross-tab race closure (same class as the cart): re-read after every
    // await so the mutation applies to fresh state — two tabs wishlisting
    // different products no longer obliterate one another.
    const freshItems = readGuestWishlist();
    if (freshItems.some((p) => String(p._id || p.id) === pid)) {
      return { success: true, data: freshItems, count: freshItems.length };
    }
    if (fetchedProduct) freshItems.push(fetchedProduct);
    writeGuestWishlist(freshItems);
    this._ids.add(pid);
    this._notify();
    return { success: true, data: freshItems, count: freshItems.length };
  }

  async removeFromWishlist(productId) {
    const pid = String(productId);
    if (this.isAuthenticated) {
      try {
        const json = await this._serverRequest(`/api/wishlist/${pid}`, { method: 'DELETE' });
        const items = dropNullProducts(json.data);
        this.setIdsFromProducts(items);
        this._notify();
        return { success: true, data: items, count: items.length };
      } catch (err) {
        if (err.status !== 401) {
          // fall through to guest behavior
        }
      }
    }
    const items = readGuestWishlist().filter((p) => String(p._id || p.id) !== pid);
    writeGuestWishlist(items);
    this._ids.delete(pid);
    this._notify();
    return { success: true, data: items, count: items.length };
  }

  async clearWishlist() {
    if (this.isAuthenticated) {
      try {
        await this._serverRequest('/api/wishlist', { method: 'DELETE' });
      } catch {
        // fall through — clearing locally is still correct for guests
      }
    }
    writeGuestWishlist([]);
    this._ids.clear();
    this._notify();
    return { success: true, data: [], count: 0 };
  }

  isInWishlist(productId, wishlist) {
    const pid = String(productId);
    return wishlist.some(item => String(item._id) === pid);
  }
}

const wishlistServiceSingleton = new WishlistService();

// Cross-tab sync: another tab writing the guest wishlist fires a storage
// event in this tab — refresh ids and notify subscribers so hearts/badges
// reflect it live instead of going stale until navigation.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'guestWishlist') {
      try {
        wishlistServiceSingleton.refreshIds();
        wishlistServiceSingleton._notify();
      } catch { /* best-effort */ }
    }
  });
}

export default wishlistServiceSingleton;
