import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';

const SITE = 'NutriNuts';

const TITLES = {
  '/': `${SITE} — Premium Dry Fruits`,
  '/home': `${SITE} — Premium Dry Fruits`,
  '/products': `Shop Premium Dry Fruits & Nuts — ${SITE}`,
  '/shop': `Shop Premium Dry Fruits & Nuts — ${SITE}`,
  '/contact': `Contact Us — ${SITE}`,
  '/about': `About Us — ${SITE}`,
  '/faq': `Frequently Asked Questions — ${SITE}`,
  '/wishlist': `Your Wishlist — ${SITE}`,
  '/cart': `Your Cart — ${SITE}`,
  '/checkout': `Checkout — ${SITE}`,
  '/upi-payment': `UPI Payment — ${SITE}`,
  '/order-confirmation': `Order Confirmation — ${SITE}`,
  '/orders': `Your Orders — ${SITE}`,
  '/account': `My Account — ${SITE}`,
  '/login': `Sign In — ${SITE}`,
  '/signup': `Create Account — ${SITE}`,
  '/logout': `Sign Out — ${SITE}`,
  '/policies': `Policies — ${SITE}`,
  '/refund-policy': `Refund Policy — ${SITE}`,
  '/terms-conditions': `Terms & Conditions — ${SITE}`,
  '/privacy-policy': `Privacy Policy — ${SITE}`,
};

/** Keeps the document title in sync with the current route. Product detail
 *  pages override this with the product name once loaded. */
export default function RouteSeo() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname.startsWith('/product/')) {
      document.title = `Product — ${SITE}`;
      return;
    }
    if (pathname.startsWith('/reset-password')) {
      document.title = `Reset Password — ${SITE}`;
      return;
    }
    if (pathname === '/order-tracking' || pathname.startsWith('/order-tracking/')) {
      document.title = `Track Your Order — ${SITE}`;
      return;
    }
    document.title = TITLES[pathname] || `Page Not Found — ${SITE}`;
  }, [pathname]);
  return null;
}
