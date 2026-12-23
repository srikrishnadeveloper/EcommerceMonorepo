import { computeOrderEstimate } from '../utils/pricing';

const STORAGE_KEY = 'guestCart';

// Read cart items from localStorage
const readCart = () => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
};

// Write cart items to localStorage
const writeCart = (items) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
};

// Build the cart response object matching the old API shape
const buildCartResponse = (items) => {
  const subtotal = items.reduce((sum, it) => sum + it.price * it.quantity, 0);
  const totalItems = items.reduce((sum, it) => sum + it.quantity, 0);
  // Single source of truth for shipping math lives in utils/pricing.ts —
  // duplicated constants here once already drifted apart from the server.
  // The empty-cart guard stays local: an empty cart carries no shipping fee.
  const shipping = totalItems > 0 ? computeOrderEstimate(subtotal).estimatedShipping : 0;
  const total = subtotal + shipping;
  return {
    success: true,
    data: {
      items: items.map((it, idx) => ({
        _id: it.productId + '_' + idx,
        product: {
          _id: it.productId,
          name: it.name,
          price: it.price,
          images: it.images || [],
        },
        quantity: it.quantity,
        itemTotal: it.price * it.quantity,
        selectedColor: it.selectedColor || '',
        selectedSize: it.selectedSize || '',
      })),
      totalItems,
      subtotal,
      shipping,
      total,
    },
  };
};

class CartService {
  constructor() {
    this._ids = new Set();
    this._ready = false;
    try {
      window.addEventListener('cart:changed', () => {
        this.refreshIds();
      });
    } catch {
      // Intentionally ignore: best-effort operation.
    }
  }

  refreshIds() {
    const items = readCart();
    this._ids = new Set(items.map((it) => String(it.productId)));
    this._ready = true;
    return this._ids;
  }

  async getCartIds() {
    if (!this._ready) {
      this.refreshIds();
    }
    return this._ids;
  }

  isInCartSync(productId) {
    return this._ids.has(String(productId));
  }

  // Variant-aware membership: true only when a line exists for this exact
  // product+size+color composition — keying on bare product id makes every
  // variant render "In Cart" when only one is, blocking multi-variant carts.
  async hasCartLine(productId, size, color) {
    const pid = String(productId);
    const norm = (v) => (v || '').toString().trim().toLowerCase();
    const wantSize = norm(size);
    const wantColor = norm(color);
    return readCart().some((it) => {
      if (String(it.productId || it.product?._id || it.product?.id) !== pid) return false;
      return norm(it.selectedSize) === wantSize && norm(it.selectedColor) === wantColor;
    });
  }

