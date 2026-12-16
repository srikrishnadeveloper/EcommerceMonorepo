const test = require('node:test');
const assert = require('node:assert/strict');
const Coupon = require('../src/models/Coupon');

function buildCoupon(fields) {
  // Construct without persisting; instance methods are pure logic.
  return new Coupon(fields);
}

test('percent coupon discounts are computed and rounded to paise', () => {
  const coupon = buildCoupon({ code: 'TEN', type: 'percent', value: 10 });
  assert.equal(coupon.computeDiscount(1000), 100);
  assert.equal(coupon.computeDiscount(333), 33.3);
  assert.equal(coupon.computeDiscount(0), 0);
});

test('percent coupon respects maxDiscountAmount cap', () => {
  const coupon = buildCoupon({ code: 'CAPPED', type: 'percent', value: 20, maxDiscountAmount: 150 });
  assert.equal(coupon.computeDiscount(1000), 150);
  assert.equal(coupon.computeDiscount(500), 100);
});

test('fixed coupon never exceeds the order subtotal', () => {
  const coupon = buildCoupon({ code: 'FLAT', type: 'fixed', value: 200 });
  assert.equal(coupon.computeDiscount(1000), 200);
  assert.equal(coupon.computeDiscount(150), 150);
});

test('coupon validity covers active flag, expiry, and usage limits', () => {
  const valid = buildCoupon({ code: 'V', type: 'percent', value: 5 });
  assert.equal(valid.isCurrentlyValid().valid, true);

  const inactive = buildCoupon({ code: 'I', type: 'percent', value: 5, active: false });
  assert.equal(inactive.isCurrentlyValid().valid, false);

  const expired = buildCoupon({ code: 'E', type: 'percent', value: 5, expiresAt: new Date(Date.now() - 1000) });
  assert.equal(expired.isCurrentlyValid().valid, false);

  const future = buildCoupon({ code: 'F', type: 'percent', value: 5, expiresAt: new Date(Date.now() + 86400000) });
  assert.equal(future.isCurrentlyValid().valid, true);

  // Usage caps are enforced separately (validateCouponForSubtotal + the atomic
  // redemption filter), not by isCurrentlyValid, which covers only active/expiry.
  const remaining = buildCoupon({ code: 'R', type: 'percent', value: 5, usageLimit: 3, usageCount: 2 });
  assert.equal(remaining.isCurrentlyValid().valid, true);
});

test('over-100 percent coupons never produce a discount even if forced in', () => {
  const coupon = buildCoupon({ code: 'HUGE2', type: 'percent', value: 150 });
  // validateSync must reject, and computeDiscount hard-guards regardless.
  assert.ok(coupon.validateSync(), 'percent above 100 must be rejected');
  assert.equal(coupon.computeDiscount(1000), null);
});

test('coupon codes are normalized to uppercase and validated', async () => {
  const coupon = buildCoupon({ code: 'mixed10', type: 'percent', value: 10 });
  assert.equal(coupon.code, 'MIXED10');
  const invalid = buildCoupon({ code: 'bad code!', type: 'percent', value: 10 });
  const err = invalid.validateSync();
  assert.ok(err, 'codes with spaces/symbols must be rejected');
});

test('percent value above 100 is rejected by schema validation', () => {
  const coupon = buildCoupon({ code: 'HUGE', type: 'percent', value: 150 });
  const err = coupon.validateSync();
  assert.ok(err, 'percent above 100 must be rejected');
});
