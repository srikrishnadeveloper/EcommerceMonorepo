const mongoose = require('mongoose');

// Newsletter signups captured at the storefront footer. Deliberately minimal:
// the value is the email list itself; anything fancier is a marketing tool's
// job. The unique index on email makes duplicate signups idempotent — a
// repeat subscriber is a success, not an error.
const newsletterSubscriptionSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
  },
  source: { type: String, default: 'footer', maxlength: 40 },
  subscribedAt: { type: Date, default: Date.now },
}, { timestamps: false });

module.exports = mongoose.model('NewsletterSubscription', newsletterSubscriptionSchema);
