const test = require('node:test');
const assert = require('node:assert');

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
