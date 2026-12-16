const Coupon = require('../models/Coupon');
const jwt = require('jsonwebtoken');
const { validateCouponForSubtotal } = require('../utils/coupons');

const validBoundedString = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max;

// Decode-only optional bearer token: this is a UX hint for the per-user cap
// pre-check — the atomic redemption at order creation remains the enforcer,
// so full blacklist/password-change validation is unnecessary here.
const optionalUserId = (req) => {
  try {
    const header = req.headers.authorization || '';
    if (!header.startsWith('Bearer ') || !process.env.JWT_SECRET) return null;
    const decoded = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    if ((decoded.aud && decoded.aud !== 'user') || decoded.type === 'admin') return null;
    return decoded.id || null;
  } catch {
    return null;
  }
};

// @desc    Validate a coupon code against a subtotal (no redemption)
// @route   POST /api/coupons/validate
// @access  Public (rate-limited)
const validateCoupon = async (req, res) => {
  try {
    const { code, subtotal } = req.body || {};
    const subtotalValue = Number(subtotal);
    if (!validBoundedString(code, 40) || !Number.isFinite(subtotalValue) || subtotalValue < 0 || subtotalValue > 10_000_000) {
      return res.status(400).json({ success: false, message: 'A coupon code and valid subtotal are required' });
    }

    const userId = optionalUserId(req);
    const result = await validateCouponForSubtotal(code, subtotalValue, userId ? { userId } : undefined);
    if (result.error) {
      return res.status(400).json({ success: false, message: result.error });
    }

    res.json({
      success: true,
      data: {
        code: result.coupon.code,
        type: result.coupon.type,
        value: result.coupon.value,
        discount: result.discount,
        minOrderAmount: result.coupon.minOrderAmount,
      }
    });
  } catch (error) {
    console.error('Validate coupon error:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// ---------- Admin endpoints ----------

const validateCouponInput = (body, requireAll) => {
  const errors = [];
  if (requireAll || body.code !== undefined) {
    if (!validBoundedString(body.code, 40) || !/^[A-Za-z0-9_-]{3,40}$/.test(body.code.trim())) {
      errors.push('Coupon code must be 3-40 characters of letters, numbers, hyphens or underscores');
    }
  }
  if (requireAll || body.type !== undefined) {
    if (!['percent', 'fixed'].includes(body.type)) errors.push('Coupon type must be percent or fixed');
  }
  if (requireAll || body.value !== undefined) {
    const value = Number(body.value);
    if (!Number.isFinite(value) || value <= 0 || value > 1_000_000) errors.push('Coupon value must be a positive number');
    if (body.type === 'percent' && value > 100) errors.push('Percent coupons cannot exceed 100%');
  }
  for (const field of ['minOrderAmount', 'maxDiscountAmount']) {
    if (body[field] !== undefined && body[field] !== null) {
      const num = Number(body[field]);
      if (!Number.isFinite(num) || num < 0 || num > 100_000_000) errors.push(`${field} must be a non-negative number`);
    }
  }
  for (const field of ['usageLimit', 'perUserLimit']) {
    if (body[field] !== undefined && body[field] !== null) {
      const num = Number(body[field]);
      if (!Number.isInteger(num) || num < 1 || num > 1_000_000) errors.push(`${field} must be a positive integer`);
    }
  }
  if (body.expiresAt !== undefined && body.expiresAt !== null) {
    if (Number.isNaN(new Date(body.expiresAt).getTime())) errors.push('expiresAt must be a valid date');
  }
  if (body.description !== undefined && !((typeof body.description === 'string' || body.description === null) && (body.description === null || body.description.length <= 200))) {
    errors.push('description must be at most 200 characters');
  }
  return errors;
};

const pickCouponFields = (body) => {
  const fields = {};
  if (body.code !== undefined) fields.code = body.code.trim().toUpperCase();
  if (body.type !== undefined) fields.type = body.type;
  if (body.value !== undefined) fields.value = Number(body.value);
  if (body.minOrderAmount !== undefined) fields.minOrderAmount = body.minOrderAmount === null ? 0 : Number(body.minOrderAmount);
  if (body.maxDiscountAmount !== undefined) fields.maxDiscountAmount = body.maxDiscountAmount === null ? null : Number(body.maxDiscountAmount);
  if (body.usageLimit !== undefined) fields.usageLimit = body.usageLimit === null ? null : Number(body.usageLimit);
  if (body.perUserLimit !== undefined) fields.perUserLimit = Number(body.perUserLimit);
  if (body.expiresAt !== undefined) fields.expiresAt = body.expiresAt ? new Date(body.expiresAt) : null;
  if (body.active !== undefined) fields.active = body.active === true;
  if (body.description !== undefined) fields.description = typeof body.description === 'string' ? body.description.slice(0, 200) : '';
  return fields;
};

// @desc    Create a coupon
// @route   POST /api/admin/coupons
// @access  Private/Admin
const createCoupon = async (req, res) => {
  try {
    const errors = validateCouponInput(req.body, true);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, message: errors.join('; ') });
    }

    const coupon = await Coupon.create(pickCouponFields(req.body));
    res.status(201).json({ success: true, data: coupon });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'A coupon with this code already exists' });
    }
    console.error('Create coupon error:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    List coupons
// @route   GET /api/admin/coupons
// @access  Private/Admin
const getCoupons = async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
    const filter = {};
    if (req.query.active === 'true') filter.active = true;
    if (req.query.active === 'false') filter.active = false;

    const [coupons, total] = await Promise.all([
      Coupon.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      Coupon.countDocuments(filter),
    ]);

    // Strip per-user redemption identities from list responses; counts suffice.
    const data = coupons.map(({ userUsage, ...coupon }) => ({
      ...coupon,
      redeemerCount: userUsage ? Object.keys(userUsage).length : 0,
    }));

    res.json({
      success: true,
      data,
      pagination: { page, limit, total, pages: Math.ceil(total / limit) }
    });
  } catch (error) {
    console.error('Get coupons error:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    Update a coupon
// @route   PATCH /api/admin/coupons/:id
// @access  Private/Admin
const updateCoupon = async (req, res) => {
  try {
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid coupon ID' });
    }
    const errors = validateCouponInput(req.body, false);
    if (errors.length > 0) {
      return res.status(400).json({ success: false, message: errors.join('; ') });
    }

    const coupon = await Coupon.findByIdAndUpdate(
      req.params.id,
      { $set: pickCouponFields(req.body) },
      { new: true, runValidators: true }
    );
    if (!coupon) {
      return res.status(404).json({ success: false, message: 'Coupon not found' });
    }
    res.json({ success: true, data: coupon });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ success: false, message: 'A coupon with this code already exists' });
    }
    console.error('Update coupon error:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    Delete (or deactivate) a coupon
// @route   DELETE /api/admin/coupons/:id
// @access  Private/Admin
const deleteCoupon = async (req, res) => {
  try {
    const mongoose = require('mongoose');
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid coupon ID' });
    }
    const coupon = await Coupon.findByIdAndDelete(req.params.id);
    if (!coupon) {
      return res.status(404).json({ success: false, message: 'Coupon not found' });
    }
    res.json({ success: true, message: 'Coupon deleted' });
  } catch (error) {
    console.error('Delete coupon error:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

module.exports = {
  validateCoupon,
  createCoupon,
  getCoupons,
  updateCoupon,
  deleteCoupon,
};