  async getCart() {
    const base = buildCartResponse(readCart());
    // Revalidate every line against the live catalog. The cart snapshot is
    // written at add-time and never refreshed: without this, a product the
    // owner later deleted or zeroed renders as fully purchasable with
    // confident totals until order submission refuses it (verified
    // 2026-12-23) — a false-promise purchase surface. Server truth decides:
    // deleted/disabled/zero-stock lines are marked unavailable, priced out of
    // the totals, and live prices replace stale snapshots. Network failure
    // never marks anything unavailable — offline must not accuse the catalog.
    const lines = base.data.items;
    if (!lines.length) return base;
    const checks = await Promise.all(lines.map(async (line) => {
      try {
        const res = await fetch(`/api/products/${line.product._id}`);
        if (res.status === 404) return { id: line._id, state: 'gone' };
        if (!res.ok) return { id: line._id, state: 'unknown' };
        const json = await res.json();
        return { id: line._id, state: 'live', product: json.data || json };
      } catch {
        return { id: line._id, state: 'unknown' };
      }
    }));
    let dirty = false;
    const byId = new Map(checks.map((c) => [c.id, c]));
    const enriched = lines.map((line) => {
      const check = byId.get(line._id);
      if (!check || check.state === 'unknown') return line;
      if (check.state === 'gone') {
        dirty = true;
        return { ...line, unavailable: 'This product is no longer available' };
      }
      const live = check.product || {};
      const unavailableReasons = [];
      // Availability semantics must mirror the purchase gate exactly:
      //  - untracked inventory is always sellable regardless of stock numbers
      //  - variant-carrying products derive availability from the SELECTED variant,
      //    never from top-level stock (which is meaningless for them — a variants-only
      //      product with healthy per-variant stock was falsely flagged out of stock)
      //  - simple tracked products use top-level stock
      const untracked = live.trackInventory === false;
      const hasVariants = Array.isArray(live.variants) && live.variants.length > 0;
      let matchedVariant = null;
      if (!untracked) {
        if (hasVariants) {
          matchedVariant = live.variants.find((v) =>
            v.isActive !== false &&
            (!line.selectedSize || (v.size || '').trim().toLowerCase() === line.selectedSize.trim().toLowerCase()) &&
            (!line.selectedColor || ((v.color && v.color.name) || v.color || '').toString().trim().toLowerCase() === line.selectedColor.trim().toLowerCase())
          );
          if (matchedVariant) {
            const vAvail = Number(matchedVariant.stockQuantity || 0) - Number(matchedVariant.reservedQuantity || 0);
            if (matchedVariant.inStock === false || vAvail <= 0) {
              unavailableReasons.push('this option is out of stock');
            }
          } else if (line.selectedSize || line.selectedColor) {
            unavailableReasons.push('the selected option is no longer available');
          } else {
            const anySellable = live.variants.some((v) =>
              v.isActive !== false && v.inStock !== false &&
              (Number(v.stockQuantity || 0) - Number(v.reservedQuantity || 0)) > 0
            );
            if (!anySellable) unavailableReasons.push('out of stock');
          }
        } else if (live.inStock === false || Number(live.stockQuantity) <= 0) {
          unavailableReasons.push('out of stock');
        }
      }
      const next = { ...line };
      // Live price must be the price of the SELECTED variant when one matches —
      // resetting to the base price misstates what the server will charge.
      const authoritativePrice = matchedVariant && Number.isFinite(Number(matchedVariant.price)) && Number(matchedVariant.price) > 0
        ? Number(matchedVariant.price)
        : live.price;
      if (typeof authoritativePrice === 'number' && authoritativePrice !== line.product.price) {
        next.product = { ...line.product, price: authoritativePrice };
        next.itemTotal = authoritativePrice * line.quantity;
        dirty = true;
      }
      if (!unavailableReasons.length && !untracked) {
        let available = null;
        if (hasVariants && matchedVariant) {
          available = Number(matchedVariant.stockQuantity || 0) - Number(matchedVariant.reservedQuantity || 0);
        } else if (!hasVariants && typeof live.stockQuantity === 'number') {
          available = Number(live.stockQuantity) - Number(live.reservedQuantity || 0);
        }
        if (available !== null && available > 0 && line.quantity > available) {
          // More units than exist would make the server refuse the entire order at
          // composition — clamp to live availability; the corrected quantity is
          // visible in the quantity input, so nothing about this is silent.
          next.quantity = available;
          next.itemTotal = (next.product || line.product).price * available;
          next.quantityClamped = `Only ${available} in stock — quantity adjusted`;
          dirty = true;
        }
      }
      if (unavailableReasons.length) {
        next.unavailable = `Currently ${unavailableReasons.join(' — ')}`;
        dirty = true;
      }
      return next;
    });
    if (!dirty) return base;
    const purchasable = enriched.filter((l) => !l.unavailable);
    const subtotal = purchasable.reduce((s, l) => s + l.product.price * l.quantity, 0);
    const totalItems = purchasable.reduce((s, l) => s + l.quantity, 0);
    const shipping = totalItems > 0 ? computeOrderEstimate(subtotal).estimatedShipping : 0;
    return {
      ...base,
      data: {
        ...base.data,
        items: enriched,
        totalItems,
        subtotal,
        shipping,
        total: subtotal + shipping,
      },
    };
  }

