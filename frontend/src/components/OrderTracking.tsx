import React, { useState, useEffect } from 'react';
import { useParams, Link, useLocation } from 'react-router-dom';
import orderService from '../services/orderService';
import { getGuestOrderToken, storeGuestOrderToken } from '../utils/guestOrder';
import { handleImageError, getImageUrl } from '../utils/imageUrl';
import OrderInvoicePrint from './OrderInvoicePrint';

interface TrackingStep {
  status: string;
  title: string;
  description: string;
  date?: string;
  completed: boolean;
  trackingNumber?: string;
  trackingUrl?: string;
  estimatedDelivery?: string;
}

interface OrderTrackingData {
  order: {
    _id: string;
    status: string;
    total: number;
    createdAt: string;
    items: Array<{
      name: string;
      quantity: number;
      price: number;
      image?: string;
      selectedColor?: string;
      selectedSize?: string;
    itemTotal?: number;
    }>;
    shippingAddress: {
      fullName: string;
      addressLine1: string;
      city: string;
      state: string;
      postalCode: string;
    };
    paymentStatus?: string;
    paymentMethod?: string;
    paymentSubmitted?: boolean;
    paymentVerificationStatus?: string | null;
    paymentFailureReason?: string | null;
    subtotal?: number;
    shipping?: number;
    discount?: number;
    couponCode?: string;
  };
  tracking: TrackingStep[];
  shippingInfo?: {
    carrier?: string;
    trackingNumber?: string;
    trackingUrl?: string;
    estimatedDelivery?: string;
  };
}

