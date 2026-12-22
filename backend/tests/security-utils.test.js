const test = require('node:test');
const assert = require('node:assert/strict');
const escapeRegExp = require('../src/utils/escapeRegExp');
const {
  generateGuestAccessToken,
  hashGuestAccessToken,
  isPlausibleGuestAccessToken,
  guestAccessTokenMatches,
} = require('../src/utils/guestAccess');

test('escapeRegExp escapes regex metacharacters', () => {
  assert.equal(escapeRegExp('a+b?^${x}()[]\\'), 'a\\+b\\?\\^\\$\\{x\\}\\(\\)\\[\\]\\\\');
});

test('guest access tokens are random, plausible, and only the hash is comparable', () => {
  const first = generateGuestAccessToken();
  const second = generateGuestAccessToken();
  assert.notEqual(first, second);
  assert.equal(isPlausibleGuestAccessToken(first), true);
  assert.equal(isPlausibleGuestAccessToken('short'), false);
  const order = { guestAccessTokenHash: hashGuestAccessToken(first) };
  assert.equal(guestAccessTokenMatches(order, first), true);
  assert.equal(guestAccessTokenMatches(order, second), false);
  assert.equal(guestAccessTokenMatches({}, first), false);
});

test('admin auth rejects object-shaped credentials before querying MongoDB', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminAuthController.js'), 'utf8');
  assert.match(source, /typeof username !== 'string'/);
  assert.match(source, /typeof password !== 'string'/);
  assert.match(source, /must never become query operators/);
  assert.match(source, /username: normalizedUsername/);
});

test('high-value customer segment uses the order total field', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/bulkEmailController.js'), 'utf8');
  // Lifetime-value definition (see high-value-segment.test.js): the segment sums
  // the real `total` field per user — the original single-order ₹50,000 bar
  // matched nobody in a store whose average basket is ~₹560.
  assert.match(source, /lifetime: \{ \$sum: '\$total' \}/);
  assert.equal(source.includes('totalAmount'), false);
});

test('user auth validates scalar credential and profile types', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  assert.match(source, /Validate scalar input before it reaches bcrypt or MongoDB query APIs/);
  assert.equal((source.match(/isNonEmptyString\(email, 254\)/g) || []).length >= 4, true);
  assert.match(source, /isNonEmptyString\(password, 500\)/);
  assert.match(source, /isNonEmptyString\(currentPassword, 500\)/);
  assert.match(source, /Please provide valid profile values/);
});

test('admin catalog expansion requires an authenticated admin token', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const middleware = fs.readFileSync(path.resolve(__dirname, '../src/middleware/adminAuth.js'), 'utf8');
  const products = fs.readFileSync(path.resolve(__dirname, '../src/controllers/productController.js'), 'utf8');
  const categories = fs.readFileSync(path.resolve(__dirname, '../src/controllers/categoryController.js'), 'utf8');
  const productRoutes = fs.readFileSync(path.resolve(__dirname, '../src/routes/productRoutes.js'), 'utf8');
  assert.match(middleware, /exports\.optionalAdmin/);
  assert.match(products, /admin === 'true' && !!req\.admin/);
  assert.match(categories, /if \(!req\.admin\) \{\s+query\.status = 'active';/);
  assert.equal(categories.includes('!req.query.admin'), false);
  assert.match(productRoutes, /router\.get\('\/', optionalAdmin, publicCatalogCache, getAllProducts\)/);
});

test('category mongoose hooks do not use removed next callbacks', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/models/Category.js'), 'utf8');
  assert.equal(/pre\('save', function\(next\)/.test(source), false);
  assert.match(source, /pre\('save', async function\(\)/);
});

test('public merchandising endpoints filter disabled categories', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/productController.js'), 'utf8');
  assert.match(source, /getActiveCategoryIds/);
  assert.match(source, /hotDeal: true, inStock: true, categoryId: \{ \$in: activeCategoryIds \}/);
  assert.match(source, /bestseller: true, inStock: true, categoryId: \{ \$in: activeCategoryIds \}/);
  assert.match(source, /Product not available/);
});

test('catalog business statistics require admin authentication', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const productRoutes = fs.readFileSync(path.resolve(__dirname, '../src/routes/productRoutes.js'), 'utf8');
  const categoryRoutes = fs.readFileSync(path.resolve(__dirname, '../src/routes/categoryRoutes.js'), 'utf8');
  assert.match(productRoutes, /router\.get\('\/stats', protectAdmin, getProductStats\)/);
  assert.match(categoryRoutes, /router\.get\('\/stats\/overview', protectAdmin, getCategoryStats\)/);
});

