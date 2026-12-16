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
    const ids = guestItems.map((p) => String(p._id || p.id)).filter(Boolean);
    let mergedAny = false;
    for (const id of ids) {
      try {
        const res = await fetch(`/api/wishlist/${id}`, { method: 'POST', headers: authHeaders() });
        if (res.ok) mergedAny = true;
        if (res.status === 401) return; // token invalid — keep guest list intact
      } catch {
        return; // network down — retry next session instead of losing items
      }
    }
    if (mergedAny) writeGuestWishlist([]);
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
    const items = readGuestWishlist();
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
    try {
      const res = await fetch(`/api/products/${productId}`);
      const json = await res.json();
      const product = json.data || json;
      if (product && (product._id || product.id)) {
        items.push(product);
      }
    } catch {
      // Never store a placeholder ghost product — a failed fetch simply skips the add.
      return { success: false, data: items, count: items.length, message: 'Could not load product details' };
    }
    writeGuestWishlist(items);
    this._ids.add(pid);
    this._notify();
    return { success: true, data: items, count: items.length };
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

export default new WishlistService();