  async addToCart(productId, quantity = 1, selectedColor = '', selectedSize = '', productData = null) {
    const items = readCart();
    const pid = String(productId);

    // Check if item already in cart (same product + color + size)
    const existing = items.find(
      (it) => String(it.productId) === pid && it.selectedColor === selectedColor && it.selectedSize === selectedSize
    );

    // --- Cart merchandise limit: ₹2,000 (subtotal, not including shipping) ---
    // NOTE: this is client-side-only UX enforcement — the server has no such
    // cap, so a crafted API request bypasses it entirely. If the cap is a real
    // business rule it must be re-implemented server-side to mean anything.
    // Calculate what the price would be for this item
    let itemPrice = productData?.price || 0;
    if (!itemPrice && existing) {
      itemPrice = existing.price || 0;
    }
    if (!itemPrice) {
      itemPrice = (await productOnce())?.price || 0;
    }

    // One product fetch shared by the variant gate, the price probe and the
    // name hydration below — they previously each hit the API independently
    // (up to three identical requests per add).
    let sharedProduct = productData || null;
    const productOnce = async () => {
      if (sharedProduct) return sharedProduct;
      try {
        const res = await fetch(`/api/products/${productId}`);
        const json = await res.json();
        sharedProduct = json.data || json;
      } catch { /* probes below tolerate the miss individually */ }
      return sharedProduct;
    };

    // Variant products are purchasable only as a chosen variant — never as
    // the bare product. Quick-add paths (listing cards, search, related
    // products) pass no size; without this gate the line enters the cart
    // sizeless, price-arbitrages the base price, and corrupts fulfillment.
    // The cart is browser-local, so this chokepoint is the only place all
    // four call sites can be honest at once. The server order gate is the
    // belt-and-suspenders backstop for crafted API orders.
    if (!selectedSize) {
      try {
        const probeData = await productOnce();
        const activeVariants = probeData?.hasVariants && Array.isArray(probeData?.variants)
          ? probeData.variants.filter((v) => v && v.isActive !== false)
          : [];
        if (activeVariants.length > 0) {
          window.dispatchEvent(new CustomEvent('cart:limit-exceeded', {
            detail: { message: `Please choose a size for ${probeData.name || 'this product'} on its product page first — it's sold in multiple options.` }
          }));
          return null;
        }
      } catch {
        // Product probe failed — allow the add; the server order gate refuses
        // invalid lines at checkout regardless.
      }
    }

    // Cross-tab race closure: re-read the cart AFTER every await, immediately
    // before the synchronous decide-mutate-write block. Within one tab the
    // block below has no awaits, so no other tab's write can be obliterated
    // by a stale snapshot — two shoppers' tabs adding different items no
    // longer silently lose one of them (the classic multi-tab browse pattern).
    const freshItems = readCart();
    items.length = 0;
    items.push(...freshItems);
    const freshExisting = items.find(
      (it) => String(it.productId) === pid && it.selectedColor === selectedColor && it.selectedSize === selectedSize
    );

    const currentTotal = buildCartResponse(items).data.subtotal;
    const addedCost = itemPrice * quantity;
    // Allow updating existing item quantity only if it was already in cart
    if (!freshExisting && currentTotal + addedCost > 2000) {
      const remaining = Math.max(0, 2000 - currentTotal);
      try {
        window.dispatchEvent(new CustomEvent('cart:limit-exceeded', {
          detail: { message: `Cart limit is \u20b92,000. You can add items worth up to \u20b9${remaining.toFixed(0)} more.` }
        }));
      } catch {
      // Intentionally ignore: best-effort operation.
    }
      return null;
    }

    if (freshExisting) {
      if (Number.isFinite(Number(productData?.price)) && Number(productData.price) > 0) {
        freshExisting.price = Number(productData.price);
      }
      freshExisting.quantity += quantity;
    } else {
      // We need product info - if productData provided use it, otherwise fetch from API
      let name = productData?.name || '';
      let price = itemPrice;
      let images = productData?.images || [];

      if (!name) {
        const p = await productOnce();
        if (p) {
          name = p.name || 'Product';
          price = p.price || 0;
          images = p.images || [];
        } else {
          name = 'Product';
        }
      }

      items.push({ productId: pid, name, price, images, quantity, selectedColor, selectedSize });
    }

    writeCart(items);
    this._ids.add(pid);
    try { window.dispatchEvent(new Event('cart:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
    return buildCartResponse(items);
  }

  async updateCartItem(itemId, quantity, selectedColor = '', selectedSize = '') {
    const items = readCart();
    // itemId format: productId_index
    const [pid] = itemId.split('_');
    const idx = items.findIndex((it) => String(it.productId) === pid);

    // Check ₹2,000 limit before updating quantity
    if (idx !== -1) {
      const itemPrice = items[idx].price || 0;
      const otherItemsTotal = items.reduce((sum, it, i) => i !== idx ? sum + it.price * it.quantity : sum, 0);
      const newMerchandiseSubtotal = otherItemsTotal + itemPrice * quantity;
      if (newMerchandiseSubtotal > 2000) {
        const maxQty = Math.floor((2000 - otherItemsTotal) / itemPrice);
        const remaining = Math.max(0, 2000 - otherItemsTotal - itemPrice * items[idx].quantity);
        try {
          window.dispatchEvent(new CustomEvent('cart:limit-exceeded', {
            detail: { message: `Cart limit is \u20b92,000. You can add items worth up to \u20b9${remaining.toFixed(0)} more.` }
          }));
        } catch {
      // Intentionally ignore: best-effort operation.
    }
        // Cap quantity at the maximum allowed instead of blocking entirely
        const cappedQty = Math.max(1, maxQty);
        items[idx].quantity = cappedQty;
        if (selectedColor) items[idx].selectedColor = selectedColor;
        if (selectedSize) items[idx].selectedSize = selectedSize;
        writeCart(items);
        try { window.dispatchEvent(new Event('cart:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
        return buildCartResponse(items);
      }
      items[idx].quantity = quantity;
      if (selectedColor) items[idx].selectedColor = selectedColor;
      if (selectedSize) items[idx].selectedSize = selectedSize;
    }
    writeCart(items);
    try { window.dispatchEvent(new Event('cart:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
    return buildCartResponse(items);
  }

  async removeFromCart(itemId) {
    const items = readCart();
    const [pid] = itemId.split('_');
    const newItems = items.filter((it) => String(it.productId) !== pid);
    writeCart(newItems);
    this._ids.delete(pid);
    try { window.dispatchEvent(new Event('cart:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
    return buildCartResponse(newItems);
  }

  async clearCart() {
    writeCart([]);
    this._ids.clear();
    try { window.dispatchEvent(new Event('cart:changed')); } catch {
      // Intentionally ignore: best-effort operation.
    }
    return buildCartResponse([]);
  }

  async getCartCount() {
    const items = readCart();
    return items.reduce((sum, it) => sum + it.quantity, 0);
  }

  // Get raw items for checkout submission
  getRawItems() {
    return readCart();
  }
}

export default new CartService();

// Cross-tab sync: when another tab writes the cart, the browser fires a
// storage event in THIS tab — re-emit cart:changed so badges and cart pages
// refresh live instead of going stale until navigation.
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key === 'guestCart') {
      try { window.dispatchEvent(new Event('cart:changed')); } catch { /* best-effort */ }
    }
  });
}
