const { rateLimit, ipKeyGenerator } = require('express-rate-limit');

// Behind the Vercel same-origin proxy (vercel.json rewrites) every request
// arrives from Vercel's egress IPs, so a naive req.ip buckets ALL shoppers into
// a handful of shared rate-limit identities — login, checkout and contact would
// 429 globally once real traffic arrives, and the per-IP brute-force caps become
// one shared cap. Vercel writes the original client IP into
// x-vercel-forwarded-for (its edge overrides client spoofing). We honor that
// header only when the x-forwarded-for chain shows the request really travelled
// through a proxy hop (length >= 2); direct-to-Render traffic keeps standard
// behavior so a direct attacker cannot rotate identities by spoofing the vercel
// header on its own.
const resolveClientIp = (req) => {
  const xff = String(req.headers['x-forwarded-for'] || '')
    .split(',').map((part) => part.trim()).filter(Boolean);
  const vercelClient = String(req.headers['x-vercel-forwarded-for'] || '').split(',')[0].trim();
  if (vercelClient && xff.length >= 2) return vercelClient;
  return req.ip;
};

const proxiedKeyGenerator = (req) => ipKeyGenerator(resolveClientIp(req));

/**
 * Rate Limiting Middleware
 * Prevents brute force attacks and API abuse
 */

// General API rate limiter
// In development we relax the limits to avoid blocking local development
const defaultWindowMs = 15 * 60 * 1000; // 15 minutes
let defaultMax = 100; // default production-ish limit
if (process.env.NODE_ENV === 'development') {
  // allow a much higher limit in dev to avoid accidental 429 spam during local testing
  defaultMax = 2000;
}
// Allow override via environment variable for CI or advanced setups
if (process.env.API_RATE_LIMIT_MAX) {
  const parsed = parseInt(process.env.API_RATE_LIMIT_MAX, 10);
  if (!Number.isNaN(parsed) && parsed > 0) defaultMax = parsed;
}

const apiLimiter = rateLimit({
  windowMs: defaultWindowMs,
  max: defaultMax,
  message: {
    success: false,
    message: 'Too many requests, please try again after some time'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator,
  // Reads dominate storefront traffic: a single page view fires half a dozen
  // GETs, and mobile carriers put thousands of shoppers behind one NAT IP, so
  // a flat per-IP cap either blocks real customers or is useless. Reads do not
  // consume quota — the catalog is public anyway — while mutations (checkout,
  // cart writes, reviews) stay strictly capped per IP.
  skip: (req) => ['GET', 'HEAD', 'OPTIONS'].includes(req.method)
});

// Strict limiter for auth endpoints (login, signup, forgot password)
const authLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 attempts per hour
  message: {
    success: false,
    message: 'Too many authentication attempts, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator,
  skipSuccessfulRequests: true // Don't count successful requests
});

// Strict limiter for password reset
const passwordResetLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 3, // 3 attempts per hour
  message: {
    success: false,
    message: 'Too many password reset attempts, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});


// OTPs cost money/inbox noise and can be used for user enumeration or spam.
// Unlike authLimiter, successful sends must count toward the quota.
const otpLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: {
    success: false,
    message: 'Too many OTP requests, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});


// Public contact forms are database-write spam targets.
const contactLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  message: {
    success: false,
    message: 'Too many contact inquiries, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Limiter for back-in-stock signups. Deliberately separate from the contact
// limiter: sharing a budget meant a shopper who sent a contact message could
// burn the signup quota, and the failure copy named the wrong feature.
const backInStockLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  message: {
    success: false,
    message: 'Too many notification signups, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// One-click marketing unsubscribe. The HMAC token is unforgeable, so write
// abuse is impossible without a real recipient's link — the tight signup
// budget would only false-positive real users. Mobile carriers NAT thousands
// of subscribers behind one public IP, and a campaign blast concentrates
// their clicks into minutes: 10/hour per IP meant carrier users simply could
// not unsubscribe, which is both a user harm and a bulk-sender compliance
// failure (Gmail/Yahoo require functioning one-click unsubscribe).
const unsubscribeLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 300,
  message: {
    success: false,
    message: 'Too many requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Coupon validation sits on the shopping path: customers typo codes, retry,
// and compare several coupons in one session. Sharing the 5/hour contact-form
// budget meant a handful of carrier-NAT shoppers (thousands of users behind
// one mobile IP) could burn the budget and block coupon entry for everyone
// else on that carrier — a storefront-visible breakage of a revenue feature.
// Validation is read-only (the atomic redemption at order creation is the
// enforcer), so the abuse surface is enumeration, which a moderate budget
// still frustrates.
const couponValidateLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 60,
  message: {
    success: false,
    message: 'Too many coupon attempts, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Limiter for order creation
// Guest order recovery emails cost real money per send and the endpoint is
// public by design — keep the quota tight so it cannot become a mail bomb.
const guestRecoveryLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5,
  message: {
    success: false,
    message: 'Too many recovery attempts, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

const orderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // 20 orders per hour
  message: {
    success: false,
    message: 'Too many orders placed, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});


// Payment endpoints can create upstream Razorpay orders or transition orders.
// Keep them below the broad API quota while allowing legitimate retries.
const paymentLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  message: {
    success: false,
    message: 'Too many payment requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Limiter for reviews
const reviewLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 10, // 10 reviews per hour
  message: {
    success: false,
    message: 'Too many reviews submitted, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Limiter for search/heavy queries
const searchLimiter = rateLimit({
  windowMs: 1 * 60 * 1000, // 1 minute
  max: 30, // 30 searches per minute
  message: {
    success: false,
    message: 'Too many search requests, please slow down'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Create account limiter (stricter)
const createAccountLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 5, // 5 account creations per hour per IP
  message: {
    success: false,
    message: 'Too many accounts created from this IP, please try again after an hour'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

// Client-error telemetry intake. Crashes are rare per session, but a crash
// LOOP (broken page reloading itself) can fire many reports from one browser,
// and the endpoint is a public database write — the budget absorbs real crash
// volume while capping abuse. Dedupe-by-hash in the controller means repeated
// identical crashes cost one row regardless, so even a moderate budget leak
// cannot flood storage.
const clientErrorLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 40,
  message: {
    success: false,
    message: 'Too many requests, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: proxiedKeyGenerator
});

module.exports = {
  resolveClientIp,
  apiLimiter,
  authLimiter,
  passwordResetLimiter,
  otpLimiter,
  contactLimiter,
  backInStockLimiter,
  unsubscribeLimiter,
  couponValidateLimiter,
  orderLimiter,
  guestRecoveryLimiter,
  paymentLimiter,
  reviewLimiter,
  searchLimiter,
  createAccountLimiter,
  clientErrorLimiter
};
