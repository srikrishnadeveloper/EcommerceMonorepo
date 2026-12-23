// Trigger restart for database migration - brand new Atlas cluster
const mongoose = require('mongoose');
const dotenv = require('dotenv');
dotenv.config({ path: './config.env' });

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  console.error('JWT_SECRET must be set to at least 32 characters before starting the server.');
  process.exit(1);
}

const express = require('express');
const compression = require('compression');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const helmet = require('helmet');
const AppError = require('./src/utils/appError');
const globalErrorHandler = require('./src/controllers/errorController');
const { releaseStaleOrderReservations } = require('./src/utils/orderInventory');
const { resumeInterruptedCampaigns } = require('./src/utils/emailCampaignProcessor');
const { apiLimiter, authLimiter, createAccountLimiter, passwordResetLimiter, otpLimiter, contactLimiter, backInStockLimiter, unsubscribeLimiter, couponValidateLimiter, orderLimiter, guestRecoveryLimiter, paymentLimiter, reviewLimiter, searchLimiter, clientErrorLimiter } = require('./src/middleware/rateLimiter');
const mongoSanitize = require('./src/middleware/mongoSanitize');

const app = express();

// Trust proxy (required for rate limiting behind Render's load balancer)
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Security middleware
app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" }
}));

// CORS configuration
const isPrivateNetworkOrigin = (origin) => {
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname;

    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.startsWith('192.168.')) return true;
    if (host.startsWith('10.')) return true;

    const match = host.match(/^172\.(\d+)\./);
    if (match) {
      const secondOctet = Number(match[1]);
      if (secondOctet >= 16 && secondOctet <= 31) return true;
    }

    return false;
  } catch {
    return false;
  }
};

const normalizeOrigin = (value) => {
  if (!value) return '';
  return String(value).trim().replace(/\/$/, '');
};

const productionOrigins = [
  process.env.FRONTEND_URL,
  process.env.ADMIN_FRONTEND_URL,
  // Current canonical frontends — without these hardcoded, the hardened
  // allowlist would CORS-block the live admin panel the moment it deploys
  // (the old wide-open backend masks this today by reflecting every origin).
  'https://nutrinuts-store-tan.vercel.app',
  'https://nutrinuts-admin-hub.vercel.app',
  'https://frontend-three-eta-33.vercel.app',
  'https://adminfrontend-pi-rosy.vercel.app'
];

const developmentOrigins = [
  'http://localhost:5173',
  'http://localhost:5177',
  'http://localhost:5178',
  'http://localhost:5174',
  'http://localhost:8090',
  'http://localhost:8091'
];

const fallbackOrigins = [
  ...productionOrigins,
  ...(process.env.NODE_ENV === 'production' ? [] : developmentOrigins)
].map(normalizeOrigin).filter(Boolean);

const envOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map(normalizeOrigin)
  .filter(Boolean);

const allowedOrigins = new Set([...fallbackOrigins, ...envOrigins]);

app.use(cors((req, resCallback) => {
  resCallback(null, {
    origin: function(origin, callback) {
      // Allow requests with no origin (mobile apps, curl, etc)
      if (!origin) return callback(null, true);

      const normalizedOrigin = normalizeOrigin(origin);

      // A single-process deployment serves the API and frontend from the same
      // origin. Browser fetch calls can still carry an Origin header, so treat
      // the request's own host as allowed without adding deployment-specific
      // domains to the CORS allowlist.
      try {
        if (new URL(normalizedOrigin).host === req.headers.host) {
          return callback(null, true);
        }
      } catch {
        // Fall through to the configured allowlist.
      }

      if (process.env.NODE_ENV !== 'production' && isPrivateNetworkOrigin(origin)) {
        return callback(null, true);
      }

      if (allowedOrigins.has(normalizedOrigin)) {
        callback(null, true);
      } else {
        // A 403 AppError, not a bare Error: the error is deliberate server-side
        // enforcement (browsers alone can't be trusted to block credentialed
        // requests), but it is not a server fault — a 500 miscounts every
        // internet scanner and misconfigured integration as an incident.
        callback(new AppError('Origin not allowed', 403));
      }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization']
  });
}));
app.use('/api/payments/razorpay/webhook', express.raw({ type: 'application/json', limit: process.env.JSON_BODY_LIMIT || '1mb' }));
app.use(compression());
app.use(express.json({ limit: process.env.JSON_BODY_LIMIT || '1mb' }));
// Malformed JSON must be a 400, not a 500: body-parser throws a SyntaxError
// with type 'entity.parse.failed', and without this handler it falls into the
// generic error middleware as 'Something went very wrong!' — noise in the
// logs and a wrong signal to the client.
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ success: false, message: 'Malformed JSON body' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ success: false, message: 'Request body too large' });
  }
  next(err);
});
app.use(mongoSanitize);