test('public site configuration redacts credential-shaped values', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/siteConfigController.js'), 'utf8');
  const routes = fs.readFileSync(path.resolve(__dirname, '../src/routes/siteConfigRoutes.js'), 'utf8');
  assert.match(controller, /sanitizePublicConfig/);
  assert.match(controller, /SENSITIVE_CONFIG_KEY/);
  assert.match(controller, /\[REDACTED_SECRET\]/);
  assert.match(controller, /req\.admin \? consolidated\.config : sanitizePublicConfig/);
  assert.match(routes, /router\.get\('\/', optionalAdmin, publicCatalogCache, getSiteConfig\)/);
});

test('product page configuration has safe defaults and camelCase legacy lookup support', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/siteConfigController.js'), 'utf8');
  assert.match(controller, /productpages: \{/);
  assert.match(controller, /Premium Dry Fruits & Nuts/);
  assert.match(controller, /productpages: \['productpages', 'productPages'\]/);
  assert.match(controller, /sectionCaseInsensitive\(consolidated\.config, keyLower\)/);
  assert.match(controller, /legacyKeyCandidates\(keyLower\)/);
});

test('legacy duplicate user auth routes stay unmounted', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const server = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.equal(server.includes("app.use('/api/users'"), false);
  assert.equal(fs.existsSync(path.resolve(__dirname, '../src/routes/userRoutes.js')), false);
});

test('payment endpoints validate object ids and scalar gateway values', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const payments = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const upi = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  assert.match(payments, /isObjectIdString\(orderId\)/);
  assert.match(payments, /isNonEmptyString\(razorpayPaymentId, 200\)/);
  assert.match(upi, /isObjectIdString\(orderId\)/);
  assert.equal(payments.includes("message: 'Order ID is required'"), false);
});

test('checkout rejects products from disabled categories', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  assert.match(source, /isProductPubliclyOrderable/);
  assert.match(source, /category\.status === 'active'/);
  assert.equal((source.match(/await isProductPubliclyOrderable/g) || []).length >= 3, true);
});

test('category slug generation runs before validation', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/models/Category.js'), 'utf8');
  assert.match(source, /pre\('validate', function\(\)/);
  assert.equal(/pre\('save', async function\(\) \{\n  if \(!this\.slug/.test(source), false);
});

test('admin order summaries and analytics aggregate without hydrating every order', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(source, /Order\.aggregate\(\[\{ \$group: \{ _id: '\$status'/);
  assert.match(source, /Order\.countDocuments\(\{\}\)/);
  assert.equal(source.includes('Order.find({}).lean()'), false);
  assert.equal(source.includes('Order.find({ createdAt: { $gte: startDate } }).lean()'), false);
  assert.match(source, /allowedSortFields/);
  assert.match(source, /pageSize = Math\.min\(100/);
});

test('cancelled orders cannot re-enter payment processing', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const payments = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const upi = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  assert.match(payments, /rejectCancelledOrder/);
  assert.equal((payments.match(/rejectCancelledOrder\(res, order\)/g) || []).length >= 4, true);
  assert.match(upi, /Cancelled orders cannot submit payment proofs/);
  assert.match(upi, /Cancelled orders cannot be reactivated through payment verification/);
});

test('payment accepted inventory races are recorded for reconciliation', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const model = fs.readFileSync(path.resolve(__dirname, '../src/models/Order.js'), 'utf8');
  assert.match(controller, /recordPaymentInventoryConflict/);
  assert.match(controller, /paymentReconciliation = \{/);
  assert.match(controller, /pending_refund_or_manual_fulfillment/);
  assert.match(model, /paymentReconciliation:/);
  assert.match(model, /paid_inventory_review/);
});

test('reconciliation markers resolve through refund or manual fulfillment', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(source, /resolution = 'manually_fulfilled'/);
  assert.match(source, /resolution = 'refunded'/);
  assert.equal((source.match(/paymentReconciliation\.required = false/g) || []).length >= 2, true);
});

test('raw database overview controller stays removed', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  assert.equal(fs.existsSync(path.resolve(__dirname, '../src/controllers/dbController.js')), false);
});

test('refunds validate amounts and do not fake gateway success', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(source, /createRazorpayRefund/);
  assert.match(source, /payments\.refund/);
  assert.match(source, /Payment gateway refund failed; order was not marked refunded/);
  assert.match(source, /Refund amount must be a positive number/);
  assert.match(source, /partially_refunded/);
  assert.equal(source.includes('Generate dummy refund reference'), false);
});

test('csv exports neutralize spreadsheet formulas and validate scalar filters', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/exportController.js'), 'utf8');
  assert.match(source, /Spreadsheet formula injection hardening/);
  assert.match(source, /Invalid status filter/);
  assert.match(source, /Invalid category filter/);
  assert.ok(source.indexOf('value instanceof Date') < source.indexOf("typeof value === 'object'"));
});

test('bulk email personalization escapes customer names and validates recipient input', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/bulkEmailController.js'), 'utf8');
  const processorSource = fs.readFileSync(path.resolve(__dirname, '../src/utils/emailCampaignProcessor.js'), 'utf8');
  assert.match(processorSource, /escapeHtml\(recipient\.name\)/);
  assert.match(source, /Invalid bulk email input types/);
  assert.match(source, /customEmails\.length > 1000/);
  assert.match(source, /A valid test email address is required/);
});

test('transactional order emails escape customer-controlled HTML', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/utils/orderEmails.js'), 'utf8');
  assert.match(source, /escapeHtml\(user\.name\)/);
  assert.match(source, /escapeHtml\(order\.shippingAddress\.fullName\)/);
  assert.match(source, /escapeHtml\(item\.name\)/);
  assert.match(source, /escapeHtml\(reason\)/);
  assert.match(source, /safeHttpUrl\(order\.shippingInfo\.trackingUrl\)/);
  assert.equal(source.includes('Hi ${user.name}'), false);
});

