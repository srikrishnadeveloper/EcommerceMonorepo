import { storeGuestOrderToken } from '../utils/guestOrder';
import { reportInfrastructureFailure } from '../services/apiHealth';
import { handleImageError } from '../utils/imageUrl';
import { computeOrderEstimate } from '../utils/pricing';
import { isValidPhone, isValidPostalCode, isValidEmail } from '../utils/addressValidation';
import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import cartService from '../services/cartService';
import addressService from '../services/addressService';
import siteConfigService from '../services/siteConfigService';
import { Address } from '../types/Address';
import DialogPanel from '../components/DialogPanel';
import {
  CHECKOUT_DRAFT_KEY_PREFIX,
  CHECKOUT_DRAFT_VERSION,
  clearCheckoutDraft,
  currentCheckoutDraftKey,
  parseCheckoutDraft,
} from '../utils/checkoutDraft';

interface CartItem {
  _id: string;
  product: {
    _id: string;
    name: string;
    price: number;
    images: string[];
  };
  quantity: number;
  itemTotal: number;
  selectedColor?: string;
  selectedSize?: string;
}

interface Cart {
  items: CartItem[];
  subtotal: number;
  shipping: number;
  total: number;
  totalItems: number;
}

interface BillingDetails {
  firstName: string;
  lastName: string;
  country: string;
  city: string;
  state: string;
  postalCode: string;
  address: string;
  phone: string;
  email: string;
  orderNotes: string;
}

const EMPTY_BILLING_DETAILS: BillingDetails = {
  firstName: '',
  lastName: '',
  country: 'India',
  city: '',
  state: '',
  postalCode: '',
  address: '',
  phone: '',
  email: '',
  orderNotes: ''
};

const billingDefaultsForCurrentUser = (): BillingDetails => {
  const defaults = { ...EMPTY_BILLING_DETAILS };
  try {
    const savedUser = JSON.parse(localStorage.getItem('user') || 'null');
    if (!savedUser) return defaults;
    const parts = String(savedUser.name || '').trim().split(/\s+/).filter(Boolean);
    defaults.firstName = parts[0] || '';
    defaults.lastName = parts.slice(1).join(' ');
    defaults.email = savedUser.email || '';
  } catch {
    // malformed local auth data must not break checkout
  }
  return defaults;
};

interface OrderSuccessData {
  order: any;
  email: string;
}

declare global {
  interface Window {
    Razorpay?: any;
  }
}

let razorpayScriptPromise: Promise<boolean> | null = null;

const loadRazorpayScript = (): Promise<boolean> => {
  if (window.Razorpay) return Promise.resolve(true);
  if (!razorpayScriptPromise) {
    razorpayScriptPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.onload = () => resolve(true);
      script.onerror = () => resolve(false);
      document.body.appendChild(script);
    });
  }
  return razorpayScriptPromise;
};

