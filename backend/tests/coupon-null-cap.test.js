const test = require('node:test');
const assert = require('node:assert/strict');

// Regression pin — verified live before fixing 2026-12-19: a coupon with
// perUserLimit null (unlimited per-user use, creatable via API/seed paths
// since the schema field is not required) was falsely refused on the SECOND
// redemption with "usage limit reached": the redemption filter's `$lt: null`
// matches nothing in mongo. Validation treated null as unlimited while the
// redemption write silently disagreed.

test('perUserLimit-null coupons redeem repeatedly for the same user', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const conn = mongoose.connection;
  try {
    const db = conn.db;
    const stamp = Date.now();
    const code = `NULLCAP${stamp}`;
    const ins = await db.collection('coupons').insertOne({
      code, type: 'percentage', value: 10, active: true,
      usageLimit: null, perUserLimit: null, minOrderAmount: 0, usageCount: 0,
      userUsage: {}, createdAt: new Date(), updatedAt: new Date(),
    });
    const { redeemCoupon, releaseRedemption } = require('../src/utils/coupons');
    const identity = { userId: new mongoose.Types.ObjectId().toString() };

    const first = await redeemCoupon(code, 500, identity);
    assert.ok(!first.error, `first redemption must succeed: ${first.error}`);
    await releaseRedemption(first.coupon._id, first.usageKey);
    const second = await redeemCoupon(code, 500, identity);
    assert.ok(!second.error, `unlimited per-user coupon must re-redeem: ${second.error}`);
    await releaseRedemption(second.coupon._id, second.usageKey);

    await db.collection('coupons').deleteOne({ _id: ins.insertedId });
  } finally {
    await mongoose.disconnect();
  }
});

test('per-user caps still enforce when configured', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const conn = mongoose.connection;
  try {
    const db = conn.db;
    const stamp = Date.now();
    const code = `CAPONE${stamp}`;
    const ins = await db.collection('coupons').insertOne({
      code, type: 'percentage', value: 10, active: true,
      usageLimit: null, perUserLimit: 1, minOrderAmount: 0, usageCount: 0,
      userUsage: {}, createdAt: new Date(), updatedAt: new Date(),
    });
    const { redeemCoupon, releaseRedemption } = require('../src/utils/coupons');
    const identity = { userId: new mongoose.Types.ObjectId().toString() };

    const first = await redeemCoupon(code, 500, identity);
    assert.ok(!first.error);
    // WITHOUT releasing — a genuine second use must be refused at cap 1
    const second = await redeemCoupon(code, 500, identity);
    assert.ok(second.error, 'capped coupon must refuse the second redemption');

    await db.collection('coupons').deleteOne({ _id: ins.insertedId });
  } finally {
    await mongoose.disconnect();
  }
});
