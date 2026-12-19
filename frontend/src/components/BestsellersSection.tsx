import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Product } from '../types';
import { getBestsellerProducts } from '../services/dataService';
import { getImageUrl } from '../utils/imageUrl';
import { productUrl } from '../utils/productUrl';

// Bestsellers grid — the homepage's only always-on product showcase. Hot
// deals depend on admin flagging; bestsellers derive from actual order data,
// so this section reflects what the shop really sells. Renders nothing when
// the shop is too new to have sales data rather than showing a hollow shell.
const BestsellersSection: React.FC = () => {
  const navigate = useNavigate();
  const [products, setProducts] = useState<Product[]>([]);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await getBestsellerProducts(8);
        if (!cancelled) setProducts(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setProducts([]);
      } finally {
        if (!cancelled) setLoaded(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (!loaded || products.length === 0) return null;

  return (
    <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 sm:py-14">
      <div className="flex items-end justify-between mb-6">
        <div>
          <p className="text-xs font-semibold tracking-widest text-amber-700 uppercase mb-1">Customer favourites</p>
          <h2 className="text-2xl sm:text-3xl font-bold text-gray-900">Bestsellers</h2>
        </div>
        <button
          onClick={() => navigate('/products')}
          className="text-sm font-medium text-gray-700 hover:text-black border-b border-gray-400 hover:border-black transition-colors pb-0.5"
        >
          Shop all
        </button>
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-5">
        {products.slice(0, 8).map((product) => {
          const id = String((product as any)._id || (product as any).id || '');
          const image = Array.isArray((product as any).images) && (product as any).images.length
            ? getImageUrl((product as any).images[0])
            : null;
          return (
            <button
              key={id}
              onClick={() => navigate(productUrl(product))}
              className="group text-left bg-white rounded-xl border border-gray-100 overflow-hidden shadow-sm hover:shadow-md transition-shadow"
            >
              <div className="aspect-square bg-gray-50 overflow-hidden">
                {image ? (
                  <img
                    src={image}
                    alt={product.name}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-gray-300 text-sm">No image</div>
                )}
              </div>
              <div className="p-3 sm:p-4">
                <h3 className="text-sm font-medium text-gray-900 line-clamp-2 leading-snug min-h-[2.5rem]">{product.name}</h3>
                <div className="mt-1.5 flex items-baseline gap-2">
                  <span className="text-base font-semibold text-gray-900">₹{Number(product.price).toFixed(2)}</span>
                  {(product as any).originalPrice > product.price && (
                    <span className="text-xs text-gray-500 line-through">₹{Number((product as any).originalPrice).toFixed(2)}</span>
                  )}
                </div>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};

export default BestsellersSection;
