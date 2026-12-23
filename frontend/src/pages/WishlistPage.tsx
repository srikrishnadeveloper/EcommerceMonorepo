import React, { useState, useEffect, useCallback } from 'react';
import { handleImageError, getImageUrl } from '../utils/imageUrl';
import { Link } from 'react-router-dom';
import wishlistService from '../services/wishlistService';
import cartService from '../services/cartService';
import { Product, Color } from '../types';

// Utilities
const getPid = (p: Partial<Product> | null | undefined): string => String((p && ((p as any)._id || (p as any).id)) || '');
const resolveImageSrc = (raw?: string): string => getImageUrl(raw);

const getActivePrice = (product: Product, idx: number): number => {
  const vp = (product as any).variantPrices as number[] | undefined;
  if (Array.isArray(vp) && vp[idx] != null) return vp[idx];
  return product?.price ?? 0;
};

const getActiveOriginalPrice = (product: Product, idx: number): number | undefined => {
  const vop = (product as any).variantOriginalPrices as number[] | undefined;
  if (Array.isArray(vop) && vop[idx] != null) return vop[idx];
  return product?.originalPrice;
};

interface WishlistCardProps {
  product: Product;
  selectedIndex: number;
  onSelectColor: (productId: string, colorIndex: number) => void;
  onAddToCart: (productId: string) => void;
  onRemove: (productId: string) => void;
  inCart: boolean;
  selectedSize: string;
  onSelectSize: (productId: string, size: string) => void;
}

