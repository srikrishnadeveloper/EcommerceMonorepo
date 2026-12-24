import React, { useState, useEffect, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import orderService from '../services/orderService';

interface OrderItem {
  product?: { _id?: string; name?: string; images?: string[] } | string;
  name?: string;
  quantity: number;
  price: number;
  selectedSize?: string;
  selectedColor?: string;
}

interface Order {
  _id: string;
  orderNumber?: string;
  status: string;
  paymentStatus?: string;
  paymentInfo?: { method?: string; status?: string };
  totalAmount?: number;
  total?: number;
  items: OrderItem[];
  createdAt: string;
}

const statusStyle = (status: string): string => {
  switch (status) {
    case 'delivered': return 'bg-green-100 text-green-700';
    case 'shipped': return 'bg-blue-100 text-blue-700';
    case 'processing': return 'bg-[#e8b84b]/25 text-[#8a5a2b]';
    case 'cancelled': return 'bg-red-100 text-red-700';
    default: return 'bg-amber-100 text-amber-700';
  }
};

const formatPrice = (n: number) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

const OrderHistoryPage: React.FC = () => {
  const navigate = useNavigate();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState('');

  const isLoggedIn = !!localStorage.getItem('token');

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await orderService.getMyOrders();
      const list = (res as any)?.data || (res as any)?.orders || [];
      setOrders(Array.isArray(list) ? list : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load your orders');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isLoggedIn) {
      setLoading(false);
      return;
    }
    loadOrders();
  }, [isLoggedIn, loadOrders]);

  const cancelOrder = async (orderId: string) => {
    if (!window.confirm('Cancel this order? Stock and any coupon usage will be released.')) return;
    setBusyId(orderId);
    try {
      await orderService.cancelOrder(orderId);
      setNotice('Order cancelled.');
      await loadOrders();
    } catch (err: any) {
      setError(err?.message || 'Could not cancel the order');
    } finally {
      setBusyId(null);
    }
  };

  const reorder = async (orderId: string) => {
    setBusyId(orderId);
    try {
      const res: any = await orderService.reorderFromOrder(orderId);
      const newOrder = res?.data?.order || res?.data;
      const newId = newOrder?._id;
      if (newId) {
        // The confirmation page is navigation-state driven — a bare query-param
        // navigation lacks `order` in state and bounces straight to /products,
        // which reads as the reorder having silently failed.
        navigate(`/order-confirmation?orderId=${newId}`, {
          state: { order: newOrder, email: (JSON.parse(localStorage.getItem('user') || 'null') as { email?: string } | null)?.email }
        });
      } else {
        setNotice('Reorder created. Check your cart or orders list.');
        await loadOrders();
      }
    } catch (err: any) {
      setError(err?.message || 'Could not reorder — some items may be unavailable now');
    } finally {
      setBusyId(null);
    }
  };

  if (!isLoggedIn) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold text-gray-900 mb-3">Your Orders</h1>
        <p className="text-gray-500 mb-6">Sign in to see your order history and track deliveries.</p>
        <Link to="/login" className="inline-block px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800">
          Sign in
        </Link>
      </div>
    );
  }

  return (
    <div className="nn-order-history max-w-3xl mx-auto px-4 py-10">
      <h1 className="text-2xl font-semibold text-gray-900 mb-6">Your Orders</h1>

      {notice && <div className="mb-4 p-3 rounded-lg bg-green-50 text-green-700 text-sm">{notice}</div>}
      {error && <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 text-red-600 text-sm">{error}</div>}

      {loading ? (
        <div className="text-center py-16 text-gray-500">Loading your orders…</div>
      ) : orders.length === 0 ? (
        <div className="text-center py-16">
          <p className="text-gray-500 mb-6">You haven't placed any orders yet.</p>
          <Link to="/products" className="inline-block px-6 py-2.5 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800">
            Browse products
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {orders.map((order) => (
            <div key={order._id} className="border border-gray-200 rounded-xl p-4 sm:p-5 bg-white">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                <div>
                  <div className="text-sm font-medium text-gray-900">
                    Order {order.orderNumber || `#${order._id.slice(-8).toUpperCase()}`}
                  </div>
                  <div className="text-xs text-gray-500">
                    {new Date(order.createdAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
                    {' · '}{order.items.reduce((sum, i) => sum + (i.quantity || 0), 0)} item(s)
                    {/* the schema never had a top-level paymentMethod — read the
                        real nested field and label it honestly (manual_upi is
                        the customer's own UPI transfer, not a gateway rail) */}
                    {order.paymentInfo?.method ? ` · ${{ manual_upi: 'UPI', razorpay: 'Online', cod: 'COD' }[order.paymentInfo.method] || order.paymentInfo.method.toUpperCase()}` : ''}
                  </div>
                </div>
                <span className={`text-xs font-medium px-2.5 py-1 rounded-full capitalize ${statusStyle(order.status)}`}>
                  {order.status}
                </span>
              </div>

              <div className="text-sm text-gray-700 mb-3 line-clamp-2">
                {order.items.map((i) => {
                  const base = i.name || (typeof i.product === 'object' ? i.product?.name : '') || 'Item';
                  // Variant attribution is part of the honest record — the customer
                  // must be able to see WHICH option they ordered (250g vs 1kg),
                  // with quantity, not just the product name.
                  const variant = [i.selectedSize, i.selectedColor].filter(Boolean).join(' / ');
                  const qty = i.quantity || 1;
                  return `${base}${variant ? ` (${variant})` : ''}${qty > 1 ? ` ×${qty}` : ''}`;
                }).filter(Boolean).join(', ')}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-base font-semibold text-gray-900">{formatPrice(order.total ?? order.totalAmount ?? 0)}</div>
                <div className="flex items-center gap-2">
                  <Link
                    to={`/order-tracking/${order._id}`}
                    className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50"
                  >
                    Track
                  </Link>
                  {order.status === 'pending' && (
                    <button
                      onClick={() => cancelOrder(order._id)}
                      disabled={busyId === order._id}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-50"
                    >
                      Cancel
                    </button>
                  )}
                  {(order.status === 'delivered' || order.status === 'cancelled') && (
                    <button
                      onClick={() => reorder(order._id)}
                      disabled={busyId === order._id}
                      className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-gray-900 text-white hover:bg-gray-800 disabled:opacity-50"
                    >
                      Reorder
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

export default OrderHistoryPage;