test('payment and refund emails escape user-controlled HTML', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const file of ['../src/controllers/paymentController.js', '../src/controllers/adminOrderController.js', '../src/controllers/paymentSettingsController.js']) {
    const source = fs.readFileSync(path.resolve(__dirname, file), 'utf8');
    assert.match(source, /htmlEscape/);
    assert.equal(source.includes('Hi ${order.user.name}'), false, `${file} must escape customer names`);
  }
  const upi = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  assert.match(upi, /escapeHtml\(order\.paymentInfo\.upiTransactionId\)/);
  assert.match(upi, /escapeHtml\(notes \|\| 'Transaction ID could not be verified'\)/);
});

test('upi verification emails use the supported recipient field', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  const mailer = fs.readFileSync(path.resolve(__dirname, '../src/utils/email.js'), 'utf8');
  assert.equal(/sendEmail\(\{\s*to:/.test(source), false);
  // recipient field pinned on the honest-accounting form (result captured):
  assert.match(source, /if \(customer\.email\) emailResult = await sendEmail\(\{\s*email: customer\.email/);
  assert.match(source, /if \(customer\.email\) rejectionEmailResult = await sendEmail\(\{\s*email: customer\.email/);
  assert.match(mailer, /options\.email \|\| options\.to/);
});

test('order status updates derive notification claims from send results', () => {
  // Companion pin: adminOrderController used to set emailSent=true immediately
  // after each await regardless of outcome — claiming customer notification on
  // the timeline even when the email layer no-opped without SendGrid.
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.equal(/await sendShippingNotificationEmail\([^;]*\);\s*\n\s*emailSent = true/.test(source), false,
    'unconditional emailSent=true after status email returned');
  assert.match(source, /emailResult && emailResult\.success !== false/);
});

test('payment verification never claims notification without a successful send', () => {
  // Regression pin for the honest-accounting restructure (2026-12-19): the
  // timeline used to be written with notificationSent: true BEFORE the email
  // was even attempted, and the API message claimed "customer notified"
  // unconditionally — while the email layer honestly no-ops without SendGrid.
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  // no unconditional notificationSent: true may remain in this controller
  assert.equal(/notificationSent: true/.test(source), false, 'unconditional notificationSent:true returned');
  // both paths must derive the flag from the captured send result
  assert.match(source, /notificationSent: emailSent/);
  assert.match(source, /notificationSent: rejectionEmailSent/);
  // and the API must expose the outcome so the admin UI can be honest
  assert.match(source, /emailSent\n?\s*\}\);?/);
});

test('public product filters bound pagination and escape regex input', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/productController.js'), 'utf8');
  assert.match(source, /parseBoundedLimit/);
  assert.match(source, /Invalid product filter input/);
  assert.match(source, /escapeRegExp\(c\)/);
  assert.match(source, /escapeRegExp\(t\)/);
  assert.match(source, /SAFE_PRODUCT_SORT_FIELDS/);
  assert.equal(source.includes("new RegExp(c, 'i')"), false);
  assert.equal(source.includes("new RegExp(t, 'i')"), false);
});

test('public category filters are typed bounded and allowlisted', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/categoryController.js'), 'utf8');
  assert.match(source, /Invalid category filter input/);
  assert.match(source, /parseBoundedLimit/);
  assert.match(source, /SAFE_CATEGORY_SORT_FIELDS/);
});

test('review input is validated and helpful votes are identity safe', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/reviewController.js'), 'utf8');
  assert.match(source, /Invalid review input/);
  assert.match(source, /parseBoundedLimit/);
  assert.match(source, /userObjectId/);
  assert.match(source, /Invalid review ID/);
  assert.match(source, /Invalid report reason/);
  assert.equal(source.includes('review.helpful.users.includes(req.user.id)'), false);
});