const WishlistCard: React.FC<WishlistCardProps> = ({
  product,
  selectedIndex,
  onSelectColor,
  onAddToCart,
  onRemove,
  inCart,
  selectedSize,
  onSelectSize,
}) => {
  const pid = getPid(product);
  const colors: Color[] = product?.colors || [];
  const safeIndex = Math.max(0, Math.min(selectedIndex ?? 0, Math.max(0, colors.length - 1)));
  const activeImage = (product?.images && product.images[safeIndex]) || product?.images?.[0];
  // Variant products price per size — once a size is chosen the card must
  // quote THAT option's price, not the base anchor.
  const activeVariants = ((product as any).hasVariants && Array.isArray((product as any).variants))
    ? (product as any).variants.filter((v: any) => v && v.isActive !== false)
    : [];
  const chosenVariant = selectedSize ? activeVariants.find((v: any) => v.size === selectedSize) : undefined;
  const activePrice = chosenVariant?.price ?? getActivePrice(product, safeIndex);
  const activeOriginal = chosenVariant ? undefined : getActiveOriginalPrice(product, safeIndex);

  return (
    <div className="group rounded-lg lg:rounded-xl border border-gray-200 bg-white overflow-hidden hover:shadow-md transition-shadow">
      {/* Image */}
      <Link to={`/product/${(product as any).slug || pid}`} className="block bg-gray-50">
        <div className="w-full aspect-[4/5] overflow-hidden relative">
          <img onError={handleImageError}
            src={resolveImageSrc(activeImage)}
            alt={product.name}
            className="w-full h-full object-cover"
            loading="lazy"
          />
          {product.inStock === false && (
            <div className="absolute inset-0 bg-white/60 flex items-center justify-center">
              <span className="bg-gray-900 text-white text-xs font-medium px-2.5 py-1 rounded-full">{(product as any).unavailable ? "No longer available" : "Out of stock"}</span>
            </div>
          )}
        </div>
      </Link>

      {/* Content */}
      <div className="p-3 lg:p-4">
        <Link to={`/product/${(product as any).slug || pid}`} className="block">
          <h3 className="text-sm sm:text-base lg:text-lg text-gray-900 hover:underline line-clamp-2">{product.name}</h3>
        </Link>
        <div className="mt-1.5 lg:mt-2 flex items-center gap-2 text-sm lg:text-base">
          <span className="text-gray-900 font-semibold">₹{activePrice}</span>
          {activeOriginal && activeOriginal > activePrice && (
            <span className="text-gray-500 line-through text-xs lg:text-sm">₹{activeOriginal}</span>
          )}
        </div>

        {/* Swatches */}
        {colors?.length > 0 && (
          <div className="mt-2 lg:mt-3 flex items-center gap-1.5 lg:gap-2">
            {colors.map((c, idx) => (
              <button
                key={`${pid}-${c.name}-${idx}`}
                type="button"
                aria-label={`Select ${c.name} color`}
                aria-pressed={safeIndex === idx}
                onClick={() => onSelectColor(pid, idx)}
                className={`w-4 h-4 lg:w-5 lg:h-5 rounded-full border-2 transition-transform duration-150 hover:scale-110 ${
                  safeIndex === idx ? 'border-black shadow-sm' : 'border-gray-300 hover:border-gray-400'
                }`}
                style={{ backgroundColor: c.value }}
              />
            ))}
          </div>
        )}

        {/* Size picker — variant products cannot be cart-added without one;
            an unchosen Add to Cart hits the server's honest refusal either way */}
        {activeVariants.length > 0 && (
          <div className="mt-2 lg:mt-3">
            <label htmlFor={`size-${pid}`} className="sr-only">Choose a size for {product.name}</label>
            <select
              id={`size-${pid}`}
              value={selectedSize || ''}
              onChange={(e) => onSelectSize(pid, e.target.value)}
              className="w-full text-xs lg:text-sm border border-gray-300 rounded-md px-2 py-1.5 bg-white text-gray-900"
            >
              <option value="">Choose size…</option>
              {activeVariants.map((v: any) => (
                <option key={`${pid}-${v.size}`} value={v.size} disabled={v.inStock === false || (v.stockQuantity ?? 0) - (v.reservedQuantity ?? 0) <= 0}>
                  {v.size}{v.inStock === false || (v.stockQuantity ?? 0) - (v.reservedQuantity ?? 0) <= 0 ? ' — out of stock' : ''}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Actions */}
        <div className="mt-3 lg:mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => onAddToCart(pid)}
            disabled={inCart || product.inStock === false}
            className={`flex-1 py-1.5 lg:py-2 px-3 lg:px-4 rounded-md text-xs lg:text-sm font-medium transition-colors ${
              inCart || product.inStock === false ? 'bg-gray-200 text-gray-600 cursor-not-allowed' : 'bg-black text-white hover:bg-gray-800'
            }`}
          >
            {inCart ? 'In Cart' : product.inStock === false ? ((product as any).unavailable ? 'No longer available' : 'Out of stock') : 'Add to Cart'}
          </button>
          <button
            type="button"
            onClick={() => onRemove(pid)}
            className="px-2 lg:px-3 py-1.5 lg:py-2 rounded-md text-xs lg:text-sm text-red-600 hover:text-red-700 hover:bg-red-50"
            aria-label="Remove from wishlist"
            title="Remove"
          >
            Remove
          </button>
        </div>
      </div>
    </div>
  );
};

const WishlistPage: React.FC = () => {
  const [wishlist, setWishlist] = useState<Product[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string>('');
  const [cartIds, setCartIds] = useState<Set<string>>(new Set());
  const [selectedById, setSelectedById] = useState<Record<string, number>>({});
  const [selectedSizeById, setSelectedSizeById] = useState<Record<string, string>>({});

  useEffect(() => {
    fetchWishlist();
  }, []);

  useEffect(() => {
    let mounted = true;
    const refresh = async () => {
      try {
        const ids = await cartService.getCartIds();
        if (!mounted) return;
        setCartIds(new Set(Array.from(ids as Set<string>)));
      } catch {
        // ignore
      }
    };
    refresh();
    const onCart = () => refresh();
    window.addEventListener('cart:changed', onCart);
    return () => {
      mounted = false;
      window.removeEventListener('cart:changed', onCart);
    };
  }, []);

  const initSelectedMap = useCallback((items: Product[]) => {
    const map: Record<string, number> = {};
    for (const p of items) {
      const idx = (p.colors || []).findIndex((c) => c && (c as any).selected);
      map[getPid(p)] = idx >= 0 ? idx : 0;
    }
    return map;
  }, []);

  const fetchWishlist = async () => {
    try {
      setLoading(true);
      const response = await wishlistService.getWishlist();
      if ((response as any).success) {
        const items = ((response as any).data || []) as Product[];
        setWishlist(items);
        setSelectedById(() => ({ ...initSelectedMap(items) }));
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to load wishlist');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectColor = (productId: string, colorIndex: number) => {
    setSelectedById((prev) => ({ ...prev, [String(productId)]: colorIndex }));
  };

  const handleRemoveFromWishlist = async (productId: string) => {
    try {
      const response = await wishlistService.removeFromWishlist(productId);
      if ((response as any).success) {
        const items = ((response as any).data || []) as Product[];
        setWishlist(items);
        setSelectedById((prev) => {
          const next = { ...prev };
          delete next[String(productId)];
          return next;
        });
      }
    } catch (err: any) {
      setError(err?.message || 'Failed to remove item');
    }
  };

  const handleAddToCart = async (productId: string) => {
    try {
      if (cartIds.has(String(productId))) return;
      // The color picker above each card was decorative before this: the
      // selection never reached addToCart, so variant products went into the
      // cart colorless regardless of what the shopper picked.
      const product = wishlist.find((p) => getPid(p) === String(productId));
      const colorIndex = selectedById[String(productId)] ?? 0;
      const selectedColor = product?.colors?.[colorIndex]?.name || '';
      const selectedSize = selectedSizeById[String(productId)] || '';
      // Pre-validate here so the copy matches THIS surface (the picker is
      // right above the button); the cartService chokepoint's product-page
      // redirect copy would send the shopper away from a picker they already
      // have.
      const activeVariants = ((product as any)?.hasVariants && Array.isArray((product as any)?.variants))
        ? (product as any).variants.filter((v: any) => v && v.isActive !== false)
        : [];
      if (activeVariants.length > 0 && !selectedSize) {
        setError('Choose a size first — the picker is right above the Add to Cart button.');
        return;
      }
      await cartService.addToCart(productId, 1, selectedColor, selectedSize);
      setError('');
    } catch (err: any) {
      setError(err?.message || 'Failed to add to cart');
    }
  };

  const isInCart = (productId: string) => cartIds.has(String(productId));

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 lg:h-12 lg:w-12 border-b-2 border-black mx-auto"></div>
          <p className="mt-3 lg:mt-4 text-sm lg:text-base text-gray-600">Loading your wishlist...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white py-4 sm:py-6 lg:py-10" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 lg:px-8">
        <div className="mb-4 sm:mb-6 lg:mb-8">
          <h1 className="text-xl sm:text-2xl lg:text-3xl font-medium text-gray-900">My Favorites</h1>
          <p className="text-gray-500 text-sm lg:text-base mt-0.5 lg:mt-1">Items you've saved for later</p>
        </div>

        {error && (
          <div role="alert" className="mb-4 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded">
            {error}
          </div>
        )}

        {wishlist.length === 0 ? (
          <div className="text-center py-12 lg:py-20">
            <h2 className="text-base lg:text-lg font-medium text-gray-900 mb-2">Your wishlist is empty</h2>
            <p className="text-gray-500 text-sm lg:text-base mb-4 lg:mb-6">Start adding products to your favorites.</p>
            <Link
              to="/products"
              className="inline-flex items-center px-4 lg:px-5 py-2 lg:py-2.5 rounded-md text-sm lg:text-base text-white bg-black hover:bg-gray-800"
            >
              Browse Products
            </Link>
          </div>
        ) : (
          <>
          {localStorage.getItem('token') ? (
            <p className="text-xs lg:text-sm text-gray-500 mb-3 lg:mb-4 -mt-1">
              We'll email you once if something here drops in price — remove an item to stop alerts for it.
            </p>
          ) : (
            // Guests' wishlists live in this browser only — the price-drop
            // pipeline keys on server-side accounts, so the email promise is
            // architecturally undeliverable for them. Never make it.
            <p className="text-xs lg:text-sm text-gray-500 mb-3 lg:mb-4 -mt-1">
              Wishlist saved in this browser. <Link to="/login" className="underline hover:text-gray-700">Sign in</Link> to sync it across devices and get price-drop alerts.
            </p>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5 lg:gap-6 xl:gap-8">
            {wishlist.map((product) => (
              <WishlistCard
                key={getPid(product)}
                product={product}
                selectedIndex={selectedById[getPid(product)] ?? 0}
                selectedSize={selectedSizeById[getPid(product)] || ''}
                onSelectSize={(id, size) => setSelectedSizeById(prev => ({ ...prev, [String(id)]: size }))}
                onSelectColor={handleSelectColor}
                onAddToCart={handleAddToCart}
                onRemove={handleRemoveFromWishlist}
                inCart={isInCart(getPid(product))}
              />
            ))}
          </div>
          </>
        )}
      </div>
    </div>
  );
};

export default WishlistPage;
