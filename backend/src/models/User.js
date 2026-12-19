const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { generateOtp, hashOtp, otpMatches } = require('../utils/otp');

// Address sub-schema
const addressSchema = new mongoose.Schema({
  label: {
    type: String,
    default: 'Home',
    enum: ['Home', 'Work', 'Other']
  },
  fullName: {
    type: String,
    required: [true, 'Full name is required']
  },
  phone: {
    type: String,
    required: [true, 'Phone number is required']
  },
  addressLine1: {
    type: String,
    required: [true, 'Address is required']
  },
  addressLine2: String,
  city: {
    type: String,
    required: [true, 'City is required']
  },
  state: {
    type: String,
    required: [true, 'State is required']
  },
  postalCode: {
    type: String,
    required: [true, 'Postal code is required']
  },
  country: {
    type: String,
    default: 'United States'
  },
  isDefault: {
    type: Boolean,
    default: false
  }
}, { timestamps: true });

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: [true, 'Please tell us your name!']
  },
  email: {
    type: String,
    required: [true, 'Please provide your email'],
    unique: true,
    lowercase: true,
  },
  role: {
    type: String,
    enum: ['user', 'admin'],
    default: 'user'
  },
  emailVerified: {
    type: Boolean,
    default: false
  },
  emailVerifiedAt: Date,
  verificationOTP: String,
  verificationOTPExpires: Date,
  phone: {
    type: String,
    trim: true
  },
  phoneVerified: {
    type: Boolean,
    default: false
  },
  phoneVerifiedAt: Date,
  password: {
    type: String,
    required: [true, 'Please provide a password'],
    minlength: 8,
    select: false
  },
  passwordConfirm: {
    type: String,
    // NOT required: the field is transient — the pre-save hook strips it and
    // it is never persisted, so every reloaded document has it undefined.
    // Marking it required made ANY later .save() of a reloaded user fail
    // validation (verified 2026-12-19: a plain rename save rejected with
    // 'Please confirm your password') — a latent kill-switch on every user
    // mutation that doesn't manually re-set the field. Presence is enforced
    // at the controller input-validation layer where passwords are set.
    validate: {
      validator: function(el) {
        if (!this.isModified('password')) return true;
        return el === this.password;
      },
      message: 'Passwords are not the same!'
    }
  },
  addresses: [addressSchema],
  cart: [{
    product: {
      type: mongoose.Schema.ObjectId,
      ref: 'Product'
    },
    quantity: {
      type: Number,
      default: 1
    },
    selectedColor: {
      type: String,
      default: ''
    },
    selectedSize: {
      type: String,
      default: ''
    }
  }],
  cartUpdatedAt: {
    type: Date,
    default: null
  },
  wishlist: [{
    type: mongoose.Schema.ObjectId,
    ref: 'Product'
  }],
  passwordChangedAt: Date,
  passwordResetToken: String,
  passwordResetExpires: Date,
}, { timestamps: true });

// Index for faster cart item lookups/updates by product
userSchema.index({ 'cart.product': 1 });
// The abandoned-cart sweeper filters on cartUpdatedAt hourly — without this
// index every sweep is a full collection scan.
userSchema.index({ cartUpdatedAt: 1 });

userSchema.pre('save', async function() {
  if (!this.isModified('password')) return;

  this.password = await bcrypt.hash(this.password, 12);
  this.passwordConfirm = undefined;
});

// Stamp passwordChangedAt on every password mutation so changedPasswordAfter
// can invalidate sessions issued before the change. Without this hook the
// field never populated (verified 2026-12-19: undefined after a full reset
// round-trip), silently killing JWT invalidation — a stolen session survived
// the password reset that was supposed to kill it. The 1s backdate absorbs
// the same-second race: a token issued in the exact second of the save would
// otherwise compare equal and spuriously invalidate the session the reset
// response itself hands out.
userSchema.pre('save', function() {
  if (!this.isModified('password') || this.isNew) return;
  this.passwordChangedAt = new Date(Date.now() - 1000);
});

userSchema.methods.correctPassword = async function(candidatePassword, userPassword) {
  return await bcrypt.compare(candidatePassword, userPassword);
};

userSchema.methods.changedPasswordAfter = function(JWTTimestamp) {
  if (this.passwordChangedAt) {
    const changedTimestamp = parseInt(this.passwordChangedAt.getTime() / 1000, 10);
    return JWTTimestamp < changedTimestamp;
  }
  return false;
};

userSchema.methods.createPasswordResetToken = function() {
  const resetToken = crypto.randomBytes(32).toString('hex');

  this.passwordResetToken = crypto
    .createHash('sha256')
    .update(resetToken)
    .digest('hex');

  this.passwordResetExpires = Date.now() + 10 * 60 * 1000; // 10 minutes

  return resetToken;
};

// Generate 6-digit OTP for email verification
userSchema.methods.createVerificationOTP = function() {
  // Generate 6-digit OTP
  const otp = generateOtp();
  
  // Store hashed OTP
  this.verificationOTP = hashOtp(otp);
  
  // OTP expires in 10 minutes
  this.verificationOTPExpires = Date.now() + 10 * 60 * 1000;
  
  return otp;
};

// Verify OTP
userSchema.methods.verifyOTP = function(candidateOTP) {
  return otpMatches(this.verificationOTP, candidateOTP) &&
         this.verificationOTPExpires > Date.now();
};

const User = mongoose.model('User', userSchema);

module.exports = User;