const BackInStockSubscription = require('../models/BackInStockSubscription');
const { sendEmail } = require('./email');
const { escapeHtml } = require('./htmlEscape');

// Fire-and-forget restock notifications for one product. Called from the
// inventory paths that make stock available again (release, restore, admin
// restock). Deliberately conservative:
//  - one-shot: each signup emails exactly once, then notifiedAt is set BEFORE
//    the send so a retry/crash can never double-email;
//  - per-recipient failure isolated: one bad address can't block the rest;
//  - never throws into the inventory path that triggered it.
async function notifyBackInStock(product) {
  try {
    if (!product?._id || !product.trackInventory) return;
    const available = typeof product.getAvailableQuantity === 'function'
      ? product.getAvailableQuantity()
      : Math.max(0, (product.stockQuantity || 0) - (product.reservedQuantity || 0));
    if (available <= 0 || !product.inStock) return;

    const pending = await BackInStockSubscription.find({ product: product._id, notifiedAt: null }).limit(200);
    if (pending.length === 0) return;

    const storefrontUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const productUrl = storefrontUrl ? `${storefrontUrl}/product/${product._id}` : null;

    for (const sub of pending) {
      try {
        // Claim before sending: if the process dies mid-loop, the worst case
        // is one missing email — never a duplicate.
        const claimed = await BackInStockSubscription.updateOne(
          { _id: sub._id, notifiedAt: null },
          { $set: { notifiedAt: new Date() } }
        );
        if (claimed.modifiedCount === 0) continue;

        const name = escapeHtml(sub.productName || product.name || 'Product');
        await sendEmail({
          email: sub.email,
          subject: `Back in stock: ${sub.productName || product.name}`,
          message: `${sub.productName || product.name} is available again.`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
              <h2 style="color: #333;">${name} is back in stock</h2>
              <p>Good news — the item you asked about is available again. Stock moves fast, so grab it while it's there.</p>
              ${productUrl ? `<p><a href="${productUrl}" style="display:inline-block;background:#b91c1c;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;">View product</a></p>` : ''}
              <p style="color:#888;font-size:12px;">You received this because you asked to be notified. This is a one-time email — you won't hear about this product again unless you sign up again.</p>
            </div>`,
        });
      } catch (sendError) {
        console.error(`Back-in-stock email failed for subscription ${sub._id}:`, sendError.message);
      }
    }
    console.log(`Back-in-stock: notified ${pending.length} subscriber(s) for ${product.name || product._id}`);
  } catch (error) {
    console.error('Back-in-stock notification scan failed:', error.message);
  }
}

module.exports = { notifyBackInStock };