test('pending otp verification is durable in mongodb', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  const model = fs.readFileSync(path.resolve(__dirname, '../src/models/PendingVerification.js'), 'utf8');
  const smoke = fs.readFileSync(path.resolve(__dirname, '../scripts/smoke-auth-otp.js'), 'utf8');
  assert.match(controller, /PendingVerification\.findOneAndUpdate/);
  assert.equal(controller.includes('pendingVerifications'), false);
  assert.match(model, /expireAfterSeconds: 0/);
  assert.match(smoke, /restartServer/);
});

test('razorpay signature uses exact unescaped payment id', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  assert.match(source, /const body = `\$\{razorpayOrderId\}\|\$\{razorpayPaymentId\}`;/);
  assert.equal(source.includes('${razorpayOrderId}|${escapeHtml(razorpayPaymentId)}'), false);
});

test('razorpay webhook requires signed raw body and exact order binding', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const routes = fs.readFileSync(path.resolve(__dirname, '../src/routes/paymentRoutes.js'), 'utf8');
  const server = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.match(controller, /x-razorpay-signature/);
  assert.match(controller, /event !== 'payment\.captured'/);
  assert.match(controller, /payment\.order_id/);
  assert.match(routes, /router\.post\('\/razorpay\/webhook', handleRazorpayWebhook\)/);
  assert.match(server, /express\.raw\(\{ type: 'application\/json'/);
});

test('razorpay completion is idempotent and reconciles cancelled orders', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  assert.match(controller, /alreadyCompleted: true/);
  assert.match(controller, /paid_cancelled_review/);
  assert.match(controller, /conflictingPayment: true/);
});

test('reorder recalculates current catalog pricing and reserves inventory', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  const reorder = source.slice(source.indexOf('const reorderFromOrder'));
  assert.match(reorder, /createOrderWithInventory/);
  assert.match(reorder, /resolveItemUnitPrice/);
  assert.match(reorder, /validateOrderInventory/);
  assert.match(reorder, /isProductPubliclyOrderable/);
  assert.equal(reorder.includes('items: originalOrder.items'), false);
});

test('order spending stats count only successful non-cancelled payments', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  assert.match(source, /paymentStatus === 'paid' && order\.status !== 'cancelled'/);
});

test('guest checkout bounds and validates input shapes', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  assert.match(source, /items\.length > 20/);
  assert.match(source, /isObjectIdString\(item\.productId\)/);
  assert.match(source, /normalizedVariantSelection/);
  assert.match(source, /shippingAddressIsValid/);
});

test('cart and wishlist validate object ids quantities and variants', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const cart = fs.readFileSync(path.resolve(__dirname, '../src/controllers/cartController.js'), 'utf8');
  const wishlist = fs.readFileSync(path.resolve(__dirname, '../src/controllers/wishlistController.js'), 'utf8');
  assert.match(cart, /parseOrderQuantity/);
  assert.match(cart, /Invalid variant selection/);
  assert.match(cart, /isObjectIdString\(itemId\)/);
  assert.match(wishlist, /isObjectIdString\(productId\)/);
});

test('production database never silently falls back to local mongo', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.match(source, /allowLocalDatabaseFallback = process\.env\.NODE_ENV !== 'production'/);
  assert.match(source, /allowLocalDatabaseFallback && configuredDB !== defaultLocalDB/);
});

