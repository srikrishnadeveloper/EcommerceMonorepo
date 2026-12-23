import React, { useEffect, useState } from 'react'
import RouteSeo from './components/RouteSeo'
import { BrowserRouter as Router, Routes, Route, useNavigate, useLocation } from 'react-router-dom'
import Toast from './components/Toast'
import AnnouncementBar from './components/AnnouncementBar.tsx'
import ApiDegradationBanner from './components/ApiDegradationBanner.tsx'
import { startApiHealthMonitoring } from './services/apiHealth'
import Navbar from './components/Navbar.tsx'
import HeroCarousel from './components/HeroCarousel.tsx'
const ServiceFeaturesSection = React.lazy(() => import('./components/ServiceFeaturesSection.tsx'));
const HotDealsSection = React.lazy(() => import('./components/HotDealsSection.tsx'));
const BestsellersSection = React.lazy(() => import('./components/BestsellersSection.tsx'));
const TwoBoxSection = React.lazy(() => import('./components/TwoBoxSection.tsx'));
const TestimonialSection = React.lazy(() => import('./components/TestimonialSection.tsx'));
import Footer from './components/Footer.tsx'
import WhatsAppSupportButton from './components/WhatsAppSupportButton'
const ContactUs = React.lazy(() => import('./components/ContactUs.tsx'));
const AboutUs = React.lazy(() => import('./components/AboutUs.tsx'));
const FAQPage = React.lazy(() => import('./components/FAQPage.tsx'));
const ProductListingPage = React.lazy(() => import('./components/ProductListingPage.tsx'));
const ProductDetailPage = React.lazy(() => import('./components/ProductDetailPage.tsx'));
const WishlistPage = React.lazy(() => import('./pages/WishlistPage'));
const AccountPage = React.lazy(() => import('./components/AccountPage'));
const CartPage = React.lazy(() => import('./pages/CartPage'));
const CheckoutPage = React.lazy(() => import('./pages/CheckoutPage'));
const UPIPaymentPage = React.lazy(() => import('./pages/UPIPaymentPage'));
const OrderConfirmationPage = React.lazy(() => import('./pages/OrderConfirmationPage'));
const OrderTracking = React.lazy(() => import('./components/OrderTracking'));
const OrderTrackingLookupPage = React.lazy(() => import('./pages/OrderTrackingLookupPage'));
const OrderHistoryPage = React.lazy(() => import('./pages/OrderHistoryPage'));
const LoginPage = React.lazy(() => import('./pages/LoginPage'));
const SignupPage = React.lazy(() => import('./pages/SignupPage'));
const LogoutPage = React.lazy(() => import('./pages/LogoutPage'));
const ResetPasswordPage = React.lazy(() => import('./pages/ResetPasswordPage'));
const PoliciesPage = React.lazy(() => import('./pages/PoliciesPage'));
const NotFoundPage = React.lazy(() => import('./pages/NotFoundPage'));
import './App.css'
import { useFavicon } from './hooks/useFavicon'

// Scroll to top component - scrolls to top on route change
const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();

  useEffect(() => {
    startApiHealthMonitoring();
    window.scrollTo({
      top: 0,
      left: 0,
      behavior: 'instant'
    });
  }, [pathname]);

  return null;
};

// Home page component
const HomePage: React.FC = () => (
  <>
    {/* The carousel renders its slide headings as h2 (there are several, and
        only one should ever be the page's primary heading), so the homepage
        otherwise had no h1 at all — a real accessibility/SEO defect pinned by
        the comprehensive e2e suite. This visually-hidden h1 supplies the
        document's primary heading without altering the design. */}
    <h1 className="sr-only">NutriNuts — premium dry fruits, honestly sourced</h1>
    <HeroCarousel />
    <React.Suspense fallback={null}>
      <ServiceFeaturesSection />
      <HotDealsSection />
      <BestsellersSection />
      <TwoBoxSection />
      <TestimonialSection />
    </React.Suspense>
  </>
);

const App: React.FC = () => {
  const [announcementHeight, setAnnouncementHeight] = useState<number>(0);
  const [cartLimitToast, setCartLimitToast] = useState<{ message: string; isVisible: boolean }>({ message: '', isVisible: false });

  // Load favicon from site config
  useFavicon();

  // Listen for cart limit exceeded events from cartService
  useEffect(() => {
    const handler = (e: Event) => {
      const msg = (e as CustomEvent).detail?.message || 'Cart limit of ₹2,000 reached.';
      setCartLimitToast({ message: msg, isVisible: true });
    };
    window.addEventListener('cart:limit-exceeded', handler);
    return () => window.removeEventListener('cart:limit-exceeded', handler);
  }, []);

  // Adjust layout padding based on AnnouncementBar height
  useEffect(() => {
    const handler = (e: Event) => {
      const custom = e as CustomEvent<number>;
      const h = typeof custom.detail === 'number' ? custom.detail : 0;
      setAnnouncementHeight(h);
    };
    window.addEventListener('announcementbar:height', handler as EventListener);
    return () => window.removeEventListener('announcementbar:height', handler as EventListener);
  }, []);

  return (
    <Router>
      <ScrollToTop />
      <RouteSeo />
      <div className="min-h-screen bg-white">
        <a href="#main-content" className="skip-to-content">Skip to main content</a>
        <AnnouncementBar />
        <ApiDegradationBanner />
        <Navbar />
        <main id="main-content" tabIndex={-1}>
        <React.Suspense fallback={<div className="min-h-[40vh] flex items-center justify-center text-gray-500">Loading…</div>}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/contact" element={<ContactUs />} />
          <Route path="/about" element={<AboutUs />} />
          <Route path="/home" element={<HomePage />} />
          <Route path="/faq" element={<FAQPage />} />
          <Route path="/products" element={<ProductListingPage />} />
          <Route path="/product/:id" element={<ProductDetailPage />} />
          <Route path="/shop" element={<ProductListingPage />} />
          <Route path="/wishlist" element={<WishlistPage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/checkout" element={<CheckoutPage />} />
          <Route path="/upi-payment" element={<UPIPaymentPage />} />
          <Route path="/order-confirmation" element={<OrderConfirmationPage />} />
          <Route path="/order-tracking" element={<OrderTrackingLookupPage />} />
          <Route path="/order-tracking/:orderId" element={<OrderTracking />} />
          <Route path="/orders" element={<OrderHistoryPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/signup" element={<SignupPage />} />
          <Route path="/logout" element={<LogoutPage />} />
          <Route path="/reset-password/:token" element={<ResetPasswordPage />} />
          <Route path="/policies" element={<PoliciesPage />} />
          {/* Policy pages */}
          <Route path="/refund-policy" element={<PoliciesPage />} />
          <Route path="/terms-conditions" element={<PoliciesPage />} />
          <Route path="/privacy-policy" element={<PoliciesPage />} />
          {/* Catch-all route for 404 */}
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </React.Suspense>
        </main>
        <Footer />
        <WhatsAppSupportButton />
      </div>
      <Toast
        message={cartLimitToast.message}
        type="error"
        isVisible={cartLimitToast.isVisible}
        onClose={() => setCartLimitToast(prev => ({ ...prev, isVisible: false }))}
      />
    </Router>
  )
}

export default App