const OrderTracking: React.FC = () => {
  const { orderId } = useParams<{ orderId: string }>();
  const location = useLocation();
  const [trackingData, setTrackingData] = useState<OrderTrackingData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [cancelState, setCancelState] = useState<'idle' | 'confirming' | 'cancelling' | 'cancelled'>('idle');
  const [cancelError, setCancelError] = useState('');
  const [returnState, setReturnState] = useState<'idle' | 'composing' | 'submitting' | 'submitted'>('idle');
  const [returnReason, setReturnReason] = useState('');
  const [returnError, setReturnError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [utrValue, setUtrValue] = useState('');
  const [utrState, setUtrState] = useState<'idle' | 'submitting' | 'submitted'>('idle');
  const [utrError, setUtrError] = useState('');

  useEffect(() => {
    const fetchTracking = async () => {
      if (!orderId) return;
      
      try {
        setLoading(true);
        // Portable-link support: confirmation emails/pages link here with the
        // guest access token in the URL hash (never sent to server logs).
        const hashMatch = window.location.hash.match(/token=([^&]+)/);
        if (hashMatch) {
          storeGuestOrderToken(orderId, decodeURIComponent(hashMatch[1]));
        }
        const guestToken = getGuestOrderToken(orderId);
        const response = guestToken
          ? await orderService.getGuestOrderTracking(orderId, guestToken)
          : await orderService.getOrderTracking(orderId);
        if (response.success) {
          setTrackingData(response.data);
          // Clear any stale error from a previous failed load — without this a
          // user who recovered via a rotated-token link still saw 'Order not
          // found' over their now-loaded order for the rest of the session
          // (render short-circuits on error; caught by the verification machine).
          setError('');
        } else {
          setError('Order not found');
          setTrackingData(null);
        }
      } catch (err: any) {
        setError(err.message || 'Failed to load tracking information');
      } finally {
        setLoading(false);
      }
    };

    fetchTracking();
    // location.hash is a dependency: clicking a rotated-token email link while
    // already on this page changes ONLY the hash — without it the effect never
    // re-fires, the new token is never stored, and the stale stored token wins
    // permanently. That exactly broke the token-rotation recovery arc: anyone
    // who ever opened an old link in their browser could never use the new one
    // (surfaced by the browser-driven guest-token lane, verified both directions).
  }, [orderId, reloadKey, location.hash]);

  // UTR self-service: the post-checkout payment page is reachable only through
  // checkout navigation state, so a customer who pays and closes the tab had no
  // way to submit their transaction reference — their order sat unverifiable
  // until auto-cancel (surfaced by the browser-driven money-path lane). The
  // tracking page is the persistent link they DO have (email/confirmation), so
  // the submission form lives here too. Validation mirrors UPIPaymentPage and
  // the server re-validates regardless.
  const handleUtrSubmit = async () => {
    const trimmed = utrValue.trim();
    if (!trimmed) {
      setUtrError('Please enter your UPI Transaction ID');
      return;
    }
    if (trimmed.length < 10) {
      setUtrError('Transaction ID must be at least 10 characters long');
      return;
    }
    if (trimmed.length > 35) {
      setUtrError('Transaction ID is too long. Please check and re-enter.');
      return;
    }
    if (!/^[a-zA-Z0-9]+$/.test(trimmed)) {
      setUtrError('Transaction ID should only contain letters and numbers');
      return;
    }
    if (!trackingData || utrState === 'submitting') return;
    try {
      setUtrState('submitting');
      setUtrError('');
      const token = localStorage.getItem('token');
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = `Bearer ${token}`;
      const response = await fetch('/api/payment-settings/submit-upi', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          orderId: trackingData.order._id,
          upiTransactionId: trimmed,
          guestAccessToken: getGuestOrderToken(trackingData.order._id)
        })
      });
      const data = await response.json();
      if (data.success) {
        setUtrState('submitted');
        setReloadKey((key) => key + 1);
      } else {
        setUtrError(data.message || 'Failed to submit transaction ID');
        setUtrState('idle');
      }
    } catch (err: any) {
      setUtrError(err.message || 'Something went wrong');
      setUtrState('idle');
    }
  };

  const getStatusColor = (status: string, completed: boolean) => {
    if (!completed) return 'bg-gray-200 text-gray-600';
    
    switch (status) {
      case 'pending': return 'bg-yellow-100 text-yellow-800';
      case 'processing': return 'bg-blue-100 text-blue-800';
      case 'shipped': return 'bg-purple-100 text-purple-800';
      case 'delivered': return 'bg-green-100 text-green-800';
      default: return 'bg-gray-100 text-gray-800';
    }
  };

  const formatDate = (dateString?: string) => {
    if (!dateString) return 'Pending';
    return new Date(dateString).toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const handleCancelOrder = async () => {
    if (!orderId || cancelState !== 'confirming') return;
    try {
      setCancelState('cancelling');
      setCancelError('');
      const guestToken = getGuestOrderToken(orderId);
      const response = guestToken
        ? await orderService.cancelGuestOrder(orderId, guestToken)
        : await orderService.cancelOrder(orderId);
      if (response.success) {
        setCancelState('cancelled');
        // Reflect the cancellation immediately instead of waiting for a reload
        setTrackingData((prev) => prev ? {
          ...prev,
          order: { ...prev.order, status: 'cancelled' as any },
        } : prev);
      } else {
        setCancelError('Could not cancel the order — it may already be paid or processing');
        setCancelState('idle');
      }
    } catch (err: any) {
      setCancelError(err.message || 'Could not cancel the order');
      setCancelState('idle');
    }
  };

  const handleReturnSubmit = async () => {
    if (!orderId || returnState !== 'composing') return;
    const reason = returnReason.trim();
    if (reason.length < 10) {
      setReturnError('Please describe the issue in a few words so the store can help (at least 10 characters).');
      return;
    }
    try {
      setReturnState('submitting');
      setReturnError('');
      const guestToken = getGuestOrderToken(orderId);
      const response = guestToken
        ? await orderService.requestGuestReturn(orderId, guestToken, reason)
        : await orderService.requestReturn(orderId, reason);
      if (response.success) {
        setReturnState('submitted');
      } else {
        setReturnError(response.message || 'Could not submit the return request');
        setReturnState('composing');
      }
    } catch (err: any) {
      setReturnError(err.message || 'Could not submit the return request');
      setReturnState('composing');
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-black mx-auto"></div>
          <p className="mt-3 text-sm text-gray-600">Loading tracking information...</p>
        </div>
      </div>
    );
  }

  if (error || !trackingData) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
        <div className="text-center px-4">
          <h2 className="text-xl font-semibold text-black mb-2">Order Not Found</h2>
          <p className="text-sm text-gray-600 mb-4">
            {error}
            {/log in/i.test(error) && (
              <> If this was a guest order, use the full tracking link from your confirmation page or email — it contains your secure access token.</>
            )}
          </p>
          <Link 
            to="/orders" 
            className="inline-block bg-black text-white px-5 py-2 text-sm rounded hover:bg-gray-800 transition-colors"
          >
            View All Orders
          </Link>
        </div>
      </div>
    );
  }

  const totalUnits = trackingData.order.items.reduce((sum, item) => sum + (item.quantity || 0), 0);

  return (
    <div className="nn-purchase-page min-h-screen py-4 sm:py-6 lg:py-10" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      <div className="max-w-4xl lg:max-w-5xl mx-auto px-3 sm:px-4 lg:px-6">
        {/* Header */}
        <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-6 mb-3 sm:mb-4 lg:mb-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 lg:mb-4">
            <h1 className="text-lg sm:text-xl lg:text-2xl xl:text-3xl font-semibold text-black">
              Order #{trackingData.order._id.slice(-8)}
            </h1>
            <div className="flex items-center gap-2 self-start">
              <span className={`px-2.5 lg:px-3 py-1 lg:py-1.5 rounded lg:rounded-md text-xs lg:text-sm font-medium ${getStatusColor(trackingData.order.status, true)}`}>
                {trackingData.order.status.charAt(0).toUpperCase() + trackingData.order.status.slice(1)}
              </span>
              {trackingData.order.status !== 'cancelled' && (
                <button
                  onClick={() => window.print()}
                  className="px-2.5 lg:px-3 py-1 lg:py-1.5 border border-gray-300 rounded lg:rounded-md text-xs lg:text-sm font-medium text-gray-700 hover:bg-gray-50"
                  title="Print or save the invoice for this order"
                >
                  Invoice
                </button>
              )}
            </div>
          </div>
          
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 lg:gap-6 text-xs sm:text-sm lg:text-base">
            <div>
              <p className="text-gray-500 mb-0.5 lg:mb-1">Order Date</p>
              <p className="font-medium text-black">{formatDate(trackingData.order.createdAt)}</p>
            </div>
            <div>
              <p className="text-gray-500 mb-0.5 lg:mb-1">Total</p>
              <p className="font-medium text-black">₹{trackingData.order.total.toFixed(2)}</p>
            </div>
            <div className="col-span-2 sm:col-span-1">
              <p className="text-gray-500 mb-0.5 lg:mb-1">Items</p>
              <p className="font-medium text-black">{totalUnits} item(s)</p>
            </div>
          </div>
        </div>

        {/* Payment status banner — the confusion point: a UPI payer awaiting
            verification must never read the order as simply "unpaid". */}
        {trackingData.order.paymentMethod && trackingData.order.status !== 'cancelled' && (
          <div className={`border rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-5 mb-3 sm:mb-4 lg:mb-6 flex items-start gap-3 ${
            trackingData.order.paymentStatus === 'paid'
              ? 'border-green-200 bg-green-50'
              : trackingData.order.paymentStatus === 'refunded'
                ? 'border-gray-200 bg-gray-50'
                : 'border-amber-200 bg-amber-50'
          }`}>
            <span className="text-lg leading-none mt-0.5">
              {trackingData.order.paymentStatus === 'paid' ? '✓' : trackingData.order.paymentStatus === 'refunded' ? '↩' : '◷'}
            </span>
            <div>
              <p className={`text-sm lg:text-base font-medium ${
                trackingData.order.paymentStatus === 'paid' ? 'text-green-900' : trackingData.order.paymentStatus === 'refunded' ? 'text-gray-800' : 'text-amber-900'
              }`}>
                {trackingData.order.paymentStatus === 'paid' && 'Payment confirmed'}
                {trackingData.order.paymentStatus === 'refunded' && 'Payment refunded'}
                {trackingData.order.paymentStatus === 'unpaid' && trackingData.order.paymentVerificationStatus === 'failed' && 'Payment verification failed'}
                {trackingData.order.paymentStatus === 'unpaid' && trackingData.order.paymentVerificationStatus !== 'failed' && trackingData.order.paymentSubmitted && 'Payment received — verification in progress'}
                {trackingData.order.paymentStatus === 'unpaid' && !trackingData.order.paymentSubmitted && trackingData.order.paymentMethod !== 'cod' && 'Payment not completed'}
                {trackingData.order.paymentStatus === 'unpaid' && trackingData.order.paymentMethod === 'cod' && 'Cash on delivery'}
              </p>
              {trackingData.order.paymentStatus === 'unpaid' && trackingData.order.paymentVerificationStatus !== 'failed' && trackingData.order.paymentSubmitted && (
                <p className="text-amber-800 text-xs sm:text-sm lg:text-base mt-0.5">
                  Your UPI payment reference has been submitted and is being verified — usually within a few hours. You don't need to pay again.
                </p>
              )}
              {trackingData.order.paymentStatus === 'unpaid' && trackingData.order.paymentVerificationStatus === 'failed' && (
                <div className="mt-0.5">
                  <p className="text-red-800 text-xs sm:text-sm lg:text-base">
                    We couldn't verify your payment{trackingData.order.paymentFailureReason ? `: ${trackingData.order.paymentFailureReason}` : '.'}
                  </p>
                  <p className="text-red-700 text-xs sm:text-sm mt-0.5">
                    If you did pay, check the reference in your payment app and submit the correct one below — or contact support.
                  </p>
                </div>
              )}
              {trackingData.order.paymentStatus === 'unpaid' && (!trackingData.order.paymentSubmitted || trackingData.order.paymentVerificationStatus === 'failed') && trackingData.order.paymentMethod !== 'cod' && (
                <div className="mt-0.5">
                  {trackingData.order.paymentVerificationStatus !== 'failed' && (
                    <p className="text-amber-800 text-xs sm:text-sm lg:text-base">
                      This order hasn't been paid yet. If you already paid, submit your UPI transaction reference so we can verify it.
                    </p>
                  )}
                  {(trackingData.order.paymentMethod === 'manual_upi' || trackingData.order.paymentMethod === 'upi') && utrState !== 'submitted' && (
                    <div className="mt-2">
                      <div className="flex flex-col sm:flex-row gap-2">
                        <input
                          type="text"
                          value={utrValue}
                          onChange={(e) => setUtrValue(e.target.value)}
                          placeholder="UPI Transaction ID (UTR)"
                          maxLength={35}
                          className="flex-1 px-3 py-2 border border-amber-300 rounded-lg text-sm bg-white focus:outline-none focus:ring-2 focus:ring-amber-500 focus:border-transparent"
                        />
                        <button
                          onClick={handleUtrSubmit}
                          disabled={utrState === 'submitting'}
                          className="px-4 py-2 bg-amber-600 text-white text-sm font-medium rounded-lg hover:bg-amber-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                        >
                          {utrState === 'submitting' ? 'Submitting…' : 'Submit reference'}
                        </button>
                      </div>
                      {utrError && (
                        <p className="text-red-600 text-xs mt-1">{utrError}</p>
                      )}
                      <p className="text-amber-700 text-xs mt-1">
                        Find the 12-digit UTR in your payment app after paying.
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Self-service cancellation — only for unpaid pending orders. Both
            the registered-user and guest endpoints enforce the same rule
            atomically server-side; this button is visibility, not security. */}
        {trackingData.order.status === 'pending' && trackingData.order.paymentStatus !== 'paid' && !trackingData.order.paymentSubmitted && cancelState !== 'cancelled' && (
          <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-5 mb-3 sm:mb-4 lg:mb-6">
            {cancelState === 'confirming' || cancelState === 'cancelling' ? (
              <div>
                <p className="text-sm lg:text-base font-medium text-gray-900 mb-2">Cancel this order?</p>
                <p className="text-xs sm:text-sm text-gray-600 mb-3">The items will be released back to stock. This can't be undone — if you paid already, contact the store instead.</p>
                <div className="flex gap-2">
                  <button
                    onClick={handleCancelOrder}
                    disabled={cancelState === 'cancelling'}
                    className="px-4 py-2 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
                  >
                    {cancelState === 'cancelling' ? 'Cancelling…' : 'Yes, cancel order'}
                  </button>
                  <button
                    onClick={() => setCancelState('idle')}
                    disabled={cancelState === 'cancelling'}
                    className="px-4 py-2 bg-white text-gray-700 text-sm font-medium rounded-lg border border-gray-300 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                  >
                    Keep order
                  </button>
                </div>
              </div>
            ) : (
              <button
                onClick={() => setCancelState('confirming')}
                className="text-sm text-red-600 hover:text-red-800 font-medium underline underline-offset-2"
              >
                Cancel this order
              </button>
            )}
            {cancelError && <p role="alert" className="text-xs text-red-600 mt-2">{cancelError}</p>}
          </div>
        )}
        {cancelState === 'cancelled' && (
          <div role="status" className="border border-red-200 bg-red-50 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-5 mb-3 sm:mb-4 lg:mb-6">
            <p className="text-sm lg:text-base font-medium text-red-900">Order cancelled</p>
            <p className="text-xs sm:text-sm text-red-700 mt-0.5">The items have been released back to stock.</p>
          </div>
        )}

        {/* Self-service returns — delivered orders only, same rule enforced
            server-side for both guests and registered customers. */}
        {trackingData.order.status === ('delivered' as any) && (
          <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-5 mb-3 sm:mb-4 lg:mb-6">
            {(trackingData as any).order?.returnRequest?.requested && returnState !== 'submitted' ? (
              <div>
                <p className="text-sm lg:text-base font-medium text-gray-900">
                  Return request {(trackingData as any).order.returnRequest.status === 'pending' ? 'under review' : (trackingData as any).order.returnRequest.status}
                </p>
                <p className="text-xs sm:text-sm text-gray-600 mt-0.5">
                  {(trackingData as any).order.returnRequest.status === 'pending'
                    ? 'The store will email you the decision — approved returns include pickup or drop-off instructions.'
                    : 'The decision details are below and have also been emailed to you.'}
                </p>
                {(trackingData as any).order.returnRequest.status !== 'pending'
                  && (trackingData as any).order.returnRequest.adminResponse && (
                  <p className="text-xs sm:text-sm text-gray-800 mt-2 border-l-2 border-gray-300 pl-3 whitespace-pre-wrap">
                    {(trackingData as any).order.returnRequest.adminResponse}
                  </p>
                )}
              </div>
            ) : returnState === 'submitted' ? (
              <div>
                <p className="text-sm lg:text-base font-medium text-gray-900">Return request submitted</p>
                <p className="text-xs sm:text-sm text-gray-600 mt-0.5">The store will review it and email you the decision — approved returns include pickup or drop-off instructions.</p>
              </div>
            ) : returnState === 'composing' || returnState === 'submitting' ? (
              <div>
                <p className="text-sm lg:text-base font-medium text-gray-900 mb-2">Request a return</p>
                <p className="text-xs sm:text-sm text-gray-600 mb-2">Tell the store what went wrong — damaged items, wrong product, quality issues. Returns are reviewed within the 30-day window from delivery.</p>
                <textarea
                  value={returnReason}
                  onChange={(e) => setReturnReason(e.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="e.g. The almonds tasted stale and the seal was broken"
                  className="w-full text-sm border border-gray-300 rounded-lg p-2.5 focus:outline-none focus:ring-1 focus:ring-[#173326] resize-y"
                  disabled={returnState === 'submitting'}
                />
                <div className="flex gap-2 mt-2">
                  <button
                    onClick={handleReturnSubmit}
                    disabled={returnState === 'submitting'}
                    className="px-4 py-2 bg-black text-white text-sm font-medium rounded-lg hover:bg-gray-800 disabled:opacity-50 transition-colors"
                  >
                    {returnState === 'submitting' ? 'Submitting…' : 'Submit return request'}
                  </button>
                  <button
                    onClick={() => { setReturnState('idle'); setReturnError(''); }}
                    disabled={returnState === 'submitting'}
                    className="px-4 py-2 bg-white text-gray-700 text-sm font-medium rounded-lg border border-gray-300 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
                {returnError && <p className="text-xs text-red-600 mt-2">{returnError}</p>}
              </div>
            ) : (
              <button
                onClick={() => setReturnState('composing')}
                className="text-sm text-gray-700 hover:text-black font-medium underline underline-offset-2"
              >
                Problem with this order? Request a return
              </button>
            )}
          </div>
        )}

        {/* Tracking Timeline */}
        <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-6 mb-3 sm:mb-4 lg:mb-6">
          <h2 className="text-base sm:text-lg lg:text-xl xl:text-2xl font-semibold text-black mb-3 sm:mb-4 lg:mb-6">Order Progress</h2>
          
          <div className="space-y-4 lg:space-y-6">
            {trackingData.tracking.map((step, index) => (
              <div key={step.status} className="flex items-start">
                <div className="flex-shrink-0">
                  <div className={`w-6 h-6 sm:w-7 sm:h-7 lg:w-9 lg:h-9 rounded-full flex items-center justify-center ${
                    step.completed 
                      ? 'bg-black text-white' 
                      : 'bg-gray-200 text-gray-500'
                  }`}>
                    {step.completed ? (
                      <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4 lg:w-5 lg:h-5" fill="currentColor" viewBox="0 0 20 20">
                        <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
                      </svg>
                    ) : (
                      <span className="text-xs lg:text-sm font-medium">{index + 1}</span>
                    )}
                  </div>
                  {index < trackingData.tracking.length - 1 && (
                    <div className={`w-0.5 h-8 sm:h-10 lg:h-12 mt-1.5 mx-auto ${
                      step.completed ? 'bg-black' : 'bg-gray-200'
                    }`}></div>
                  )}
                </div>
                
                <div className="ml-3 lg:ml-4 flex-1">
                  <h3 className="text-sm sm:text-base lg:text-lg font-medium text-black">{step.title}</h3>
                  <p className="text-xs sm:text-sm lg:text-base text-gray-600 mt-0.5">{step.description}</p>
                  {step.date && (
                    <p className="text-xs text-gray-500 mt-1">{formatDate(step.date)}</p>
                  )}
                  
                  {step.trackingNumber && (
                    <div className="mt-1.5">
                      <p className="text-xs text-gray-600">
                        Tracking: <span className="font-mono">{step.trackingNumber}</span>
                      </p>
                      {step.trackingUrl && (
                        <a 
                          href={step.trackingUrl} 
                          target="_blank" 
                          rel="noopener noreferrer"
                          className="text-black hover:text-gray-600 text-xs underline mt-0.5 inline-block"
                        >
                          Track Package →
                        </a>
                      )}
                    </div>
                  )}
                  
                  {step.estimatedDelivery && (
                    <p className="text-xs text-gray-600 mt-1">
                      Est. Delivery: {formatDate(step.estimatedDelivery)}
                    </p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Order Items */}
        <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-6 mb-3 sm:mb-4 lg:mb-6">
          <h2 className="text-base sm:text-lg lg:text-xl xl:text-2xl font-semibold text-black mb-3 sm:mb-4 lg:mb-6">Order Items</h2>
          <div className="divide-y divide-gray-100">
            {trackingData.order.items.map((item, index) => (
              <div key={index} className="flex gap-3 lg:gap-5 py-3 lg:py-4 first:pt-0 last:pb-0">
                {/* Product Image */}
                <div className="flex-shrink-0">
                  <img onError={handleImageError} loading="lazy"
                    src={getImageUrl(item.image)}
                    alt={item.name}
                    className="w-16 h-20 sm:w-20 sm:h-24 lg:w-24 lg:h-28 object-cover rounded lg:rounded-lg border border-gray-100"
                  />
                </div>
                
                {/* Product Details */}
                <div className="flex-1 min-w-0 flex flex-col justify-between">
                  {/* Top: Name & Price */}
                  <div className="flex justify-between items-start gap-2">
                    <h3 className="font-medium text-black text-sm sm:text-base lg:text-lg leading-snug">
                      {item.name}
                    </h3>
                    <div className="flex-shrink-0 text-right">
                      <p className="font-semibold text-black text-sm sm:text-base lg:text-lg">
                        ₹{(item.itemTotal ?? item.price * item.quantity).toFixed(2)}
                      </p>
                      {item.quantity > 1 && (
                        <p className="text-xs lg:text-sm text-gray-500">
                          ₹{item.price.toFixed(2)} each
                        </p>
                      )}
                    </div>
                  </div>
                  
                  {/* Bottom: Attributes */}
                  <div className="flex flex-wrap items-center gap-2 lg:gap-3 mt-2 text-xs lg:text-sm">
                    <span className="inline-flex items-center bg-gray-50 px-2 py-1 rounded">
                      <span className="text-gray-500">Qty:</span>
                      <span className="ml-1 font-medium text-black">{item.quantity}</span>
                    </span>
                    
                    {item.selectedColor && (
                      <span className="inline-flex items-center bg-gray-50 px-2 py-1 rounded">
                        <span className="text-gray-500">Color:</span>
                        <span className="ml-1 font-medium text-black">{item.selectedColor}</span>
                      </span>
                    )}
                    
                    {item.selectedSize && (
                      <span className="inline-flex items-center bg-gray-50 px-2 py-1 rounded">
                        <span className="text-gray-500">Size:</span>
                        <span className="ml-1 font-medium text-black">{item.selectedSize}</span>
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>
          
          {/* Order Summary */}
          <div className="mt-3 lg:mt-4 pt-3 lg:pt-4 border-t border-gray-200">
            <div className="flex justify-between items-center">
              <span className="text-xs sm:text-sm lg:text-base text-gray-600">Total ({totalUnits} items)</span>
              <span className="text-base sm:text-lg lg:text-xl xl:text-2xl font-bold text-black">₹{trackingData.order.total.toFixed(2)}</span>
            </div>
          </div>
        </div>

        {/* Shipping Address */}
        <div className="border border-gray-200 rounded-sm lg:rounded-lg p-3 sm:p-4 lg:p-6">
          <h2 className="text-base sm:text-lg lg:text-xl xl:text-2xl font-semibold text-black mb-2 sm:mb-3 lg:mb-4">Shipping Address</h2>
          <div className="text-xs sm:text-sm lg:text-base text-gray-600 space-y-0.5 lg:space-y-1">
            <p className="font-medium text-black">{trackingData.order.shippingAddress.fullName}</p>
            <p>{trackingData.order.shippingAddress.addressLine1}</p>
            <p>
              {trackingData.order.shippingAddress.city}, {trackingData.order.shippingAddress.state} {trackingData.order.shippingAddress.postalCode}
            </p>
          </div>
        </div>

        {/* Back to Orders */}
        <div className="mt-4 sm:mt-6 lg:mt-8 text-center">
          <Link 
            to="/orders" 
            className="text-black hover:text-gray-600 text-xs sm:text-sm lg:text-base underline inline-flex items-center"
          >
            ← Back to All Orders
          </Link>
        </div>
      </div>
    <OrderInvoicePrint order={trackingData.order} />
    </div>
  );
};

export default OrderTracking;
