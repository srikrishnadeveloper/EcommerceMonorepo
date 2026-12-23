const mongoose = require('mongoose');
const Product = require('../models/Product');
const BackInStockSubscription = require('../models/BackInStockSubscription');

const { isValidEmail } = require('../utils/inputValidation');

// @route   POST /api/back-in-stock
// @desc    Subscribe an email for a one-shot restock notification
// @access  Public (rate-limited at the route level)
exports.subscribeBackInStock = async (req, res) => {
  try {
    const { productId, email } = req.body || {};

    if (!mongoose.Types.ObjectId.isValid(productId)) {
      return res.status(400).json({ success: false, message: 'Invalid product' });
    }
    if (email != null && typeof email !== 'string') {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }
    const normalized = String(email || '').trim().toLowerCase();
    if (!isValidEmail(normalized)) {
      return res.status(400).json({ success: false, message: 'Enter a valid email address' });
    }

    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({ success: false, message: 'Product not found' });
    }

    // Subscribing to an in-stock product is almost always a UI race (stock
    // changed under the shopper) — say so plainly rather than collecting an
    // email that fires immediately or never.
    // Availability must mirror the purchase gate — getAvailableQuantity() is
    // variant-blind top-level stock, so an in-stock variant product accepted
    // signups that could never meaningfully fire.
    const deriveInStock = require('../models/Product').deriveInStock;
    const sellable = typeof deriveInStock === 'function' ? deriveInStock(product) : product.inStock;
    if (product.inStock && sellable) {
      return res.status(409).json({ success: false, message: 'This product is in stock right now' });
    }

    // Fresh signup, or re-arm a spent one: a shopper who was notified, saw
    // the product sell out again, and signs up again clearly wants another
    // email. updateOne with upsert can't express both in one write, so this
    // is a read-then-write — the unique index keeps concurrent duplicates
    // impossible regardless.
    const existing = await BackInStockSubscription.findOne({ product: product._id, email: normalized });
    if (!existing) {
      try {
        await BackInStockSubscription.create({ product: product._id, email: normalized, productName: product.name });
      } catch (createError) {
        if (createError.code !== 11000) throw createError; // duplicate key: raced twin signup — treat as success
      }
    } else if (existing.notifiedAt) {
      existing.notifiedAt = null;
      existing.productName = product.name;
      // A re-arm is a fresh act of consent — stamp it. The notifier honors the
      // suppression list unless the signup postdates the unsubscribe, and that
      // ordering is only meaningful if re-arms carry their true timestamp.
      existing.createdAt = new Date();
      await existing.save();
    }

    // Deliberately identical response whether the signup was new or existing —
    // this endpoint must not become an oracle for which emails watch which
    // products.
    res.status(200).json({ success: true, message: "We'll email you when it's back in stock" });
  } catch (error) {
    console.error('Back-in-stock subscribe error:', error);
    res.status(500).json({ success: false, message: 'Could not save the notification signup' });
  }
};
