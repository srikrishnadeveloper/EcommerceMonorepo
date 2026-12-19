const Coupon = require('../models/Coupon');

const escapeRegExp = require('./escapeRegExp');

/** Normalize a redemption identity: user id for accounts, email for guests. */
function redemptionKey({ userId, guestEmail }) {
  if (userId) return `user:${userId.toString()}`;
  if (guestEmail) return `guest:${String(guestEmail).trim().toLowerCase().slice(0, 254)}`;
  return null;
}

/** Look up a coupon by code (case-insensitive, exact match). */
async function findCouponByCode(code) {
  if (typeof code !== 'string' || code.trim().length < 3 || code.trim().length > 40) return null;
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z0-9_-]+$/.test(normalized)) return null;
  return Coupon.findOne({ code: new RegExp(`^${escapeRegExp(normalized)}$`, 'i') });
}

/**
 * Validate a coupon against a subtotal without redeeming it.
 * Returns { coupon, discount } or { error }. When an identity ({ userId,
 * guestEmail }) is given, the per-user usage cap is pre-checked so signed-in
 * users are told at apply-time instead of order-time.
 */
async function validateCouponForSubtotal(code, subtotal, identity) {
  const coupon = await findCouponByCode(code);
  if (!coupon) return { error: 'Invalid coupon code' };
  const state = coupon.isCurrentlyValid();
  if (!state.valid) return { error: state.reason };
  if (coupon.usageLimit !== null && coupon.usageCount >= coupon.usageLimit) {
    return { error: 'This coupon has been fully used' };
  }
  if (identity) {
    const key = redemptionKey(identity);
    if (key) {
      const usageKey = key.replace(/\./g, '_');
      const used = coupon.userUsage && typeof coupon.userUsage.get === 'function'
        ? coupon.userUsage.get(usageKey) || 0
        : 0;
      if (coupon.perUserLimit !== null && used >= coupon.perUserLimit) {
        return { error: 'You have already used this coupon the maximum number of times' };
      }
    }
  }
  if (subtotal < coupon.minOrderAmount) {
    return { error: `This coupon requires a minimum order of ₹${coupon.minOrderAmount}` };
  }
  const discount = coupon.computeDiscount(subtotal);
  if (!discount || discount <= 0) return { error: 'This coupon does not apply to this order' };
  return { coupon, discount };
}

/**
 * Atomically redeem a coupon for one order. Uses a single conditional write:
 * total usage cap and per-user cap are enforced in the database, so concurrent
 * checkouts cannot over-redeem. Returns { coupon, discount } or { error }.
 */
async function redeemCoupon(code, subtotal, identity) {
  const base = await validateCouponForSubtotal(code, subtotal);
  if (base.error) return base;

  const key = redemptionKey(identity);
  if (!key) return { error: 'A user or guest email is required to redeem a coupon' };

  const usageKey = `userUsage.${key.replace(/\./g, '_')}`;
  const filter = {
    _id: base.coupon._id,
    active: true,
  };
  // per-user cap only applies when one is configured — a null perUserLimit
  // means unlimited per-user use, and `$lt: null` matches NOTHING in mongo,
  // so the naive unconditional $or silently capped unlimited coupons at one
  // use per user (verified live 2026-12-19: second redemption of a
  // perUserLimit-null coupon was refused with "usage limit reached").
  if (base.coupon.perUserLimit !== null && base.coupon.perUserLimit !== undefined) {
    filter.$or = [
      { [usageKey]: { $exists: false } },
      { [usageKey]: { $lt: base.coupon.perUserLimit } },
    ];
  }
  if (base.coupon.usageLimit !== null) {
    filter.usageCount = { $lt: base.coupon.usageLimit };
  }
  if (base.coupon.expiresAt) {
    filter.expiresAt = { $gt: new Date() };
  }

  const result = await Coupon.updateOne(filter, {
    $inc: { usageCount: 1, [usageKey]: 1 },
  });

  if (result.modifiedCount === 0) {
    return { error: 'This coupon has reached its usage limit' };
  }
  return { coupon: base.coupon, discount: base.discount, usageKey };
}

/** Compensate a redemption when order creation fails after redemption. */
async function releaseRedemption(couponId, usageKey) {
  try {
    const update = { $inc: { usageCount: -1 } };
    if (usageKey) update.$inc[usageKey] = -1;
    await Coupon.updateOne({ _id: couponId }, update);
  } catch (error) {
    console.error('Coupon redemption release failed:', error);
  }
}

/**
 * Release the coupon redemption attached to a cancelled order. Idempotent:
 * an atomic guard flag on the order ensures concurrent or repeated
 * cancellations release the redemption exactly once.
 */
async function releaseRedemptionForOrder(order) {
  if (!order || !order.couponCode) return;
  try {
    const Order = require('mongoose').model('Order');
    const guard = await Order.updateOne(
      { _id: order._id, couponReleased: { $ne: true } },
      { $set: { couponReleased: true } }
    );
    if (guard.modifiedCount === 0) return;
    const key = redemptionKey({ userId: order.user, guestEmail: order.guestEmail });
    const coupon = await findCouponByCode(order.couponCode);
    if (!coupon || !key) return;
    const usageKey = `userUsage.${key.replace(/\./g, '_')}`;
    await releaseRedemption(coupon._id, usageKey);
  } catch (error) {
    console.error('Order coupon release failed:', error);
  }
}

module.exports = {
  findCouponByCode,
  validateCouponForSubtotal,
  redeemCoupon,
  releaseRedemption,
  releaseRedemptionForOrder,
  redemptionKey,
};
