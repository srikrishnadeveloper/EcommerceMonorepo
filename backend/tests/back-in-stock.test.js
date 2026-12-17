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