// Apply general API rate limiting, but keep admin login and stats paths unblocked.
app.use('/api/', (req, res, next) => {
  if (req.path === '/admin-auth/login') return next();
  if (req.path.startsWith('/products/stats')) return next();
  if (req.path.startsWith('/analytics')) return next();
  return apiLimiter(req, res, next);
});

// Sleeping-service floor: on Render's free tier the process suspends and every
// setInterval simply stops existing, so cron-style automations silently skip
// quiet hours. Any inbound request proves the process is awake — fire overdue
// sweepers off the back of it (non-blocking, reentrancy-guarded).
app.use('/api/', require('./src/utils/opportunisticSweep').opportunisticSweepMiddleware);

// Lightweight health endpoint for readiness/liveness checks. The version
// fields make deploys externally verifiable — without them there is no way
// to tell whether a redeploy actually landed new code. Render injects
// RENDER_GIT_COMMIT automatically; local dev falls back to the npm version.
app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    message: 'OK',
    version: require('./package.json').version,
    commit: process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || undefined,
    uptimeSeconds: Math.round(process.uptime()),
  });
});


// Serve static images from MongoDB Atlas first, with fallback to local disk
const Image = require('./src/models/Image');
app.get('/images/:filename(*)', async (req, res, next) => {
  try {
    const filename = req.params.filename;
    const img = await Image.findOne({ name: filename });
    if (img) {
      res.set('Content-Type', img.contentType);
      res.set('X-Content-Type-Options', 'nosniff');
      // Upload filenames are timestamped, so a replaced image is a new URL —
      // responses are safe to cache. Without this every product image cost a
      // conditional round trip per page view, which on a cold-starting
      // free-tier backend made image-heavy pages feel broken.
      res.set('Cache-Control', 'public, max-age=2592000, immutable');
      res.set('Vercel-Cache-Tag', 'catalog-image');
      // Legacy databases may already contain SVG. SVG is an active document
      // format when opened directly, so explicitly disable scripts/plugins.
      if (img.contentType === 'image/svg+xml') {
        res.set('Content-Security-Policy', "script-src 'none'; object-src 'none'; base-uri 'none'");
      }
      return res.send(img.data);
    }
  } catch (err) {
    console.error('Error fetching image from MongoDB:', err.message);
  }
  next();
});

const sharedImagesPath = path.join(__dirname, '..', 'images');
app.use('/images', express.static(sharedImagesPath, {
  maxAge: '30d',
  immutable: true,
  setHeaders(res, filePath) {
    res.set('X-Content-Type-Options', 'nosniff');
    res.set('Vercel-Cache-Tag', 'catalog-image');
    if (filePath.toLowerCase().endsWith('.svg')) {
      res.set('Content-Security-Policy', "script-src 'none'; object-src 'none'; base-uri 'none'");
    }
  }
}));

// Routes
const productRoutes = require('./src/routes/productRoutes');
const categoryRoutes = require('./src/routes/categoryRoutes');
const siteConfigRoutes = require('./src/routes/siteConfigRoutes');
const authRoutes = require('./src/routes/authRoutes');
const wishlistRoutes = require('./src/routes/wishlistRoutes');
const cartRoutes = require('./src/routes/cartRoutes');
const imageRoutes = require('./src/routes/imageRoutes');
const customerRoutes = require('./src/routes/customerRoutes');
const orderRoutes = require('./src/routes/orderRoutes');
const adminOrderRoutes = require('./src/routes/adminOrderRoutes');
const analyticsRoutes = require('./src/routes/analyticsRoutes');
const addressRoutes = require('./src/routes/addressRoutes');
const paymentRoutes = require('./src/routes/paymentRoutes');
const reviewRoutes = require('./src/routes/reviewRoutes');
const bulkEmailRoutes = require('./src/routes/bulkEmailRoutes');
const exportRoutes = require('./src/routes/exportRoutes');
const paymentSettingsRoutes = require('./src/routes/paymentSettingsRoutes');
const contactRoutes = require('./src/routes/contactRoutes');
const aboutUsRoutes = require('./src/routes/aboutUsRoutes');
const adminAuthRoutes = require('./src/routes/adminAuthRoutes');

