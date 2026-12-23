const test = require('node:test');
const assert = require('node:assert');

// Unsubscribe-link assertions need a storefront base; default it so the
// test is environment-independent (CI sets the same value explicitly).
process.env.STOREFRONT_URL = process.env.STOREFRONT_URL || 'https://storefront.test';

test('notifyPriceDrop never throws on bad input and no-ops on non-decreases', async () => {
  const { notifyPriceDrop } = require('../src/utils/priceDropAlerts');
  await assert.doesNotReject(notifyPriceDrop(null, 100, 50));
  await assert.doesNotReject(notifyPriceDrop({ _id: null }, 100, 50));
  // price increase or equal must not scan users at all
  const oid = new (require('mongoose').Types.ObjectId)();
  await assert.doesNotReject(notifyPriceDrop({ _id: oid }, 100, 100));
  await assert.doesNotReject(notifyPriceDrop({ _id: oid }, 100, 150));
});

test('behavioral: wisher gets exactly one alert; cooldown suppresses the second within 30 days', async () => {
  const mongoose = require('mongoose');
  if (!process.env.DATABASE) return; // harness-only behavioral check
  await mongoose.connect(process.env.DATABASE);
  const db = mongoose.connection.db;
  const oid = new mongoose.Types.ObjectId();
  const uid = new mongoose.Types.ObjectId();
  try {
    await db.collection('users').insertOne({
      _id: uid, name: 'Drop Tester', email: 'droptest@test.local', password: 'x',
      emailVerified: true, wishlist: [oid], role: 'user', createdAt: new Date(), updatedAt: new Date()
    });
    const { notifyPriceDrop } = require('../src/utils/priceDropAlerts');
    const product = { _id: oid, name: 'Test Almonds', price: 400, slug: 'test-almonds' };
    // The scan pre-flights SMTP config now — without credentials nothing is
    // consumed (correct production behavior). These pins exercise the
    // alert/cooldown logic, so inject a working sender.
    const fakeSender = async () => ({ success: true });
    // first drop — alert records
    await notifyPriceDrop(product, 500, 400, { sendEmail: fakeSender });
    const first = await db.collection('pricedropalerts').findOne({ user: uid, product: oid });
    assert.ok(first, 'alert record created for the wisher');
    assert.ok(first.lastNotifiedAt instanceof Date, 'cooldown timestamp recorded');
    // second drop seconds later — cooldown must suppress re-notification:
    // the timestamp must NOT advance
    const t1 = first.lastNotifiedAt.getTime();
    await notifyPriceDrop(product, 400, 350, { sendEmail: fakeSender });
    const second = await db.collection('pricedropalerts').findOne({ user: uid, product: oid });
    assert.strictEqual(second.lastNotifiedAt.getTime(), t1, 'cooldown suppressed re-alert');
  } finally {
    await db.collection('users').deleteOne({ _id: uid });
    await db.collection('pricedropalerts').deleteMany({ product: oid });
    await mongoose.disconnect();
  }
});

test('behavioral: suppressed wishers are never emailed and nothing is consumed', async () => {
  const mongoose = require('mongoose');
  if (!process.env.DATABASE) return; // harness-only behavioral check
  await mongoose.connect(process.env.DATABASE);
  const db = mongoose.connection.db;
  const oid = new mongoose.Types.ObjectId();
  const uidSuppressed = new mongoose.Types.ObjectId();
  const uidPlain = new mongoose.Types.ObjectId();
  try {
    await db.collection('users').insertMany([
      { _id: uidSuppressed, name: 'Unsubscribed', email: 'pd-suppressed@test.local', password: 'x', emailVerified: true, wishlist: [oid], role: 'user', createdAt: new Date(), updatedAt: new Date() },
      { _id: uidPlain, name: 'Subscribed', email: 'pd-plain@test.local', password: 'x', emailVerified: true, wishlist: [oid], role: 'user', createdAt: new Date(), updatedAt: new Date() },
    ]);
    await db.collection('emailsuppressions').insertOne({ email: 'pd-suppressed@test.local', unsubscribedAt: new Date(), source: 'test' });

    const { notifyPriceDrop } = require('../src/utils/priceDropAlerts');
    const captured = [];
    await notifyPriceDrop({ _id: oid, name: 'Test Almonds', price: 400 }, 500, 400, {
      sendEmail: async (args) => { captured.push(args); return { success: true }; },
    });

    const recipients = captured.map((c) => c.email);
    assert.deepStrictEqual(recipients, ['pd-plain@test.local'], 'only the non-suppressed wisher is emailed');
    assert.ok(!recipients.includes('pd-suppressed@test.local'), 'suppressed wisher skipped');
    assert.ok(captured[0].html.includes('₹400') && captured[0].html.includes('500'), 'email carries the price truth');
    assert.ok(captured[0].html.includes('/api/marketing/unsubscribe?e='), 'one-click unsubscribe link present');

    // The suppressed wisher's cooldown must NOT be consumed — they were never
    // notified, so no notification record may exist for them.
    const suppressedRecord = await db.collection('pricedropalerts').findOne({ user: uidSuppressed, product: oid });
    assert.strictEqual(suppressedRecord, null, 'suppressed wisher never consumed');
  } finally {
    await db.collection('users').deleteMany({ _id: { $in: [uidSuppressed, uidPlain] } });
    await db.collection('pricedropalerts').deleteMany({ product: oid });
    await db.collection('emailsuppressions').deleteMany({ email: { $in: ['pd-suppressed@test.local', 'pd-plain@test.local'] } });
    await mongoose.disconnect();
  }
});
