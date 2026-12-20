const test = require('node:test');
const assert = require('node:assert');

test('abandoned-cart recovery: eligibility window, cooldown, and recent-order suppression', async () => {
  if (!process.env.DATABASE) return; // harness-only behavioral check
  process.env.STOREFRONT_URL = process.env.STOREFRONT_URL || 'https://example.com';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const db = mongoose.connection.db;
  const prod = await db.collection('products').findOne({});
  assert.ok(prod, 'seeded product required');
  const uid = new mongoose.Types.ObjectId();
  const dayAgo = new Date(Date.now() - 26 * 60 * 60 * 1000);
  try {
    await db.collection('users').insertOne({
      _id: uid, name: 'Cart Tester', email: 'carttest@test.local', password: 'x',
      emailVerified: true, wishlist: [], role: 'user',
      cart: [{ product: prod._id, quantity: 2, selectedColor: '', selectedSize: '' }],
      cartUpdatedAt: dayAgo, createdAt: new Date(), updatedAt: new Date()
    });
    const { processAbandonedCarts, AbandonedCartReminder } = require('../src/utils/abandonedCartRecovery');
    // The scan pre-flights SMTP config now — without credentials nothing is
    // consumed (correct production behavior). These behavioral pins exercise
    // the eligibility/cooldown logic, so inject a working sender.
    const fakeSender = async () => ({ success: true });
    const { attempted, sent } = await processAbandonedCarts(new Date(), { sendEmail: fakeSender });
    assert.ok(attempted >= 1, 'idle 26h cart triggers a recovery attempt');
    assert.ok(sent <= attempted, 'sent never exceeds attempts');
    assert.ok(await AbandonedCartReminder.findOne({ user: uid }).lean(), 'cooldown recorded');
    assert.strictEqual((await processAbandonedCarts(new Date(), { sendEmail: fakeSender })).attempted, 0, 'immediate rerun suppressed by cooldown');

    // fresh carts are not abandonment — still browsing
    await db.collection('users').updateOne({ _id: uid }, { $set: { cartUpdatedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } });
    await AbandonedCartReminder.deleteOne({ user: uid });
    assert.strictEqual((await processAbandonedCarts(new Date(), { sendEmail: fakeSender })).attempted, 0, '2h-old cart is not abandonment');

    // a buyer who ordered recently must never get nudged
    await db.collection('users').updateOne({ _id: uid }, { $set: { cartUpdatedAt: dayAgo } });
    await db.collection('orders').insertOne({
      user: uid, items: [{ product: prod._id, name: prod.name, quantity: 1, price: prod.price }],
      total: prod.price, status: 'processing', paymentStatus: 'paid',
      shippingAddress: { fullName: 'T', addressLine1: 'x', city: 'c', state: 's', postalCode: '600001', phone: '9999999999' },
      createdAt: new Date(), updatedAt: new Date()
    });
    assert.strictEqual((await processAbandonedCarts(new Date(), { sendEmail: fakeSender })).attempted, 0, 'recent buyer is never nudged');
  } finally {
    await db.collection('users').deleteOne({ _id: uid });
    await db.collection('orders').deleteMany({ user: uid });
    await db.collection('abandonedcartreminders').deleteMany({ user: uid });
    await mongoose.disconnect();
  }
});

test('cart mutations stamp cartUpdatedAt', async () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/controllers/cartController.js'), 'utf8');
  const stamps = (src.match(/cartUpdatedAt/g) || []).length;
  assert.ok(stamps >= 4, `expected cartUpdatedAt in all four mutation paths, found ${stamps}`);
});