test('admin logout persists token revocation and middleware checks it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const middleware = fs.readFileSync(path.resolve(__dirname, '../src/middleware/adminAuth.js'), 'utf8');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminAuthController.js'), 'utf8');
  assert.match(middleware, /AdminTokenBlacklist\.exists\(\{ jti: decoded\.jti \}\)/);
  assert.match(controller, /AdminTokenBlacklist\.updateOne/);
  assert.match(controller, /expiresAt: req\.adminTokenExpiresAt/);
});

test('mongo sanitizer strips operators recursively without altering valid keys', () => {
  const { sanitizeValue } = require('../src/middleware/mongoSanitize');
  const input = {
    username: { $gt: '' },
    nested: [{ 'a.b': true, safe: 'kept' }],
    normal: 'value',
    __proto__: { polluted: true },
    constructor: { polluted: true }
  };
  sanitizeValue(input);
  assert.deepEqual(input.username, {});
  assert.deepEqual(input.nested, [{ safe: 'kept' }]);
  assert.equal(input.normal, 'value');
  assert.equal(Object.prototype.polluted, undefined);
  assert.equal(Object.hasOwn(input, 'constructor'), false);
  const raw = Buffer.from('{"a":1}');
  assert.equal(sanitizeValue(raw), raw);
});

test('user logout persists token revocation and middleware checks it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const middleware = fs.readFileSync(path.resolve(__dirname, '../src/middleware/auth.js'), 'utf8');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  assert.match(middleware, /UserTokenBlacklist\.exists\(\{ jti: decoded\.jti \}\)/);
  assert.match(controller, /UserTokenBlacklist\.updateOne/);
  assert.match(controller, /expiresAt: req\.userTokenExpiresAt/);
});

test('razorpay authorized payments are captured before fulfillment', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  assert.match(source, /payments\.capture\(razorpayPaymentId, expectedAmount, PAYMENT_CURRENCY\)/);
  assert.match(source, /captured: payment\?\.status === 'captured'/);
  assert.doesNotMatch(source, /acceptableStatuses/);
});

test('inventory reservation expiry uses reservation activity time and checkout refreshes it', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const inventory = fs.readFileSync(path.resolve(__dirname, '../src/utils/orderInventory.js'), 'utf8');
  const payments = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const model = fs.readFileSync(path.resolve(__dirname, '../src/models/Order.js'), 'utf8');
  assert.match(model, /inventoryReservedAt: Date/);
  assert.match(inventory, /inventoryReservedAt: \{ \$lt: cutoff \}/);
  assert.match(payments, /order\.inventoryReservedAt = paymentInitiatedAt/);
});


test('direct pending shipment reserves legacy inventory before consumption', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(source, /\(status === 'processing' \|\| status === 'shipped'\) && oldStatus === 'pending' && !order\.inventoryReserved/);
  assert.equal((source.match(/order\.inventoryReservedAt = (order\.inventoryReservedAt \|\| )?new Date\(\)/g) || []).length >= 2, true);
});


test('manual refund amounts are numerically validated and capped', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(source, /Number\.isFinite\(parsedRefundAmount\)/);
  assert.match(source, /parsedRefundAmount > order\.total/);
  assert.match(source, /validatedRefundAmount/);
  assert.doesNotMatch(source, /refundAmount \|\| order\.total/);
});


test('razorpay verification reconciles captured cancelled orders instead of dropping proof', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const verifyStart = source.indexOf('const verifyRazorpayPayment = async');
  const verifyEnd = source.indexOf('// @desc    Razorpay webhook receiver', verifyStart);
  const verify = source.slice(verifyStart, verifyEnd);
  assert.equal(verify.includes('rejectCancelledOrder(res, order)'), false);
  assert.match(verify, /completeRazorpayPayment\(order, razorpayPaymentId, razorpayOrderId\)/);
  assert.match(source, /paid_cancelled_review/);
});


test('manual upi transaction ids are normalized and unique across orders', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  const model = fs.readFileSync(path.resolve(__dirname, '../src/models/Order.js'), 'utf8');
  assert.match(controller, /toUpperCase\(\)/);
  assert.match(controller, /duplicateTransaction/);
  assert.match(controller, /error\?\.code === 11000/);
  assert.match(model, /'paymentInfo\.upiTransactionId': 1/);
  assert.match(model, /unique: true, sparse: true/);
});


