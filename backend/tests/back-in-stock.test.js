const test = require('node:test');
const assert = require('node:assert');

// Unsubscribe-link assertions need a storefront base; default it so the
// test is environment-independent (CI sets the same value explicitly).
process.env.STOREFRONT_URL = process.env.STOREFRONT_URL || 'https://storefront.test';

test('back-in-stock model enforces unique product+email', async (t) => {
  const mongoose = require('mongoose');
  const fresh = await mongoose.createConnection(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci').asPromise();
  try {
    const BackInStockSubscription = fresh.model('BackInStockSubscription', require('../src/models/BackInStockSubscription').schema);
    // Any pre-existing rows without the unique index (e.g. leftovers from a
    // crashed run) make the index build fail outright — the collection must
    // be duplicate-free before ensureIndexes. Tests use isolated product ids,
    // so a full wipe here is safe in the CI database.
    await BackInStockSubscription.deleteMany({});
    await BackInStockSubscription.createCollection().catch(() => {});
    await BackInStockSubscription.ensureIndexes();
    const pid = new mongoose.Types.ObjectId();
    await BackInStockSubscription.deleteMany({ product: pid });
    await BackInStockSubscription.create({ product: pid, email: 'a@b.com', productName: 'x' });
    await assert.rejects(
      BackInStockSubscription.create({ product: pid, email: 'a@b.com', productName: 'x' }),
      /duplicate key/
    );
    await BackInStockSubscription.deleteMany({ product: pid });
  } finally {
    await fresh.close();
  }
});

test('notifyBackInStock is a no-op for unavailable/untracked products and never throws', async () => {
  const { notifyBackInStock } = require('../src/utils/backInStock');
  const oid = () => new (require('mongoose').Types.ObjectId)();
  await assert.doesNotReject(notifyBackInStock(null));
  await assert.doesNotReject(notifyBackInStock({ _id: null }));
  await assert.doesNotReject(notifyBackInStock({ _id: oid(), trackInventory: false }));
  await assert.doesNotReject(notifyBackInStock({ _id: oid(), trackInventory: true, inStock: false, stockQuantity: 0, reservedQuantity: 0 }));
});

test('notifyBackInStock without SMTP consumes nothing — subscriptions stay pending', async () => {
  // Regression pin for the burn-without-recovery disease: notifiedAt is
  // written BEFORE the send, so with no SENDGRID_API_KEY every scan used to
  // permanently consume subscriptions without a single email leaving. The
  // scan must now pre-flight and leave everything pending.
  const mongoose = require('mongoose');
  const fresh = await mongoose.createConnection(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci').asPromise();
  const savedKey = process.env.SENDGRID_API_KEY;
  delete process.env.SENDGRID_API_KEY;
  try {
    const BackInStockSubscription = fresh.model('BackInStockSubscription', require('../src/models/BackInStockSubscription').schema);
    const pid = new mongoose.Types.ObjectId();
    await BackInStockSubscription.deleteMany({ product: pid });
    await BackInStockSubscription.create({ product: pid, email: 'pin@example.com', productName: 'pin-product' });

    // The model lookup inside notifyBackInStock uses the default connection,
    // so exercise it through the real module against the shared test db.
    const mongoose2 = require('mongoose');
    var connectedDefault = false;
    if (mongoose2.connection.readyState !== 1) {
      await mongoose2.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
      connectedDefault = true;
    }
    const SharedSub = mongoose2.model('BackInStockSubscription', require('../src/models/BackInStockSubscription').schema);
    await SharedSub.deleteMany({ product: pid });
    await SharedSub.create({ product: pid, email: 'pin@example.com', productName: 'pin-product' });

    const { notifyBackInStock } = require('../src/utils/backInStock');
    await notifyBackInStock({
      _id: pid,
      trackInventory: true,
      inStock: true,
      stockQuantity: 5,
      reservedQuantity: 0,
      getAvailableQuantity() { return 5; },
      name: 'pin-product',
    });
    const after = await SharedSub.find({ product: pid }).lean();
    assert.strictEqual(after.length, 1);
    assert.strictEqual(after[0].notifiedAt, null, 'subscription must stay pending when email is unconfigured');
    await SharedSub.deleteMany({ product: pid });
  } finally {
    if (savedKey !== undefined) process.env.SENDGRID_API_KEY = savedKey;
    await fresh.close();
    // The default connection is only opened for this pin — leave it open and
    // the test file's event loop never drains (the 200s "cancelled" hang).
    if (typeof connectedDefault !== 'undefined' && connectedDefault) await require('mongoose').disconnect();
  }
});

test('restock notifies eligible subscribers exactly once, honors suppression, allows re-opt-in', async (t) => {
  if (!process.env.DATABASE) return; // harness-guard: needs the shared CI database
  const mongoose = require('mongoose');
  var openedHere = false;
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(process.env.DATABASE);
    openedHere = true;
  }
  const Sub = mongoose.model('BackInStockSubscription', require('../src/models/BackInStockSubscription').schema);
  const Suppression = mongoose.model('EmailSuppression', require('../src/models/EmailSuppression').schema);
  const { notifyBackInStock } = require('../src/utils/backInStock');
  const pid = new mongoose.Types.ObjectId();
  const emails = {
    plain: 'bis-plain@example.com',
    suppressedBefore: 'bis-suppressed@example.com', // unsubscribed AFTER subscribing → skip
    reopted: 'bis-reopted@example.com',             // unsubscribed but re-subscribed later → send
  };
  try {
    await Sub.deleteMany({ product: pid });
    await Suppression.deleteMany({ email: { $in: Object.values(emails) } });

    const t1 = new Date('2026-01-01T00:00:00Z');
    const t2 = new Date('2026-02-01T00:00:00Z');
    const t3 = new Date('2026-03-01T00:00:00Z');
    await Sub.create([
      { product: pid, email: emails.plain, productName: 'Test Product', createdAt: t1 },
      { product: pid, email: emails.suppressedBefore, productName: 'Test Product', createdAt: t1 },
      { product: pid, email: emails.reopted, productName: 'Test Product', createdAt: t3 },
    ]);
    await Suppression.create([
      { email: emails.suppressedBefore, unsubscribedAt: t2 }, // after their t1 signup
      { email: emails.reopted, unsubscribedAt: t2 },          // before their t3 re-signup
    ]);

    const captured = [];
    const product = {
      _id: pid, name: 'Test Product', trackInventory: true, inStock: true,
      stockQuantity: 5, reservedQuantity: 0,
      getAvailableQuantity() { return 5; },
    };
    await notifyBackInStock(product, { sendEmail: async (args) => { captured.push(args); return { success: true }; } });

    const recipients = captured.map((c) => c.email).sort();
    assert.deepStrictEqual(recipients, [emails.plain, emails.reopted].sort(),
      'unsuppressed + re-opted-in subscribers are emailed; suppressed-after-signup is not');
    assert.ok(!recipients.includes(emails.suppressedBefore), 'suppressed-after-signup must be skipped');
    assert.ok(captured[0].subject.includes('Test Product'), 'subject carries the product name');
    assert.ok(captured[0].html.includes('back in stock'), 'html body present');
    assert.ok(captured[0].html.includes('/api/marketing/unsubscribe?e='), 'one-click unsubscribe link present');

    // One-shot guarantee: every emailed row is consumed; second scan sends nothing.
    const rows = await Sub.find({ product: pid }).lean();
    const byEmail = Object.fromEntries(rows.map((r) => [r.email, r]));
    assert.ok(byEmail[emails.plain].notifiedAt, 'emailed row consumed');
    assert.ok(byEmail[emails.reopted].notifiedAt, 're-opted row consumed');
    assert.strictEqual(byEmail[emails.suppressedBefore].notifiedAt, null, 'suppressed row stays pending — never burned silently');

    captured.length = 0;
    await notifyBackInStock(product, { sendEmail: async (args) => { captured.push(args); return { success: true }; } });
    assert.strictEqual(captured.length, 0, 'second scan emails nobody — one-shot holds');
  } finally {
    await Sub.deleteMany({ product: pid });
    await Suppression.deleteMany({ email: { $in: Object.values(emails) } });
    if (openedHere) await mongoose.disconnect();
  }
});

test('re-arming a spent subscription restamps createdAt (fresh consent timestamp)', async (t) => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  var openedHere = false;
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(process.env.DATABASE);
    openedHere = true;
  }
  const Sub = mongoose.model('BackInStockSubscription', require('../src/models/BackInStockSubscription').schema);
  const pid = new mongoose.Types.ObjectId();
  try {
    await Sub.deleteMany({ product: pid });
    const old = new Date('2025-06-01T00:00:00Z');
    await Sub.create({ product: pid, email: 'bis-rearm@example.com', productName: 'X', createdAt: old, notifiedAt: new Date('2025-06-02T00:00:00Z') });

    // Drive the real controller with a minimal req/res harness.
    const Product = mongoose.model('Product', require('../src/models/Product').schema);
    const productDoc = await Product.create({
      name: 'rearm-probe-product', price: 100, categoryId: new mongoose.Types.ObjectId(), category: 'probe-category',
      description: 'probe', inStock: false, trackInventory: true, stockQuantity: 0, reservedQuantity: 0,
    });
    const { subscribeBackInStock } = require('../src/controllers/backInStockController');
    const req = { body: { productId: String(productDoc._id), email: 'bis-rearm@example.com' } };
    let statusCode = 0;
    const res = { status(c) { statusCode = c; return this; }, json() { return this; } };
    // Point the subscription at the real product so the controller path is genuine.
    await Sub.updateOne({ product: pid }, { $set: { product: productDoc._id } });
    await subscribeBackInStock(req, res);
    assert.strictEqual(statusCode, 200);
    const after = await Sub.findOne({ product: productDoc._id, email: 'bis-rearm@example.com' }).lean();
    assert.strictEqual(after.notifiedAt, null, 're-armed');
    assert.ok(new Date(after.createdAt) > new Date('2025-12-01'), 'createdAt restamped to now — not the stale original');
    await Sub.deleteMany({ product: productDoc._id });
    await Product.deleteOne({ _id: productDoc._id });
  } finally {
    await Sub.deleteMany({ product: pid });
    if (openedHere) await mongoose.disconnect();
  }
});