// Apply stricter rate limiting to auth, OTP, order, review, and search routes.
app.use('/api/auth/signup', createAccountLimiter);
app.use('/api/auth/login', authLimiter);
app.use('/api/auth/forgotPassword', passwordResetLimiter);
app.use('/api/auth/send-otp', otpLimiter);
app.use('/api/auth/resend-otp', otpLimiter);
app.use('/api/auth/verify-otp', authLimiter);
app.use('/api/admin-auth/login', authLimiter);
app.use('/api/products/search', searchLimiter);
// contactLimiter moved onto the public POST route itself (contactRoutes.js) —
// the tree-wide application put admin inbox operations on the 5/hour public
// anti-spam budget, 429ing owners mid-workflow.
app.use('/api/payments/cod', paymentLimiter);
app.use('/api/payments/razorpay/order', paymentLimiter);
app.use('/api/payments/razorpay/verify', paymentLimiter);
app.use('/api/orders', (req, res, next) => {
  if (req.method === 'POST' && req.path === '/guest/recover') {
    return guestRecoveryLimiter(req, res, next);
  }
  if (req.method === 'POST' && ['/', '/guest', '/direct'].includes(req.path)) {
    return orderLimiter(req, res, next);
  }
  return next();
});
app.use('/api/reviews', (req, res, next) => {
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    return reviewLimiter(req, res, next);
  }
  return next();
});