test('server listens only after database connection succeeds', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  assert.match(source, /connectDatabase\(\)\.then\(\(\) => \{(?:(?!app\.listen)[\s\S])*?app\.listen/);
});

test('manual upi verification uses guest contact details when no user account exists', () => {
  const { orderCustomerContact } = require('../src/controllers/paymentSettingsController');
  assert.deepEqual(
    orderCustomerContact({ user: null, guestEmail: 'guest@example.com', guestName: 'Guest Buyer' }),
    { email: 'guest@example.com', name: 'Guest Buyer' },
  );
  assert.equal(orderCustomerContact({ user: null }).name, 'Customer');
});

test('bulk email recipients are normalized and deduplicated', () => {
  const { _normalizeRecipients } = require('../src/controllers/bulkEmailController');
  const recipients = _normalizeRecipients([
    ' USER@example.com ',
    'user@example.com',
    { email: 'Person@Example.com', name: 'Person' },
    { email: 'person@example.com', name: 'Duplicate' },
    'not-an-email',
  ]);
  assert.deepEqual(recipients, [
    'user@example.com',
    { email: 'person@example.com', name: 'Person' },
  ]);
});

test('coupon redemption is atomic and discount computed server-side', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const utils = fs.readFileSync(path.resolve(__dirname, '../src/utils/coupons.js'), 'utf8');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  assert.match(utils, /\$inc: \{ usageCount: 1/);
  assert.match(utils, /usageCount = \{ \$lt: base\.coupon\.usageLimit \}/);
  assert.match(utils, /perUserLimit/);
  assert.match(controller, /redeemRequestedCoupon/);
  assert.match(controller, /releaseCouponRedemption\(couponResult\.redemption\)/);
  assert.equal(controller.includes('couponCode: couponResult.redemption'), true);
});


test('storefront sitemap is generated dynamically with cache and active-category filtering', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/routes/sitemapRoutes.js'), 'utf8');
  assert.match(source, /\/product\/\$\{product\.slug \|\| product\._id\}/);
  assert.match(source, /status: 'active'/);
  assert.match(source, /CACHE_TTL_MS/);
  const serverSource = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  assert.match(serverSource, /sitemapRoutes/);
});


test('profile email changes are validated and reset verification trust', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  assert.match(source, /invalidates the prior\s+\/\/ verification state|invalidates the prior/);
  assert.match(source, /emailVerified = false/);
  assert.match(source, /An account with this email already exists/);
});


test('address payloads are scalar bounded and enum validated', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/addressController.js'), 'utf8');
  assert.match(source, /validateAddressPayload/);
  assert.match(source, /ADDRESS_LIMITS/);
  assert.match(source, /'home', 'work', 'other'/);
  assert.match(source, /toLowerCase\(\)/);
  assert.match(source, /typeof body\.isDefault !== 'boolean'/);
});


test('contact inquiry id parameters are validated', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/contactController.js'), 'utf8');
  assert.match(source, /Invalid inquiry ID/);
  assert.match(source, /ObjectId\.isValid/);
});


test('category and product id parameters are validated before mongoose casts', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const categorySource = fs.readFileSync(path.resolve(__dirname, '../src/controllers/categoryController.js'), 'utf8');
  const productSource = fs.readFileSync(path.resolve(__dirname, '../src/controllers/productController.js'), 'utf8');
  assert.match(categorySource, /Invalid category ID/);
  assert.match(categorySource, /Invalid reassignment category ID/);
  assert.match(productSource, /Invalid product ID/);
  assert.match(productSource, /ObjectId\.isValid\(categoryId\)/);
});


test('product size filters match nested size names', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/productController.js'), 'utf8');
  assert.match(source, /filter\['sizes\.name'\]/);
  assert.match(source, /ObjectId\.isValid\(category\)/);
  assert.equal(source.includes('filter.sizes = { $in: sizeArray }'), false);
});


test('cart totals use variant-aware pricing', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/cartController.js'), 'utf8');
  assert.match(source, /resolveItemUnitPrice/);
  assert.match(source, /cartItemUnitPrice\(item\) \* item\.quantity/);
  assert.equal(source.includes('(item.product.price || 0) * item.quantity'), false);
});


