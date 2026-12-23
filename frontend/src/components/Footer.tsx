import React, { useState, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useSiteConfig } from '../hooks/useSiteConfig';

const Footer = () => {
  const [email, setEmail] = useState('');
  const [isSubscribing, setIsSubscribing] = useState(false);
  const [subscribeSuccess, setSubscribeSuccess] = useState(false);
  const [subscribeMessage, setSubscribeMessage] = useState('');

  // Use the shared consolidated config read; independent direct fetches turn
  // one page view into a burst of duplicate public-config API requests.
  const { data: siteConfig, loading: configLoading, error: configError } = useSiteConfig();
  const activeConfig = siteConfig || {};

  // Use default values if data is not loaded yet
  const configData = activeConfig;
  // Merge partial owner config OVER the defaults instead of replacing them:
  // the most common owner edit — customizing only the copyright — previously
  // wiped the entire link structure (Company/Support sections) because the
  // mere presence of a footer key discarded every default. Owner-supplied
  // keys win; absent keys fall through to defaults.
  const defaultFooter = {
    copyright: `© ${new Date().getFullYear()} NutriNuts. All Rights Reserved.`,
    getDirectionText: 'Get Direction',
    getDirectionLink: '',
    newsletter: {
      title: 'Join Our Newsletter',
      description: 'Get exclusive deals and updates straight to your inbox.',
      placeholder: 'Enter your email',
      buttonText: 'Subscribe'
    },
    socialMedia: {
      // Empty urls mean unconfigured — the render gate hides them entirely
      // rather than faking a social presence with dead '#' links.
      youtube: { url: '', enabled: true },
      facebook: { url: '', enabled: true },
      instagram: { url: '', enabled: true },
      telegram: { url: '', enabled: true }
    },
    sections: [
      {
        title: 'Company',
        links: [
          { name: 'About Us', link: '/about' },
          { name: 'Shop', link: '/shop' },
          { name: 'Contact Us', link: '/contact' }
        ]
      },
      {
        title: 'Support',
        links: [
          { name: 'FAQ', link: '/faq' },
          { name: 'My Orders', link: '/orders' },
          { name: 'Policies', link: '/policies' }
        ]
      }
    ]
  };
  const ownerFooter = configData.footer || {};
  const footerData = {
    ...defaultFooter,
    ...ownerFooter,
    // nested objects merge key-by-key so a partial newsletter or socialMedia
    // override doesn't wipe the rest of the block either
    newsletter: { ...defaultFooter.newsletter, ...(ownerFooter.newsletter || {}) },
    socialMedia: { ...defaultFooter.socialMedia, ...(ownerFooter.socialMedia || {}) },
    sections: Array.isArray(ownerFooter.sections) && ownerFooter.sections.length
      ? ownerFooter.sections
      : defaultFooter.sections,
  };

  // Synchronous double-submit latch — `isSubscribing` is useState, which
  // flushes asynchronously; rapid double-clicks both pass the state check.
  const subscribingRef = useRef(false);

  const handleSubscribe = async (e) => {
    e.preventDefault();
    
    if (!email || isSubscribing) return;
    if (subscribingRef.current) return;
    subscribingRef.current = true;
    
    setIsSubscribing(true);
    setSubscribeSuccess(false);
    setSubscribeMessage('');
    
    // Real subscription — the old handler faked success with a timer while
    // the email went nowhere. Failure now says so honestly.
    try {
      const base = import.meta.env.VITE_API_BASE_URL || '/api';
      const response = await fetch(`${base}/newsletter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await response.json().catch(() => ({}));
      if (response.ok && data.success) {
        setSubscribeSuccess(true);
        setSubscribeMessage(data.message || 'Thank you for subscribing!');
        setEmail('');
      } else {
        setSubscribeSuccess(false);
        setSubscribeMessage(data.message || 'Subscription failed — please try again in a moment.');
      }
    } catch (_) {
      setSubscribeSuccess(false);
      setSubscribeMessage('Could not reach the server — please try again in a moment.');
    } finally {
      subscribingRef.current = false;
      setIsSubscribing(false);
    }

    // Clear the message after a few seconds either way
    setTimeout(() => {
      setSubscribeSuccess(false);
      setSubscribeMessage('');
    }, 6000);
  };

  // While config loads render nothing — the footer is below the fold, and a
  // one-line "Loading footer data..." placeholder is visual noise on cold starts.
  if (configLoading) {
    return null;
  }

  // Config fetch failed and no cached footer is available: shoppers should never
  // see a diagnostic message. Render a minimal static footer with the standard
  // pages — those routes are part of the app regardless of backend config.
  if (configError && !activeConfig.footer) {
    return (
      <footer className="bg-white border-t border-gray-100 py-8 px-4 sm:px-6 lg:px-8">
        <div className="max-w-[1600px] mx-auto flex flex-col items-center gap-4">
          <nav aria-label="Footer" className="flex flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-gray-700">
            <a href="/products" className="hover:text-black py-1">Shop</a>
            <a href="/about" className="hover:text-black py-1">About Us</a>
            <a href="/contact" className="hover:text-black py-1">Contact</a>
            <a href="/faq" className="hover:text-black py-1">FAQ</a>
            <a href="/policies" className="hover:text-black py-1">Policies</a>
            <a href="/order-tracking" className="hover:text-black py-1">Track Order</a>
          </nav>
          <p className="text-xs text-gray-500">&copy; {new Date().getFullYear()} NutriNuts. All rights reserved.</p>
        </div>
      </footer>
    );
  }

  return (
    <footer className="bg-white border-t border-gray-100 py-6 sm:py-8 md:py-10 lg:py-12 xl:py-16 px-3 sm:px-4 md:px-6 lg:px-8 xl:px-12" style={{ fontFamily: "'Albert Sans', sans-serif" }}>
      <div className="max-w-[1600px] mx-auto">
        {/* Newsletter signup — real subscriptions wired to /api/newsletter.
            The form previously existed only as dead handler code with no UI,
            and the handler itself faked success with a timer. */}
        <div className="mb-8 sm:mb-10 md:mb-12 rounded-lg border border-gray-200 bg-gray-50 px-4 sm:px-6 py-5 sm:py-6">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
            <div>
              <p className="text-black font-semibold text-base sm:text-lg">{footerData.newsletter?.title || 'Join Our Newsletter'}</p>
              <p className="text-gray-600 text-sm mt-1">{footerData.newsletter?.description || 'Get exclusive deals and updates straight to your inbox.'}</p>
            </div>
            <form onSubmit={handleSubscribe} className="flex w-full md:w-auto gap-2">
              <label htmlFor="footer-newsletter-email" className="sr-only">Email address</label>
              <input
                id="footer-newsletter-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={footerData.newsletter?.placeholder || 'Enter your email'}
                className="flex-1 min-w-0 md:w-64 rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-black focus:outline-none"
              />
              <button
                type="submit"
                disabled={isSubscribing}
                className="rounded-md bg-black px-4 py-2 text-sm text-white hover:bg-gray-800 disabled:opacity-50 transition-colors"
              >
                {isSubscribing ? 'Subscribing…' : (footerData.newsletter?.buttonText || 'Subscribe')}
              </button>
            </form>
          </div>
          {subscribeMessage ? (
            <p className={`mt-3 text-sm ${subscribeSuccess ? 'text-green-700' : 'text-red-600'}`} role="status">
              {subscribeMessage}
            </p>
          ) : null}
        </div>

        {/* Top Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-4 gap-6 sm:gap-8 md:gap-8 lg:gap-8 xl:gap-12 mb-6 sm:mb-8 md:mb-10">
          {/* First Column - Logo and Social Media */}
          <div className="flex flex-col sm:col-span-1 lg:col-span-1">
            {/* Logo */}
            <div className="mb-4 sm:mb-5 md:mb-6">
              <img loading="lazy"
                src={configData.branding?.logo?.url || configData.branding?.logo?.light || configData.branding?.logoUrl || '/nutrinuts-logo.svg'}
                alt={configData.branding?.logo?.alt || 'NutriNuts logo'}
                className="h-4 sm:h-5 md:h-6 lg:h-6 xl:h-7 w-auto"
              />
            </div>
            


            {/* Get Direction Link */}
            {footerData.getDirectionLink && (
            <a
              href={footerData.getDirectionLink}
              target="_blank"
              rel="noopener noreferrer"
              className="text-xs sm:text-sm md:text-base lg:text-base text-black underline hover:no-underline mb-4 sm:mb-5 md:mb-6 inline-block transition-colors hover:text-gray-700"
            >
              {footerData.getDirectionText || 'Get Directions'}
            </a>
            )}
            
            {/* Social Media Icons */}
            <div className="flex gap-2 sm:gap-3 md:gap-4 flex-wrap">
              {/* YouTube */}
              {footerData.socialMedia?.youtube?.url && footerData.socialMedia?.youtube?.enabled !== false && (
                <a
                  href={footerData.socialMedia?.youtube?.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="YouTube"
                  className="w-8 h-8 sm:w-9 sm:h-9 lg:w-10 lg:h-10 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-50 hover:border-gray-400 transition-all duration-200"
                >
                  <svg className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"/>
                  </svg>
                </a>
              )}

              {/* Facebook */}
              {footerData.socialMedia?.facebook?.url && footerData.socialMedia?.facebook?.enabled !== false && (
                <a
                  href={footerData.socialMedia?.facebook?.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Facebook"
                  className="w-8 h-8 sm:w-9 sm:h-9 lg:w-10 lg:h-10 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-50 hover:border-gray-400 transition-all duration-200"
                >
                  <svg className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
                  </svg>
                </a>
              )}

              {/* Instagram */}
              {footerData.socialMedia?.instagram?.url && footerData.socialMedia?.instagram?.enabled !== false && (
                <a
                  href={footerData.socialMedia?.instagram?.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Instagram"
                  className="w-8 h-8 sm:w-9 sm:h-9 lg:w-10 lg:h-10 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-50 transition-colors"
                >
                  <svg className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M12 2.163c3.204 0 3.584.012 4.85.07 3.252.148 4.771 1.691 4.919 4.919.058 1.265.069 1.645.069 4.849 0 3.205-.012 3.584-.069 4.849-.149 3.225-1.664 4.771-4.919 4.919-1.266.058-1.644.07-4.85.07-3.204 0-3.584-.012-4.849-.07-3.26-.149-4.771-1.699-4.919-4.92-.058-1.265-.07-1.644-.07-4.849 0-3.204.013-3.583.07-4.849.149-3.227 1.664-4.771 4.919-4.919 1.266-.057 1.645-.069 4.849-.069zm0-2.163c-3.259 0-3.667.014-4.947.072-4.358.2-6.78 2.618-6.98 6.98-.059 1.281-.073 1.689-.073 4.948 0 3.259.014 3.668.072 4.948.2 4.358 2.618 6.78 6.98 6.98 1.281.058 1.689.072 4.948.072 3.259 0 3.668-.014 4.948-.072 4.354-.2 6.782-2.618 6.979-6.98.059-1.28.073-1.689.073-4.948 0-3.259-.014-3.667-.072-4.947-.196-4.354-2.617-6.78-6.979-6.98-1.281-.059-1.69-.073-4.949-.073zm0 5.838c-3.403 0-6.162 2.759-6.162 6.162s2.759 6.163 6.162 6.163 6.162-2.759 6.162-6.163c0-3.403-2.759-6.162-6.162-6.162zm0 10.162c-2.209 0-4-1.79-4-4 0-2.209 1.791-4 4-4s4 1.791 4 4c0 2.21-1.791 4-4 4zm6.406-11.845c-.796 0-1.441.645-1.441 1.44s.645 1.44 1.441 1.44c.795 0 1.439-.645 1.439-1.44s-.644-1.44-1.439-1.44z"/>
                  </svg>
                </a>
              )}

              {/* Telegram */}
              {footerData.socialMedia?.telegram?.url && footerData.socialMedia?.telegram?.enabled !== false && (
                <a
                  href={footerData.socialMedia?.telegram?.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Telegram"
                  className="w-8 h-8 sm:w-9 sm:h-9 lg:w-10 lg:h-10 rounded-full border border-gray-300 flex items-center justify-center hover:bg-gray-50 transition-colors"
                >
                  <svg className="w-4 h-4 sm:w-5 sm:h-5 text-gray-600" fill="currentColor" viewBox="0 0 24 24">
                    <path d="M11.944 0A12 12 0 0 0 0 12a12 12 0 0 0 12 12 12 12 0 0 0 12-12A12 12 0 0 0 12 0a12 12 0 0 0-.056 0zm4.962 7.224c.1-.002.321.023.465.14a.506.506 0 0 1 .171.325c.016.093.036.306.02.472-.18 1.898-.962 6.502-1.36 8.627-.168.9-.499 1.201-.82 1.23-.696.065-1.225-.46-1.9-.902-1.056-.693-1.653-1.124-2.678-1.8-1.185-.78-.417-1.21.258-1.91.177-.184 3.247-2.977 3.307-3.23.007-.032.014-.15-.056-.212s-.174-.041-.249-.024c-.106.024-1.793 1.14-5.061 3.345-.48.33-.913.49-1.302.48-.428-.008-1.252-.241-1.865-.44-.752-.245-1.349-.374-1.297-.789.027-.216.325-.437.893-.663 3.498-1.524 5.83-2.529 6.998-3.014 3.332-1.386 4.025-1.627 4.476-1.635z"/>
                  </svg>
                </a>
              )}
            </div>
          </div>
          
          {/* Dynamic Footer Sections */}
          {footerData.sections?.map((section, index) => (
            <div key={index} className="flex flex-col">
              <h2 className="text-sm sm:text-base md:text-lg lg:text-lg xl:text-xl font-semibold text-black mb-2 sm:mb-3 md:mb-4">
                {section.title}
              </h2>
              <div className="flex flex-col gap-1.5 sm:gap-2">
                {section.links.map((link, linkIndex) => (
                  <Link
                    key={linkIndex}
                    to={link.link}
                    className="text-xs sm:text-sm md:text-base lg:text-base text-black hover:text-gray-700 hover:underline transition-colors duration-200 py-1"
                  >
                    {link.name}
                  </Link>
                ))}
              </div>
            </div>
          ))}

          {/* Policy Links Section - Visible on all screen sizes */}
          <div className="flex flex-col sm:col-span-2 lg:col-span-1">
            <h2 className="text-sm sm:text-base md:text-lg lg:text-lg xl:text-xl font-semibold text-black mb-2 sm:mb-3 md:mb-4">
              Policies
            </h2>
            <div className="flex flex-col gap-1.5 sm:gap-2">
              <Link
                to="/policies#privacy"
                className="text-xs sm:text-sm md:text-base lg:text-base text-black hover:text-gray-700 hover:underline transition-colors duration-200 py-1"
              >
                Privacy Policy
              </Link>
              <Link
                to="/policies#terms"
                className="text-xs sm:text-sm md:text-base lg:text-base text-black hover:text-gray-700 hover:underline transition-colors duration-200 py-1"
              >
                Terms & Conditions
              </Link>
              <Link
                to="/policies#refund"
                className="text-xs sm:text-sm md:text-base lg:text-base text-black hover:text-gray-700 hover:underline transition-colors duration-200 py-1"
              >
                Refund Policy
              </Link>
            </div>
          </div>
        </div>
        
        {/* Divider */}
        <div className="w-full h-px bg-gray-200 my-3 sm:my-4 md:my-4"></div>
        
        {/* Bottom Bar */}
        <div className="flex justify-center items-center">
          {/* Copyright */}
          <p className="text-xs sm:text-sm md:text-base lg:text-base text-gray-600">
            {footerData.copyright || `© ${new Date().getFullYear()} All rights reserved.`}
          </p>
        </div>
      </div>
    </footer>
  );
};

export default Footer;