app.use('/api/products', productRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/siteconfig', siteConfigRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/wishlist', wishlistRoutes);
app.use('/api/cart', cartRoutes);
app.use('/api/orders', orderRoutes);
app.use('/api/images', imageRoutes);
app.use('/api/admin/customers', customerRoutes);
app.use('/api/admin/orders', adminOrderRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/addresses', addressRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/reviews', reviewRoutes);
app.use('/api/admin/emails', bulkEmailRoutes);
app.use('/api/admin/newsletter/subscribers', require('./src/routes/adminNewsletterRoutes'));
app.use('/api/export', exportRoutes);
app.use('/api/payment-settings', paymentSettingsRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/client-errors', clientErrorLimiter, require('./src/routes/clientErrorRoutes'));
app.use('/api/back-in-stock', backInStockLimiter, require('./src/routes/backInStockRoutes'));
app.use('/api/newsletter', backInStockLimiter, require('./src/routes/newsletterRoutes')); // same abuse shape as back-in-stock: public email capture
app.use('/api/marketing', unsubscribeLimiter, require('./src/routes/marketingRoutes')); // HMAC-signed one-click unsubscribe — lenient budget, see rateLimiter.js
app.use('/api/aboutus', aboutUsRoutes);
const { publicRouter: couponPublicRoutes, adminRouter: couponAdminRoutes } = require('./src/routes/couponRoutes');
app.use('/api/coupons', couponValidateLimiter, couponPublicRoutes);
app.use('/api/admin/coupons', couponAdminRoutes);
app.use('/api/admin/wiki-export', require('./src/routes/wikiExportRoutes'));
app.use('/api/admin/media', require('./src/routes/mediaMaintenanceRoutes'));
app.use('/api/admin/reviews', require('./src/routes/adminReviewRoutes'));
app.use('/api/admin-auth', adminAuthRoutes);

app.use('/', require('./src/routes/sitemapRoutes'));
app.use('/', require('./src/routes/ogProductRoutes'));

// In single-process deployments, serve the built storefront beside the API.
// The check keeps backend-only hosts (for example Render) unchanged when the
// sibling frontend build is not present.
const frontendDistPath = path.join(__dirname, '..', 'frontend', 'dist');
if (fs.existsSync(path.join(frontendDistPath, 'index.html'))) {
  app.use(express.static(frontendDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/images/')) return next();
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

app.all('*', (req, res, next) => {
  next(new AppError(`Can't find ${req.originalUrl} on this server!`, 404));
});

app.use(globalErrorHandler);

// Precedence must match src/config/database.js (MONGODB_URI first) — a mismatch
// would probe one URI at startup and connect to another.
const configuredDB = process.env.MONGODB_URI || process.env.DATABASE;
const defaultLocalDB = 'mongodb://localhost:27017/ecommerce';

// Try configured DB first, then fall back to default local MongoDB for easier setup on new machines.
const allowLocalDatabaseFallback = process.env.NODE_ENV !== 'production';
const dbCandidates = configuredDB
  ? [configuredDB, ...(allowLocalDatabaseFallback && configuredDB !== defaultLocalDB ? [defaultLocalDB] : [])]
  : [defaultLocalDB];

if (!configuredDB) {
  console.warn(`DATABASE/MONGODB_URI not found. Falling back to ${defaultLocalDB}`);
}

const describeDatabase = (dbUri) => {
  try {
    const parsed = new URL(dbUri);
    return `${parsed.protocol}//${parsed.host}${parsed.pathname}`;
  } catch {
    return 'configured MongoDB URI';
  }
};


let inventorySweeperStarted = false;
function startInventoryReservationSweeper() {
  if (inventorySweeperStarted) return;
  inventorySweeperStarted = true;
  const run = async () => {
    try {
      const ran = await require('./src/utils/opportunisticSweep').runSweeperGuarded('inventory-reservations', async () => {
        const released = await releaseStaleOrderReservations();
        if (released) console.log(`Released ${released} expired inventory reservation(s)`);
      });
      void ran;
    } catch (error) {
      console.error('Inventory reservation sweeper error:', error);
    }
  };
  const initialTimer = setTimeout(run, 30 * 1000);
  const interval = setInterval(run, 15 * 60 * 1000);
  initialTimer.unref?.();
  interval.unref?.();
}

const connectDatabase = async () => {
  let lastError = null;

  for (const dbUri of dbCandidates) {
    try {
      await mongoose.connect(dbUri);
      console.log(`DB connection successful! (${describeDatabase(dbUri)})`);
      startInventoryReservationSweeper();
      require('./src/utils/abandonedCartRecovery').startAbandonedCartSweeper();
      require('./src/utils/reviewRequests').startReviewRequestSweeper();
      // Register the same jobs for opportunistic firing: when the service
      // sleeps (free tier), intervals die — any waking request then drives
      // whatever is overdue. Intervals slightly tighter than these floors is
      // fine: the reentrancy guard + lastRun timestamps prevent doubling.
      const { registerOpportunisticSweeper } = require('./src/utils/opportunisticSweep');
      registerOpportunisticSweeper('inventory-reservations', releaseStaleOrderReservations, 12 * 60 * 1000);
      registerOpportunisticSweeper('abandoned-carts', require('./src/utils/abandonedCartRecovery').processAbandonedCarts, 50 * 60 * 1000);
      registerOpportunisticSweeper('review-requests', require('./src/utils/reviewRequests').processReviewRequests, 50 * 60 * 1000);
      // Slug backfill is idempotent and collision-safe — running it at startup
      // removes the manual migration step entirely.
      require('./scripts/backfill-product-slugs').backfillProductSlugs().catch((e) => console.error('slug backfill error:', e.message));
      require('./src/controllers/wikiExportController').startDailyWikiExportScheduler();
      return;
    } catch (err) {
      lastError = err;
      console.error(`DB connection attempt failed: ${describeDatabase(dbUri)}`);
    }
  }

  console.error('DB connection error:', lastError);
  process.exit(1);
};

const port = process.env.PORT || 5001;

// Do not accept traffic before the durable database connection is established.
// Render otherwise sees a listening process whose first requests can queue in
// Mongoose buffering or fail unpredictably while the database is still down.
connectDatabase().then(() => {
  // Reconcile Mongo image copies with the repo's optimized images in the
  // background — never blocks traffic startup.
  const { reconcileImagesWithDisk } = require('./src/utils/imageReconciliation');
  const ImageModel = require('./src/models/Image');
  reconcileImagesWithDisk(ImageModel, sharedImagesPath)
    .then(() => {
      // After disk reconciliation converges, sweep Mongo-only images (admin
      // uploads that predate upload-time compression) — the reconciliation
      // only covers files that exist in both places.
      const { runImageCompressionMigration } = require('./src/utils/imageCompressionMigration');
      return runImageCompressionMigration();
    })
    .catch((error) => {
      console.error('Image reconciliation failed:', error.message);
    });
  app.listen(port, () => {
    console.log(`App running on port ${port}...`);
    // Loud startup warnings for operationally-critical env vars: every one of
    // these degrades silently at runtime (emails no-op, payments test-mode,
    // uploads rejected) and the only place the owner can see it is the boot
    // log — the failure is invisible from the storefront otherwise.
    const envWarnings = [];
    if (!process.env.SENDGRID_API_KEY) envWarnings.push('SENDGRID_API_KEY missing — all order/owner/cancellation emails silently no-op');
    if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) envWarnings.push('Razorpay keys missing — online payments unavailable, manual UPI/COD only');
    if (!process.env.CLOUDINARY_CLOUD_NAME && !process.env.CLOUDINARY_URL) envWarnings.push('Cloudinary not configured — image uploads use Mongo storage only');
    if (!process.env.STOREFRONT_URL && !process.env.FRONTEND_URL) envWarnings.push('STOREFRONT_URL/FRONTEND_URL unset — customer email storefront links are omitted; set one even if legacy STOREFRONT_ORIGIN is present');
    for (const w of envWarnings) console.warn(`⚠️  STARTUP WARNING: ${w}`);
    if (envWarnings.length === 0) console.log('Startup env check: all critical integrations configured');
    console.log(`🖼️ Images served from: ${sharedImagesPath} at /api/images`);
    resumeInterruptedCampaigns().catch((error) => {
      console.error('Email campaign resume scan failed:', error);
    });
  });
});
