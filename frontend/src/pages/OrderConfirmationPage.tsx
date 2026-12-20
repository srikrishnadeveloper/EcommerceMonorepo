import React, { useEffect } from 'react';
import { useLocation, useNavigate, Link } from 'react-router-dom';
import { getGuestOrderToken } from '../utils/guestOrder';

interface Order {
  _id: string;
  items: Array<{
    product: {
      _id: string;
      name: string;
      images?: string[];
    };
    name: string;
    price: number;
    quantity: number;
    itemTotal: number;
    image?: string;
  }>;
  subtotal: number;
  shipping: number;
  total: number;
  discount?: number;
  couponCode?: string;
  status: string;
  paymentStatus: string;
  shippingAddress?: {
    fullName: string;
    addressLine1: string;
    addressLine2?: string;
    city: string;
    state: string;
    postalCode: string;
    phone: string;
    country: string;
  };
  createdAt: string;
}

const OrderConfirmationPage: React.FC = () => {
  const location = useLocation();
  const navigate = useNavigate();
  
  // Get order and email from navigation state
  const { order, email } = location.state || {};
  
  // Get user data from localStorage for fallback
  const userData = localStorage.getItem('user');
  const user = userData ? JSON.parse(userData) : null;

  useEffect(() => {
    // Redirect if no order data
    if (!order) {
      navigate('/products');
    }
  }, [order, navigate]);

  if (!order) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-black mx-auto mb-4"></div>
          <p className="text-gray-600">Loading...</p>
        </div>
      </div>
    );
  }

  const formatPrice = (price: number) => {
    if (!price && price !== 0) return '₹0.00';
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(price);
  };

  const formatDate = (dateString: string) => {
    if (!dateString) return 'N/A';
    const date = new Date(dateString);
    if (isNaN(date.getTime())) return 'N/A';
    return date.toLocaleDateString('en-US', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric'
    });
  };

  // Determine payment method from order data. Legacy orders predate method
  // recording (paymentInfo.method defaulted to 'card' regardless of how the
  // customer actually paid) — presenting them as "Cash on Delivery" invents
  // money-truth on a customer-facing page. Infer only what the record
  // actually proves and say so when it proves nothing.
  const getPaymentMethod = () => {
    if (order.paymentInfo?.method === 'manual_upi') return 'UPI Payment';
    if (order.paymentInfo?.method === 'razorpay') return 'Online Payment';
    if (order.paymentInfo?.method === 'upi') return 'UPI Payment';
    if (order.paymentInfo?.method === 'cod' || order.paymentInfo?.status === 'pending_cod') return 'Cash on Delivery';
    if (['card', 'net_banking', 'wallet'].includes(order.paymentInfo?.method) && order.paymentInfo?.status === 'completed') return 'Online Payment';
    return 'Payment method not recorded';
  };

  return (
    <div className="nn-purchase-page min-h-screen" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      {/* Page Header - Same gradient style */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="nn-purchase-hero text-center flex items-center justify-center" style={{
          background: 'linear-gradient(90deg, rgba(255, 255, 255, 1) 0%, rgba(254, 240, 239, 1) 50%, rgba(243, 251, 251, 1) 76%, rgba(254, 255, 255, 1) 98%)',
          height: 'clamp(140px, 15vw, 194px)'
        }}>
          <h1 className="text-black text-2xl sm:text-3xl lg:text-4xl xl:text-[42px]" style={{ fontWeight: 'normal', fontFamily: "'Albert Sans', sans-serif" }}>
            Payment confirmation
          </h1>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-2xl lg:max-w-3xl mx-auto px-4 sm:px-6 lg:px-8 py-12 lg:py-16">
        {/* Payment Confirmation Card */}
        <div className="bg-gray-50 rounded-lg lg:rounded-xl p-8 lg:p-10">
          <h2 className="text-xl lg:text-2xl font-semibold text-black mb-6 lg:mb-8">
            Payment confirmation
          </h2>
          
          {/* Details Table */}
          <div className="space-y-4 lg:space-y-5">
            {/* Date */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Date</span>
              <span className="text-gray-900 text-base lg:text-lg">{formatDate(order.createdAt)}</span>
            </div>
            
            {/* Payment method */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Payment method</span>
              <span className="text-gray-900 text-base lg:text-lg">{getPaymentMethod()}</span>
            </div>
            
            {/* Order ID as Card number replacement */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Order number</span>
              <span className="text-gray-900 text-base lg:text-lg">#{order._id?.slice(-8).toUpperCase() || 'N/A'}</span>
            </div>
            
            {/* Cardholder name / Customer name */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Customer name</span>
              <span className="text-gray-900 text-base lg:text-lg">{order.shippingAddress?.fullName || user?.name || 'N/A'}</span>
            </div>
            
            {/* Email */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Email</span>
              <span className="text-gray-900 text-base lg:text-lg">{email || user?.email || 'N/A'}</span>
            </div>
            
            {/* Phone */}
            <div className="flex justify-between items-center py-2 lg:py-3 border-b border-gray-200">
              <span className="text-gray-600 text-base lg:text-lg">Phone</span>
              <span className="text-gray-900 text-base lg:text-lg">{order.shippingAddress?.phone || 'N/A'}</span>
            </div>
            
            {/* Price breakdown */}
            <div className="flex justify-between items-center py-2 lg:py-3 pt-4">
              <span className="text-gray-600 text-base lg:text-lg">Subtotal</span>
              <span className="text-gray-900 text-base lg:text-lg">{formatPrice(order.subtotal)}</span>
            </div>
            {order.discount ? (
              <div className="flex justify-between items-center py-2 lg:py-3">
                <span className="text-gray-600 text-base lg:text-lg">
                  Discount{order.couponCode ? ` (${order.couponCode})` : ''}
                </span>
                <span className="text-green-700 text-base lg:text-lg">−{formatPrice(order.discount)}</span>
              </div>
            ) : null}
            <div className="flex justify-between items-center py-2 lg:py-3">
              <span className="text-gray-600 text-base lg:text-lg">Shipping</span>
              <span className="text-gray-900 text-base lg:text-lg">
                {order.shipping === 0 ? 'FREE' : formatPrice(order.shipping)}
              </span>
            </div>
            <div className="flex justify-between items-center py-2 lg:py-3 pt-4">
              <span className="text-gray-900 font-semibold text-base lg:text-lg">Total</span>
              <span className="text-gray-900 font-semibold text-base lg:text-lg">{formatPrice(order.total)}</span>
            </div>
          </div>

          {/* Manual-UPI expectation setting — after submitting the payment
              reference the customer has no idea what happens next. Uncertainty
              on a money path generates support messages and duplicate payments. */}
          {order.paymentInfo?.method === 'manual_upi' && order.paymentStatus !== 'paid' && (
            <div className="mt-6 lg:mt-8 rounded-lg lg:rounded-xl border border-blue-200 bg-blue-50 px-4 lg:px-5 py-3 lg:py-4 text-left">
              <p className="text-blue-900 text-sm lg:text-base font-medium">
                What happens next
              </p>
              <p className="text-blue-800 text-sm lg:text-base mt-1">
                We verify your payment against our UPI statement, usually within a
                few hours during the day. You will receive a confirmation email as
                soon as it is verified, and your order then moves straight into
                packing. You can follow every step from your tracking link below.
              </p>
            </div>
          )}

          {/* Guest tracking guidance — for a guest, the tokenized link and the
              email are the ONLY ways back to this order. Say so explicitly at
              the one moment they are guaranteed to see it. */}
          {getGuestOrderToken(order._id) && (
            <div className="mt-6 lg:mt-8 rounded-lg lg:rounded-xl border border-amber-200 bg-amber-50 px-4 lg:px-5 py-3 lg:py-4 text-left">
              <p className="text-amber-900 text-sm lg:text-base font-medium">
                Save your tracking link
              </p>
              <p className="text-amber-800 text-sm lg:text-base mt-1">
                You checked out as a guest — the Track Order link below (and the
                confirmation email) is the only way to follow this order. Bookmark it
                or keep the email. If you lose both, you can recover access from the
                order tracking page with your email and order number.
              </p>
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col sm:flex-row gap-4 lg:gap-5 mt-8 lg:mt-10">
            <Link
              to="/products"
              className="flex-1 inline-flex items-center justify-center px-6 lg:px-8 py-3 lg:py-4 border border-gray-300 rounded-lg lg:rounded-xl bg-white text-gray-700 hover:bg-gray-50 font-medium transition-colors text-base lg:text-lg"
            >
              Continue Shopping
            </Link>
            <Link
              to={getGuestOrderToken(order._id) ? `/order-tracking/${order._id}#token=${encodeURIComponent(getGuestOrderToken(order._id))}` : '/orders'}
              className="flex-1 inline-flex items-center justify-center px-6 lg:px-8 py-3 lg:py-4 border border-transparent rounded-lg lg:rounded-xl bg-black text-white hover:bg-gray-800 font-medium transition-colors text-base lg:text-lg"
            >
              {getGuestOrderToken(order._id) ? 'Track Order' : 'View Orders'}
            </Link>
          </div>
        </div>

        {/* Help Section */}
        <div className="text-center mt-8 lg:mt-12">
          <p className="text-gray-600 text-base lg:text-lg">
            Have a question?
            <Link to="/contact" className="text-red-600 hover:text-red-700 ml-1">
              Contact Support
            </Link>
          </p>
        </div>
      </div>
    </div>
  );
};

export default OrderConfirmationPage;
