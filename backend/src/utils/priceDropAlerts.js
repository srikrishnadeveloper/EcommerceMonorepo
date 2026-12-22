const mongoose = require('mongoose');
const { sendEmail } = require('./email');
const { escapeHtml } = require('./htmlEscape');
const { appendUnsubscribeFooter } = require('./unsubscribe');

// Cooldown tracking for price-drop emails. Without this, an admin correcting
// a typo (price down, then down again) spams every wisher each time — the
// fastest way to turn a retention feature into an unsubscribe driver.
const priceDropAlertSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  product: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  lastNotifiedAt: { type: Date, required: true },
});
priceDropAlertSchema.index({ user: 1, product: 1 }, { unique: true });
const PriceDropAlert = mongoose.models.PriceDropAlert || mongoose.model('PriceDropAlert', priceDropAlertSchema);

const COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days per product per user

// Notify wishlisters when a product's price decreases. Wishlist membership is
// itself the opt-in — saving "for later" IS the demand signal — so no extra
// signup UI is needed. Never throws into the product-update path.
async function notifyPriceDrop(product, oldPrice, newPrice, options = {}) {
  const deliverEmail = options.sendEmail || sendEmail;
  try {
    if (!product?._id || !(newPrice < oldPrice)) return;
    const User = require('../models/User');
    const wishers = await User.find({ wishlist: product._id, emailVerified: true })
      .select('email name wishlist')
      .limit(500)
      .lean();
    if (wishers.length === 0) return;

    // Same consumption trap as the other lifecycle scans: the cooldown is
    // written BEFORE the send, so with no SMTP credentials every scan would
    // burn wishlist alerts without a single email leaving. Skip honestly.
    if (!options.sendEmail && !process.env.SENDGRID_API_KEY) {
      console.log(`Price-drop: skipping ${product.name || product._id} — SENDGRID_API_KEY not configured; alerts left pending`);
      return;
    }

    const storefrontUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const productUrl = storefrontUrl ? `${storefrontUrl}/product/${product._id}` : null;
    const cutoff = new Date(Date.now() - COOLDOWN_MS);

    // Suppression enforcement — same compliance class as campaigns, cart
    // nudges, review solicitations and restock alerts. Wishlist membership is
    // only an implicit opt-in, so a user who unsubscribed must never receive
    // these; there is no re-opt-in timestamp to weigh here, so suppression
    // is absolute for this channel.
    const EmailSuppression = require('../models/EmailSuppression');
    const suppressedRows = await EmailSuppression.find({
      email: { $in: wishers.map((w) => w.email).filter(Boolean) },
    }).select('email').lean();
    const suppressed = new Set(suppressedRows.map((row) => row.email));

    let sent = 0, failed = 0;
    for (const wisher of wishers) {
      if (!wisher.email) continue;
      if (suppressed.has(wisher.email)) continue;
      try {
        const recent = await PriceDropAlert.findOne({ user: wisher._id, product: product._id }).lean();
        if (recent && recent.lastNotifiedAt > cutoff) continue;

        await PriceDropAlert.updateOne(
          { user: wisher._id, product: product._id },
          { $set: { lastNotifiedAt: new Date() } },
          { upsert: true }
        );

        const name = escapeHtml(product.name || 'Product');
        const pct = Math.round(((oldPrice - newPrice) / oldPrice) * 100);
        const result = await deliverEmail({
          email: wisher.email,
          subject: `Price drop: ${product.name} is now ₹${newPrice}`,
          message: `${product.name} dropped from ₹${oldPrice} to ₹${newPrice}.`,
          html: appendUnsubscribeFooter(`
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
              <h2 style="color: #333;">${name} just got cheaper</h2>
              <p>Hi ${escapeHtml(wisher.name || 'there')}, something on your wishlist dropped in price:</p>
              <p style="font-size: 18px;"><s style="color:#999;">₹${oldPrice}</s> <strong style="color:#b91c1c;">₹${newPrice}</strong> <span style="color:#16a34a;">(−${pct}%)</span></p>
              ${productUrl ? `<p><a href="${productUrl}" style="display:inline-block;background:#b91c1c;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;">View product</a></p>` : ''}
              <p style="color:#888;font-size:12px;">You received this because this product is on your wishlist. Remove it from your wishlist to stop these alerts for it.</p>
            </div>`, wisher.email),
        });
        if (result && result.success !== false) sent++; else failed++;
      } catch (sendError) {
        failed++;
        console.error(`Price-drop email failed for user ${wisher._id}:`, sendError.message);
      }
    }
    if (sent + failed > 0) console.log(`Price-drop: ${sent} email(s) sent, ${failed} not sent (check email config) for ${product.name || product._id}`);
  } catch (error) {
    console.error('Price-drop notification scan failed:', error.message);
  }
}

module.exports = { notifyPriceDrop, PriceDropAlert };
