const { rateLimit } = require('express-rate-limit');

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
  legacyHeaders: false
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
  legacyHeaders: false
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
  legacyHeaders: false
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
  legacyHeaders: false
});

const orderLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, // 1 hour
  max: 20, // 20 orders per hour
  message: {
    success: false,
    message: 'Too many orders placed, please try again later'
  },
  standardHeaders: true,
  legacyHeaders: false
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
  legacyHeaders: false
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
  legacyHeaders: false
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
  legacyHeaders: false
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
  legacyHeaders: false
});

module.exports = {
  apiLimiter,
  authLimiter,
  passwordResetLimiter,
  otpLimiter,
  contactLimiter,
  orderLimiter,
  guestRecoveryLimiter,
  paymentLimiter,
  reviewLimiter,
  searchLimiter,
  createAccountLimiter
};
