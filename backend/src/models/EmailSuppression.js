const mongoose = require('mongoose');

// Marketing-email suppression list. One-click unsubscribe is not optional for
// a real store: bulk senders without it violate Gmail/Yahoo sender rules (and
// anti-spam law in most markets), and "delete your account" is not a lawful
// substitute for opting out of marketing. Campaign sends filter this list at
// send time — the non-bypassable enforcement layer.
const emailSuppressionSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
  },
  unsubscribedAt: { type: Date, default: Date.now },
  source: { type: String, default: 'unsubscribe-link', maxlength: 40 },
}, { timestamps: false });

module.exports = mongoose.model('EmailSuppression', emailSuppressionSchema);
