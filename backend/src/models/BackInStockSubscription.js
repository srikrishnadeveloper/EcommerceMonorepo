const mongoose = require('mongoose');

// One-shot restock notification signup. A row means "email this person once
// when the product becomes available again" — notifiedAt set means spent.
// Rows are never re-armed automatically: repeating notifications to the same
// address for the same product without a fresh signup is how a feature like
// this becomes a spam vector.
const backInStockSubscriptionSchema = new mongoose.Schema({
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  email: { type: String, required: true, lowercase: true, trim: true, maxlength: 254 },
  productName: { type: String, maxlength: 300 }, // snapshot for the email even if the product is later renamed
  createdAt: { type: Date, default: Date.now },
  notifiedAt: { type: Date, default: null },
});

// One signup per email per product — re-subscribing is a harmless no-op.
backInStockSubscriptionSchema.index({ product: 1, email: 1 }, { unique: true });

module.exports = mongoose.model('BackInStockSubscription', backInStockSubscriptionSchema);