const CheckoutPage: React.FC = () => {
  const navigate = useNavigate();
  const [cart, setCart] = useState<Cart | null>(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  // Synchronous double-submit guard. useState flushes asynchronously, so two
  // rapid clicks both pass a state-only check before `disabled` reaches the
  // DOM — the classic duplicate-order/double-payment-modal race. A ref flips
  // synchronously inside the first invocation, so the second always bails.
  const submittingRef = useRef(false);
  const clearSubmitting = () => {
    submittingRef.current = false;
    setSubmitting(false);
  };
  const [error, setError] = useState('');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCoupon, setAppliedCoupon] = useState<{ code: string; discount: number } | null>(null);
  const [couponError, setCouponError] = useState('');
  const [couponLoading, setCouponLoading] = useState(false);
  const [paymentMode, setPaymentMode] = useState<'razorpay' | 'manual_upi'>('manual_upi');
  const [paymentMethod, setPaymentMethod] = useState('upi');
  const [brandName, setBrandName] = useState('Store');

  useEffect(() => {
    let cancelled = false;
    siteConfigService.getConfig('branding')
      .then((d) => {
        const name = d?.name || d?.siteName || d?.logo?.alt?.replace(/\s+Logo$/i, '');
        if (!cancelled && typeof name === 'string' && name.trim()) setBrandName(name.trim().slice(0, 60));
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const cartSubtotal = cart?.subtotal || 0;
  const couponDiscount = appliedCoupon?.discount || 0;
  const { discountedSubtotal, estimatedShipping } = computeOrderEstimate(cartSubtotal, couponDiscount);
  const estimatedTotal = appliedCoupon
    ? Math.round((discountedSubtotal + estimatedShipping) * 100) / 100
    : cart?.total || 0;

  const applyCoupon = async () => {
    const code = couponInput.trim();
    if (!code || !cart) return;
    setCouponLoading(true);
    setCouponError('');
    try {
      const validateToken = localStorage.getItem('token');
      const response = await fetch('/api/coupons/validate', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(validateToken ? { Authorization: `Bearer ${validateToken}` } : {})
        },
        body: JSON.stringify({ code, subtotal: cartSubtotal })
      });
      const data = await response.json();
      if (!response.ok || !data.success) {
        setAppliedCoupon(null);
        setCouponError(data.message || 'Invalid coupon code');
        return;
      }
      setAppliedCoupon({ code: data.data.code, discount: data.data.discount });
      setCouponInput('');
    } catch {
      setCouponError('Could not validate the coupon. Try again.');
    } finally {
      setCouponLoading(false);
    }
  };

  const removeCoupon = () => {
    setAppliedCoupon(null);
    setCouponError('');
  };
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [showSuccessPopup, setShowSuccessPopup] = useState(false);
  const [orderSuccessData, setOrderSuccessData] = useState<OrderSuccessData | null>(null);
  const [upiSettings, setUpiSettings] = useState<{ upiId: string; merchantName: string } | null>(null);
  
  const [billingDetails, setBillingDetails] = useState<BillingDetails>(billingDefaultsForCurrentUser);
  const [draftOwnerKey, setDraftOwnerKey] = useState(currentCheckoutDraftKey);
  const [draftHydratedKey, setDraftHydratedKey] = useState<string | null>(null);

  const [savedAddresses, setSavedAddresses] = useState<Address[]>([]);

  const applySavedAddress = (addr: Address) => {
    const parts = String(addr.fullName || '').trim().split(/\s+/).filter(Boolean);
    setBillingDetails((prev) => ({
      ...prev,
      firstName: parts[0] || prev.firstName,
      lastName: parts.slice(1).join(' ') || prev.lastName,
      phone: addr.phone || prev.phone,
      address: [addr.addressLine1, addr.addressLine2].filter(Boolean).join(', ') || prev.address,
      city: addr.city || prev.city,
      state: addr.state || prev.state,
      postalCode: addr.postalCode || prev.postalCode,
      country: addr.country || prev.country || 'India'
    }));
  };

  // Checkout draft durability uses sessionStorage (never localStorage) with
  // owner-scoped keys: customer A's address must never become customer B's
  // prefill on a shared device, even if an expiry path is missed.
  useEffect(() => {
    const syncOwner = () => setDraftOwnerKey(currentCheckoutDraftKey());
    window.addEventListener('auth:changed', syncOwner);
    window.addEventListener('storage', syncOwner);
    return () => {
      window.removeEventListener('auth:changed', syncOwner);
      window.removeEventListener('storage', syncOwner);
    };
  }, []);

  // sessionStorage is external untrusted state read after client hydration;
  // resetting/restoring here is a hydration boundary, not derived render state.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setBillingDetails(billingDefaultsForCurrentUser());
    try {
      // The first implementation used one unscoped key and could expose one
      // customer's billing draft to the next account. Never migrate it.
      window.sessionStorage.removeItem(CHECKOUT_DRAFT_KEY_PREFIX);
      const raw = window.sessionStorage.getItem(draftOwnerKey);
      if (raw) {
        const restored = parseCheckoutDraft(raw);
        if (restored) {
          setBillingDetails((prev) => ({ ...prev, ...restored }));
        }
      }
    } catch {
      // corrupted or unavailable storage — start fresh, never break checkout
    }
    setDraftHydratedKey(draftOwnerKey);
  }, [draftOwnerKey]);
  /* eslint-enable react-hooks/set-state-in-effect */

  useEffect(() => {
    if (draftHydratedKey !== draftOwnerKey) return;
    try {
      const isEmpty = !billingDetails.address && !billingDetails.city && !billingDetails.phone && !billingDetails.postalCode;
      if (isEmpty) {
        window.sessionStorage.removeItem(draftOwnerKey);
      } else {
        window.sessionStorage.setItem(draftOwnerKey, JSON.stringify({ version: CHECKOUT_DRAFT_VERSION, billingDetails }));
      }
    } catch {
      // quota or privacy mode — best-effort, never break input
    }
  }, [billingDetails, draftOwnerKey, draftHydratedKey]);

  useEffect(() => {
    loadData();
  }, []);

  const loadData = async () => {
    try {
      setLoading(true);
      
      // Load cart and payment settings in parallel
      const [cartResponse, paymentSettingsResponse] = await Promise.all([
        cartService.getCart(),
        fetch('/api/payment-settings/mode').then(r => r.json()).catch(() => ({ success: false }))
      ]);
      
      if (cartResponse.success && cartResponse.data) {
        if (!cartResponse.data.items || cartResponse.data.items.length === 0) {
          navigate('/cart');
          return;
        }
        setCart(cartResponse.data);
      } else {
        navigate('/cart');
        return;
      }
      
      // Set payment mode from backend settings
      if (paymentSettingsResponse.success && paymentSettingsResponse.data?.paymentMode) {
        setPaymentMode(paymentSettingsResponse.data.paymentMode);
        if (paymentSettingsResponse.data.upiSettings) {
          setUpiSettings(paymentSettingsResponse.data.upiSettings);
        }
        // The selected method must match the rails actually offered — in
        // Razorpay mode the online radio is the default, otherwise UPI.
        setPaymentMethod(paymentSettingsResponse.data.paymentMode === 'razorpay' ? 'razorpay' : 'upi');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to load checkout data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!localStorage.getItem('token')) return;
    let cancelled = false;
    addressService.getAddresses().then((addrs) => {
      if (cancelled || !Array.isArray(addrs) || addrs.length === 0) return;
      setSavedAddresses(addrs);
      const def = addrs.find((a) => a.isDefault) || addrs[0];
      setBillingDetails((prev) => {
        // only autofill if the user has not started typing an address yet
        if (prev.address || prev.city || prev.postalCode) return prev;
        const parts = String(def.fullName || '').trim().split(/\s+/).filter(Boolean);
        return {
          ...prev,
          firstName: prev.firstName || parts[0] || '',
          lastName: prev.lastName || parts.slice(1).join(' '),
          phone: prev.phone || def.phone || '',
          address: [def.addressLine1, def.addressLine2].filter(Boolean).join(', '),
          city: def.city || '',
          state: def.state || '',
          postalCode: def.postalCode || '',
          country: def.country || prev.country || 'India'
        };
      });
    }).catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const handleInputChange = (field: keyof BillingDetails, value: string) => {
    setBillingDetails(prev => ({ ...prev, [field]: value }));
  };



  const validateForm = (): boolean => {
    if (!billingDetails.firstName.trim()) {
      setError('First name is required');
      return false;
    }
    if (!billingDetails.lastName.trim()) {
      setError('Last name is required');
      return false;
    }
    if (!billingDetails.address.trim()) {
      setError('Address is required');
      return false;
    }
    if (!billingDetails.city.trim()) {
      setError('City is required');
      return false;
    }
    if (!billingDetails.state.trim()) {
      setError('State is required');
      return false;
    }
    if (!billingDetails.postalCode.trim()) {
      setError('Postal code is required');
      return false;
    }
    if (!isValidPostalCode(billingDetails.postalCode)) {
      setError('Please enter a valid postal code (e.g. 600001)');
      return false;
    }
    if (!billingDetails.country.trim()) {
      setError('Country is required');
      return false;
    }
    if (!billingDetails.phone.trim()) {
      setError('Phone number is required');
      return false;
    }
    if (!isValidPhone(billingDetails.phone)) {
      setError('Please enter a valid phone number (7-15 digits)');
      return false;
    }
    if (!billingDetails.email.trim()) {
      setError('Email is required');
      return false;
    }
    if (!isValidEmail(billingDetails.email)) {
      setError('Please enter a valid email address');
      return false;
    }
    if (!agreeTerms) {
      setError('Please agree to the terms and conditions');
      return false;
    }
    return true;
  };

  const handlePlaceOrder = async () => {
    setError('');
    
    if (!validateForm()) {
      // The error banner renders at the top of a long form — without
      // scrolling, a failed Place-order click looks dead (verified 2026-12-23:
      // testers initially read it as a no-op).
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (!cart) {
      setError('Cart is empty');
      return;
    }

    // Block manual UPI/QR payment for orders above ₹2000
    const effectiveTotal = estimatedTotal;
    if (paymentMode === 'manual_upi' && paymentMethod === 'upi' && effectiveTotal > 2000) {
      setError(`UPI/QR payment is only available for orders up to ₹2,000. Try reducing your cart total to proceed.`);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    if (submittingRef.current) return;
    submittingRef.current = true;
    try {
      setSubmitting(true);

      const fallbackCity = billingDetails.city.trim() || 'NA';
      const fallbackState = billingDetails.state.trim() || 'NA';
      const fallbackPostalCode = billingDetails.postalCode.trim() || '000000';
      const fallbackCountry = billingDetails.country.trim() || 'India';
      
      // Build shipping address from billing details
      const shippingAddress = {
        fullName: `${billingDetails.firstName} ${billingDetails.lastName}`.trim(),
        addressLine1: billingDetails.address,
        addressLine2: '',
        city: fallbackCity,
        state: fallbackState,
        postalCode: fallbackPostalCode,
        phone: billingDetails.phone,
        country: fallbackCountry
      };
      
      // Get cart items for guest order
      const rawItems = cartService.getRawItems();
      // Exclude lines the revalidated cart marked unavailable (deleted /
      // zero-stock after add-to-cart): they are already priced out of the
      // totals shown on this page, and submitting them would make the server
      // refuse the ENTIRE order — one stale line must not block every
      // purchasable item. Matches on productId + variant selection.
      const unavailableKeys = new Set(
        (cart?.items || [])
          .filter((ci: any) => ci.unavailable)
          .map((ci: any) => `${ci.product._id}|${ci.selectedColor || ''}|${ci.selectedSize || ''}`)
      );
      const items = rawItems
        .filter((item: any) => !unavailableKeys.has(`${item.productId}|${item.selectedColor || ''}|${item.selectedSize || ''}`))
        .map((item: any) => ({
          productId: item.productId,
          quantity: item.quantity,
          selectedColor: item.selectedColor || '',
          selectedSize: item.selectedSize || ''
        }));
      if (rawItems.length > 0 && items.length === 0) {
        setError('The items in your cart are no longer available. Please review your cart — the unavailable lines are marked there.');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        submittingRef.current = false;
        return;
      }

      // Signed-in users order against their account so history/tracking work;
      // guests use the capability-token flow.
      const authToken = localStorage.getItem('token');
      const authHeaders: Record<string, string> = authToken ? { Authorization: `Bearer ${authToken}` } : {};
      const response = authToken
        ? await fetch('/api/orders/items', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders },
            body: JSON.stringify({
              items,
              shippingAddress,
              orderNotes: billingDetails.orderNotes,
              paymentMethod,
              couponCode: appliedCoupon?.code || undefined
            })
          })
        : await fetch('/api/orders/guest', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              items,
              shippingAddress,
              customerEmail: billingDetails.email,
              customerName: `${billingDetails.firstName} ${billingDetails.lastName}`.trim(),
              customerPhone: billingDetails.phone,
              orderNotes: billingDetails.orderNotes,
              paymentMethod,
              couponCode: appliedCoupon?.code || undefined
            })
          });
      
      // The response can be a non-JSON HTML error page when the backend is
      // down (Render suspension returns a 503 HTML page) — letting .json()
      // throw surfaces 'Unexpected token <' verbatim to the customer, leaking
      // internals and never saying the order was NOT placed (verified in
      // production 2026-12-23).
      let data: any;
      try {
        data = await response.json();
      } catch (parseError) {
        reportInfrastructureFailure(parseError);
        throw new Error('We can\'t reach the store right now — your order was NOT placed and you have not been charged. Please try again in a few minutes.');
      }
      if (!response.ok && [502, 503, 504].includes(response.status)) {
        reportInfrastructureFailure({ status: response.status });
        throw new Error('We can\'t reach the store right now — your order was NOT placed and you have not been charged. Please try again in a few minutes.');
      }
      if (!data.success || !data.data?._id) {
        throw new Error(data.message || 'Failed to place order');
      }

      const createdOrder = data.data;
      if (createdOrder.guestAccessToken) {
        storeGuestOrderToken(createdOrder._id, createdOrder.guestAccessToken);
      }
      const guestProof = createdOrder.guestAccessToken
        ? { guestEmail: billingDetails.email, guestAccessToken: createdOrder.guestAccessToken }
        : {};

      // Razorpay flow: create a gateway order, open checkout, then verify the
      // signed callback server-side before showing confirmation. Keys on the
      // customer's selected method, not only the site mode — COD must remain
      // reachable in Razorpay mode.
      if (paymentMode === 'razorpay' && paymentMethod !== 'cod') {
        const razorpayOrderResponse = await fetch('/api/payments/razorpay/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            orderId: createdOrder._id,
            ...guestProof
          })
        });
        const razorpayOrder = await razorpayOrderResponse.json();
        if (!razorpayOrderResponse.ok || !razorpayOrder.success) {
          throw new Error(razorpayOrder.message || 'Failed to initialize online payment');
        }

        const scriptLoaded = await loadRazorpayScript();
        if (!scriptLoaded || !window.Razorpay) {
          throw new Error('Online payment checkout could not be loaded. Please try again.');
        }

        const razorpay = new window.Razorpay({
          key: razorpayOrder.data.keyId,
          amount: razorpayOrder.data.amount,
          currency: razorpayOrder.data.currency,
          name: brandName,
          description: `Order #${createdOrder._id.slice(-8)}`,
          order_id: razorpayOrder.data.razorpayOrderId,
          prefill: {
            name: `${billingDetails.firstName} ${billingDetails.lastName}`.trim(),
            email: billingDetails.email,
            contact: billingDetails.phone
          },
          theme: { color: '#111111' },
          modal: {
            ondismiss: () => {
              clearSubmitting();
              setError('Payment was not completed. Your order is reserved temporarily and can be retried.');
            }
          },
          handler: async (paymentResult: any) => {
            try {
              const verifyResponse = await fetch('/api/payments/razorpay/verify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...authHeaders },
                body: JSON.stringify({
                  orderId: createdOrder._id,
                  ...guestProof,
                  razorpayPaymentId: paymentResult.razorpay_payment_id,
                  razorpayOrderId: paymentResult.razorpay_order_id,
                  razorpaySignature: paymentResult.razorpay_signature
                })
              });
              const verification = await verifyResponse.json();
              if (!verifyResponse.ok || !verification.success) {
                throw new Error(verification.message || 'Payment verification failed');
              }

              cartService.clearCart();
              clearCheckoutDraft(draftOwnerKey);
              window.dispatchEvent(new Event('cart:changed'));
              navigate('/order-confirmation', {
                state: {
                  order: { ...createdOrder, paymentStatus: 'paid', status: 'processing' },
                  email: billingDetails.email
                }
              });
            } catch (verifyError: any) {
              setError(verifyError.message || 'Payment verification failed. If money was deducted, it will be reconciled automatically.');
            } finally {
              clearSubmitting();
            }
          }
        });
        razorpay.open();
        return;
      }

      // COD flow: confirm order without online payment
      if (paymentMethod === 'cod') {
        const codResponse = await fetch('/api/payments/cod', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...authHeaders
          },
          body: JSON.stringify({ orderId: createdOrder._id, ...guestProof })
        });

        const codResult = await codResponse.json();
        if (!codResult.success) {
          throw new Error(codResult.message || 'Failed to confirm COD order');
        }

        // Clear cart after successful order
        cartService.clearCart();
        clearCheckoutDraft(draftOwnerKey);
        window.dispatchEvent(new Event('cart:changed'));

        // Navigate directly to order confirmation page
        navigate('/order-confirmation', {
          state: { order: createdOrder, email: billingDetails.email }
        });
        clearSubmitting();
        return;
      }

      // UPI payment flow: navigate to UPI payment page (QR scanner + GPay/PhonePe deep-link)
      if (paymentMethod === 'upi') {
        cartService.clearCart();
        clearCheckoutDraft(draftOwnerKey);
        window.dispatchEvent(new Event('cart:changed'));

        navigate('/upi-payment', {
          state: { order: createdOrder, billingEmail: billingDetails.email }
        });
        clearSubmitting();
        return;
      }
    } catch (err: any) {
      const message = err.message || 'Failed to place order. Please try again.';
      // Coupon rejections surface only at order creation (atomic enforcement);
      // clear the stale coupon so the summary can't keep showing a discount
      // the backend refused, and point the user at the coupon input.
      if (/coupon/i.test(message)) {
        setAppliedCoupon(null);
        setCouponError(message);
        setError('');
      } else {
        setError(message);
      }
      clearSubmitting();
    }
  };

  const formatPrice = (price: number) => {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 2
    }).format(price);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-black mx-auto mb-4"></div>
          <p className="text-gray-600">Loading checkout...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="nn-purchase-page nn-checkout-page min-h-screen" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      {/* Page Header - Same style as ContactUs */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="nn-purchase-hero text-center flex items-center justify-center rounded-lg lg:rounded-xl xl:rounded-2xl" style={{
          background: 'linear-gradient(90deg, rgba(255, 255, 255, 1) 0%, rgba(254, 240, 239, 1) 50%, rgba(243, 251, 251, 1) 76%, rgba(254, 255, 255, 1) 98%)',
          height: 'clamp(100px, 15vw, 194px)'
        }}>
          <h1 className="text-black text-2xl sm:text-3xl lg:text-4xl xl:text-[42px] font-normal" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
            Check Out
          </h1>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 sm:py-6 lg:py-8 xl:py-12">
        {error && (
          <div className="mb-6 bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded" role="alert">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-6 lg:gap-8 xl:gap-12">
          {/* Left Column - Billing Details */}
          <div className="nn-checkout-form space-y-3 sm:space-y-4 lg:space-y-5 xl:space-y-6">
            <div>
              <h2 className="text-base sm:text-lg lg:text-xl xl:text-2xl font-bold text-black mb-3 sm:mb-4 lg:mb-6">
                Billing details
              </h2>
              
              <div className="space-y-4">
                {savedAddresses.length > 0 && (
                  <div>
                    <label htmlFor="f-use-a-saved-address" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Use a saved address
                    </label>
                    <select id="f-use-a-saved-address"
                      className="w-full h-11 px-3 text-sm border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#173326]"
                      defaultValue=""
                      onChange={(e) => {
                        const addr = savedAddresses.find((a) => String(a._id) === e.target.value);
                        if (addr) applySavedAddress(addr);
                      }}
                    >
                      <option value="" disabled>Select address…</option>
                      {savedAddresses.map((a) => (
                        <option key={String(a._id)} value={String(a._id)}>
                          {a.label}{a.isDefault ? ' (default)' : ''} — {a.addressLine1}, {a.city}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {/* Name Row */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="checkout-firstName" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      First Name<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-firstName" name="firstName"
                      autoComplete="given-name"
                      value={billingDetails.firstName}
                      onChange={(e) => handleInputChange('firstName', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-lastName" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Last Name<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-lastName" name="lastName"
                      autoComplete="family-name"
                      value={billingDetails.lastName}
                      onChange={(e) => handleInputChange('lastName', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                </div>

                {/* Phone + Email */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="checkout-phone" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Phone Number<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="tel"
                      id="checkout-phone" name="phone"
                      autoComplete="tel"
                      value={billingDetails.phone}
                      onChange={(e) => handleInputChange('phone', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-email" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Email<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="email"
                      id="checkout-email" name="email"
                      autoComplete="email"
                      value={billingDetails.email}
                      onChange={(e) => handleInputChange('email', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                </div>

                {/* Address (additional field) */}
                <div>
                  <label htmlFor="checkout-address" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                    Address<span className="text-red-500">*</span>
                  </label>
                  <input
                    type="text"
                    id="checkout-address" name="address"
                    autoComplete="street-address"
                    value={billingDetails.address}
                    onChange={(e) => handleInputChange('address', e.target.value)}
                    className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                  />
                </div>

                {/* City / State */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="checkout-city" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      City<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-city" name="city"
                      autoComplete="address-level2"
                      value={billingDetails.city}
                      onChange={(e) => handleInputChange('city', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-state" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      State<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-state" name="state"
                      autoComplete="address-level1"
                      value={billingDetails.state}
                      onChange={(e) => handleInputChange('state', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                </div>

                {/* Postal code / Country */}
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="checkout-postalCode" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Postal code<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-postalCode" name="postalCode"
                      inputMode="numeric"
                      autoComplete="postal-code"
                      value={billingDetails.postalCode}
                      onChange={(e) => handleInputChange('postalCode', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                  <div>
                    <label htmlFor="checkout-country" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                      Country<span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      id="checkout-country" name="country"
                      autoComplete="country-name"
                      value={billingDetails.country}
                      onChange={(e) => handleInputChange('country', e.target.value)}
                      className="w-full h-11 px-3 lg:px-4 text-sm lg:text-base border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400"
                    />
                  </div>
                </div>

                {/* Order Notes */}
                <div>
                  <label htmlFor="checkout-orderNotes" className="block text-xs sm:text-sm font-medium text-gray-700 mb-1.5">
                    Order notes (optional)
                  </label>
                  <textarea
                    id="checkout-orderNotes" name="orderNotes"
                    value={billingDetails.orderNotes}
                    onChange={(e) => handleInputChange('orderNotes', e.target.value)}
                    rows={3}
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-[#173326] focus:border-transparent placeholder-gray-400 resize-none text-sm"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Right Column - Order Summary */}
          <div className="nn-order-slip space-y-3 sm:space-y-4 lg:space-y-5 xl:space-y-6">
            <div>
              <h2 className="text-base sm:text-lg lg:text-xl xl:text-2xl font-bold text-black mb-3 sm:mb-4 lg:mb-6">
                Your order
              </h2>
              
              {/* Order Items */}
              <div className="space-y-2 sm:space-y-3 lg:space-y-4 mb-3 sm:mb-4 lg:mb-6">
                {cart?.items.map((item) => (
                  <div key={item._id} className="flex items-center space-x-3 sm:space-x-4">
                    <div className="relative w-12 h-12 sm:w-16 sm:h-16 lg:w-20 lg:h-20 rounded-lg overflow-hidden border border-gray-200 flex-shrink-0">
                      <img onError={handleImageError} loading="lazy"
                        src={item.product.images?.[0] || '/images/placeholder.svg'}
                        alt={item.product.name}
                        className="w-full h-full object-cover"
                      />
                      <span className="absolute -top-1 -right-1 w-4 h-4 sm:w-5 sm:h-5 lg:w-6 lg:h-6 bg-gray-500 text-white text-xs lg:text-sm rounded-full flex items-center justify-center">
                        {item.quantity}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-xs sm:text-sm lg:text-base font-medium text-black truncate">{item.product.name}</p>
                      {(item.selectedColor || item.selectedSize) && (
                        <p className="text-xs text-gray-500">
                          {item.selectedColor && <span>Color: {item.selectedColor}</span>}
                          {item.selectedColor && item.selectedSize && <span> • </span>}
                          {item.selectedSize && <span>Size: {item.selectedSize}</span>}
                        </p>
                      )}
                    </div>
                    <p className="text-xs sm:text-sm lg:text-base font-medium text-black">{formatPrice(item.itemTotal)}</p>
                  </div>
                ))}
              </div>

              {/* Coupon */}
              <div className="py-3 sm:py-4 border-t border-gray-200">
                {appliedCoupon ? (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-green-700 font-medium">Coupon {appliedCoupon.code} applied</span>
                    <button type="button" onClick={removeCoupon} className="text-xs text-red-600 hover:underline">Remove</button>
                  </div>
                ) : (
                  <div className="flex space-x-2">
                    <input
                      type="text"
                      value={couponInput}
                      onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                      placeholder="Coupon code"
                      maxLength={40}
                      className="flex-1 px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-1 focus:ring-red-500"
                    />
                    <button
                      type="button"
                      onClick={applyCoupon}
                      disabled={couponLoading || !couponInput.trim()}
                      className="px-4 py-2 bg-black text-white text-sm rounded-lg disabled:opacity-50"
                    >
                      {couponLoading ? 'Applying…' : 'Apply'}
                    </button>
                  </div>
                )}
                {couponError && <p className="text-xs text-red-600 mt-1">{couponError}</p>}
              </div>

              {/* Totals */}
              {appliedCoupon && (
                <div className="space-y-1 pb-2">
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Subtotal</span>
                    <span>{formatPrice(cartSubtotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm text-green-700">
                    <span>Discount</span>
                    <span>-{formatPrice(couponDiscount)}</span>
                  </div>
                  <div className="flex justify-between text-sm text-gray-600">
                    <span>Shipping</span>
                    <span>{estimatedShipping === 0 ? 'Free' : formatPrice(estimatedShipping)}</span>
                  </div>
                </div>
              )}

              {/* Total */}
              <div className="flex justify-between items-center py-3 sm:py-4 lg:py-5 border-t border-gray-200">
                <span className="text-base sm:text-lg lg:text-xl font-semibold text-black">Total</span>
                <span className="text-base sm:text-lg lg:text-xl font-bold text-black">{formatPrice(estimatedTotal)}</span>
              </div>

              {/* Delivery expectation — unanswered timing questions are a
                  documented checkout-abandonment driver. Matches the window
                  the confirmation email states. */}
              <p className="text-xs sm:text-sm text-gray-500 -mt-1 pb-1">
                Expected delivery within <span className="font-medium text-gray-700">5–7 business days</span> of dispatch.
              </p>

              {/* Payment Methods — COD is independent of the online rail: the
                  admin payment-mode radio only chooses which online gateway is
                  offered. Coupling COD to manual-UPI mode meant switching to
                  Razorpay silently removed cash-on-delivery — and with empty
                  keys that left customers zero ways to pay at all. */}
              <div className="space-y-3 mt-6">
                {paymentMode === 'razorpay' ? (
                  <label className="flex items-center space-x-3 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="razorpay"
                      checked={paymentMethod === 'razorpay'}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-5 h-5 text-red-500 border-gray-300 focus:ring-red-500"
                    />
                    <span className="text-gray-700">Online payment (UPI, cards, net banking)</span>
                    <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">Secure</span>
                  </label>
                ) : (
                  <label className="flex items-center space-x-3 cursor-pointer">
                    <input
                      type="radio"
                      name="paymentMethod"
                      value="upi"
                      checked={paymentMethod === 'upi'}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-5 h-5 text-red-500 border-gray-300 focus:ring-red-500"
                    />
                    <span className="text-gray-700">UPI (Scan & Pay)</span>
                    <span className="text-xs bg-green-100 text-green-700 px-2 py-0.5 rounded-full">Recommended</span>
                  </label>
                )}
                <label className="flex items-center space-x-3 cursor-pointer">
                  <input
                    type="radio"
                    name="paymentMethod"
                    value="cod"
                    checked={paymentMethod === 'cod'}
                    onChange={(e) => setPaymentMethod(e.target.value)}
                    className="w-5 h-5 text-red-500 border-gray-300 focus:ring-red-500"
                  />
                  <span className="text-gray-700">Cash on delivery</span>
                </label>
              </div>

              {/* Privacy Notice */}
              <p className="text-sm lg:text-base text-gray-600 mt-6 lg:mt-8">
                Your personal data will be used to process your order, support your experience throughout this website, and for other purposes described in our{' '}
                <a href="/privacy-policy" className="underline hover:text-black">privacy policy</a>.
              </p>

              {/* Terms Agreement */}
              <div className="flex items-start space-x-3 mt-4 lg:mt-6">
                <input
                  type="checkbox"
                  id="agreeTerms"
                  checked={agreeTerms}
                  onChange={(e) => setAgreeTerms(e.target.checked)}
                  className="w-4 h-4 lg:w-5 lg:h-5 mt-1 text-black border-gray-300 rounded focus:ring-[#173326]"
                />
                <label htmlFor="agreeTerms" className="text-sm lg:text-base text-gray-700">
                  I have read and agree to the website{' '}
                  <a href="/policies#terms" className="underline hover:text-black">terms and conditions</a>
                </label>
              </div>

              {/* Place Order Button */}
              <button
                onClick={handlePlaceOrder}
                disabled={submitting}
                className={`w-full mt-4 sm:mt-6 lg:mt-8 py-2.5 sm:py-3 lg:py-4 px-6 sm:px-8 rounded-lg font-medium text-base sm:text-lg lg:text-xl transition-colors duration-200 ${
                  submitting
                    ? 'bg-gray-400 text-gray-600 cursor-not-allowed'
                    : 'bg-black text-white hover:bg-gray-800'
                }`}
              >
                {submitting ? 'Processing...' : paymentMode === 'razorpay' && paymentMethod !== 'cod' ? 'Pay securely' : 'Place order'}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Success Popup Modal */}
      {showSuccessPopup && orderSuccessData && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <DialogPanel onClose={() => setShowSuccessPopup(false)} label="Order confirmation" className="bg-white rounded-2xl max-w-md w-full p-8 text-center shadow-2xl animate-in zoom-in-95 duration-300">
            {/* Success Icon */}
            <div className="mx-auto flex items-center justify-center h-20 w-20 rounded-full bg-green-100 mb-6">
              <svg className="h-10 w-10 text-green-600" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            
            {/* Title */}
            <h2 className="text-2xl font-bold text-gray-900 mb-2" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
              Order Placed Successfully!
            </h2>
            
            {/* Message */}
            <p className="text-gray-600 mb-2">
              Thank you for your purchase.
            </p>
            <p className="text-gray-600 mb-6">
              A confirmation email has been sent to:
              <br />
              <span className="font-semibold text-black">{orderSuccessData.email}</span>
            </p>

            {/* Email Icon */}
            <div className="flex items-center justify-center space-x-2 text-green-600 mb-6">
              <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
              </svg>
              <span className="text-sm font-medium">Check your email inbox</span>
            </div>

            {/* Order ID */}
            <div className="bg-gray-50 rounded-lg p-4 mb-6">
              <p className="text-sm text-gray-500">Order ID</p>
              <p className="font-mono font-bold text-gray-900">
                #{orderSuccessData.order._id?.slice(-8).toUpperCase() || 'N/A'}
              </p>
            </div>

            {/* Auto redirect - no buttons needed */}
          </DialogPanel>
        </div>
      )}
    </div>
  );
};

export default CheckoutPage;
