const mongoose = require('mongoose');

const couponSchema = new mongoose.Schema({
  code: {
    type: String,
    required: [true, 'Coupon code is required'],
    unique: true,
    uppercase: true,
    trim: true,
    minlength: [3, 'Coupon code must be at least 3 characters'],
    maxlength: [40, 'Coupon code cannot exceed 40 characters'],
    match: [/^[A-Z0-9_-]+$/, 'Coupon code may only contain letters, numbers, hyphens and underscores']
  },
  type: {
    type: String,
    enum: ['percent', 'fixed'],
    required: [true, 'Coupon type is required']
  },
  value: {
    type: Number,
    required: [true, 'Coupon value is required'],
    min: [0.01, 'Coupon value must be positive'],
    validate: {
      validator(value) {
        return this.type !== 'percent' || value <= 100;
      },
      message: 'Percent coupon value cannot exceed 100'
    }
  },
  minOrderAmount: {
    type: Number,
    default: 0,
    min: 0
  },
  // Caps the discount for percent coupons (ignored for fixed coupons)
  maxDiscountAmount: {
    type: Number,
    default: null,
    min: 0
  },
  usageLimit: {
    type: Number,
    default: null, // null = unlimited total usage
    min: 1
  },
  perUserLimit: {
    type: Number,
    default: 1,
    min: 1,
    max: 100
  },
  usageCount: {
    type: Number,
    default: 0,
    min: 0
  },
  // Map of "<userId>" or "guest:<email>" to redemption count. Updated in the
  // same atomic conditional write as usageCount so redemption is race-free.
  userUsage: {
    type: Map,
    of: Number,
    default: {}
  },
  expiresAt: {
    type: Date,
    default: null // null = never expires
  },
  active: {
    type: Boolean,
    default: true
  },
  description: {
    type: String,
    maxlength: 200,
    default: ''
  }
}, {
  timestamps: true
});

couponSchema.index({ active: 1, expiresAt: 1 });

couponSchema.methods.isCurrentlyValid = function() {
  if (!this.active) return { valid: false, reason: 'This coupon is no longer active' };
  if (this.expiresAt && this.expiresAt.getTime() < Date.now()) {
    return { valid: false, reason: 'This coupon has expired' };
  }
  return { valid: true };
};

couponSchema.methods.computeDiscount = function(subtotal) {
  if (subtotal < this.minOrderAmount) return null;
  let discount;
  if (this.type === 'percent') {
    if (this.value > 100) return null;
    discount = (subtotal * this.value) / 100;
    if (this.maxDiscountAmount !== null && this.maxDiscountAmount !== undefined) {
      discount = Math.min(discount, this.maxDiscountAmount);
    }
  } else {
    discount = Math.min(this.value, subtotal);
  }
  return Math.round(discount * 100) / 100;
};

const Coupon = mongoose.model('Coupon', couponSchema);

module.exports = Coupon;