test('cart variant add uses one atomic increment-or-insert pipeline', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/cartController.js'), 'utf8');
  assert.match(source, /Increment-or-insert in one atomic aggregation pipeline/);
  assert.match(source, /updatePipeline: true/);
  assert.match(source, /\$concatArrays/);
  assert.match(source, /maxOrderItemQuantity\(\)/);
  assert.equal(source.includes("'cart.$.quantity'"), false);
});


test('review helpful votes use atomic conditional updates', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/reviewController.js'), 'utf8');
  assert.match(source, /\$addToSet/);
  assert.match(source, /\$pull/);
  assert.match(source, /conditional atomic writes/);
  assert.equal(source.includes('review.helpful.count += 1'), false);
  assert.equal(source.includes('review.helpful.count - 1'), false);
});


test('payment checkout is idempotent and payment endpoints are rate limited', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const controller = fs.readFileSync(path.resolve(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const server = fs.readFileSync(path.resolve(__dirname, '../server.js'), 'utf8');
  const model = fs.readFileSync(path.resolve(__dirname, '../src/models/Order.js'), 'utf8');
  assert.match(controller, /withRazorpayOrderCreationLock/);
  assert.match(controller, /Existing payment order could not be verified/);
  assert.match(controller, /COD order is already confirmed/);
  assert.match(controller, /already being processed with an existing payment method/);
  assert.match(server, /paymentLimiter/);
  assert.match(server, /razorpay\/order', paymentLimiter/);
  assert.match(model, /paid_cancelled_review/);
});


test('bulk email campaign processing uses leases and bounded sends', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/utils/emailCampaignProcessor.js'), 'utf8');
  const modelSource = fs.readFileSync(path.resolve(__dirname, '../src/models/EmailCampaign.js'), 'utf8');
  assert.match(source, /crypto\.randomUUID\(\)/);
  assert.match(source, /processingLeaseExpiresAt/);
  assert.match(source, /lease was lost/);
  assert.match(source, /EMAIL_SEND_TIMEOUT_MS/);
  assert.match(source, /Another worker owns the active lease/);
  assert.match(modelSource, /processingOwner/);
  assert.match(modelSource, /processingLeaseExpiresAt/);
});


test('email campaigns durably record per-recipient success and failure', async () => {
  const EmailCampaign = require('../src/models/EmailCampaign');
  const { processEmailCampaign } = require('../src/utils/emailCampaignProcessor');
  const originalFindById = EmailCampaign.findById;
  const originalUpdateOne = EmailCampaign.updateOne;

  const campaign = {
    _id: 'campaign-test',
    status: 'pending',
    subject: 'Subject',
    html: '<p>Hello {{name}}</p>',
    textContent: 'Hello',
    recipients: [
      { email: 'success@example.com', name: 'Success', status: 'pending', attempts: 0 },
      { email: 'failure@example.com', name: 'Failure', status: 'pending', attempts: 0 },
    ],
    total: 2,
    sent: 0,
    failed: 0,
    save: async function() { return this; },
  };
  const recipientWrites = [];
  EmailCampaign.findById = async () => campaign;
  EmailCampaign.updateOne = async (query, update) => {
    recipientWrites.push({ query, update });
    return { acknowledged: true };
  };

  try {
    const result = await processEmailCampaign('campaign-test', {
      sendEmail: async ({ email }) => email.startsWith('success')
        ? { success: true, messageId: 'message-1' }
        : { success: false, error: 'smtp rejected' },
      // this test mocks the campaign model entirely and has no database
      // connection — inject the suppression lookup the same way
      findSuppressions: async () => [],
    });

    assert.equal(result.status, 'completed_with_errors');
    assert.equal(result.sent, 1);
    assert.equal(result.failed, 1);
    assert.equal(result.recipients[0].status, 'sent');
    assert.equal(result.recipients[1].status, 'failed');
    const recipientUpdates = recipientWrites.filter((write) => write.query['recipients.email']);
    assert.equal(recipientUpdates.length, 2);
    assert.equal(new Set(recipientUpdates.map((write) => write.query['recipients.email'])).size, 2);
    assert.ok(recipientUpdates.some((write) => write.update.$inc?.sent === 1));
    assert.ok(recipientUpdates.some((write) => write.update.$inc?.failed === 1));
    assert.ok(recipientWrites.some((write) => write.update.$set?.processingOwner));
    assert.ok(recipientWrites.some((write) => write.update.$set?.processingLeaseExpiresAt));
  } finally {
    EmailCampaign.findById = originalFindById;
    EmailCampaign.updateOne = originalUpdateOne;
  }
});
