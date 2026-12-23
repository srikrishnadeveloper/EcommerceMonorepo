const BackInStockSubscription = require('../models/BackInStockSubscription');
const { sendEmail } = require('./email');
const { escapeHtml } = require('./htmlEscape');
const { appendUnsubscribeFooter } = require('./unsubscribe');

// Fire-and-forget restock notifications for one product. Called from the
// inventory paths that make stock available again (release, restore, admin
// restock). Deliberately conservative:
//  - one-shot: each signup emails exactly once, then notifiedAt is set BEFORE
//    the send so a retry/crash can never double-email;
//  - per-recipient failure isolated: one bad address can't block the rest;
//  - never throws into the inventory path that triggered it.
async function notifyBackInStock(product, options = {}) {
  const deliverEmail = options.sendEmail || sendEmail;
  try {
    if (!product?._id || !product.trackInventory) return;
    // Availability must mirror the purchase gate exactly. The previous gate
    // read getAvailableQuantity() — top-level stock only — which is
    // meaningless for variant products (their top-level quantity is
    // vestigial): a variant restock scanned as zero availability and the
    // notification silently never fired, the exact defect class the
    // subscription exists to prevent.
    const deriveInStock = require('../models/Product').deriveInStock;
    const available = typeof deriveInStock === 'function'
      ? deriveInStock(product)
      : product.inStock;
    if (!available || !product.inStock) return;

    // Pre-flight: without SMTP credentials every send is a guaranteed no-op,
    // so consuming the subscriptions would permanently burn them — customers
    // never emailed AND never retryable once email is configured. Skip the
    // scan honestly instead; subscriptions stay pending and flow the first
    // time a scan runs with working email.
    if (!options.sendEmail && !process.env.SENDGRID_API_KEY) {
      console.log(`Back-in-stock: skipping ${product.name || product._id} — SENDGRID_API_KEY not configured; subscriptions left pending`);
      return;
    }

    const pending = await BackInStockSubscription.find({ product: product._id, notifiedAt: null }).limit(200);
    if (pending.length === 0) return;

    // Suppression enforcement, same compliance class as campaigns/cart/review
    // mail: a user whose latest act was "stop emailing me" must not get this
    // notification — a spam complaint from an angry unsubscribed user costs
    // the whole store's deliverability, while a missed alert costs one sale.
    // The exception is re-opt-in: a signup that postdates the unsubscribe is
    // the user explicitly asking again for this one product, which is fresh
    // consent (createdAt is restamped on re-arm). Skipped rows stay pending —
    // they are never burned silently.
    const EmailSuppression = require('../models/EmailSuppression');
    const suppressedRows = await EmailSuppression.find({
      email: { $in: pending.map((s) => s.email) },
    }).select('email unsubscribedAt').lean();
    const suppressedAt = new Map(suppressedRows.map((row) => [row.email, row.unsubscribedAt]));
    const eligible = pending.filter((sub) => {
      const unsubAt = suppressedAt.get(sub.email);
      if (!unsubAt) return true;
      return sub.createdAt && new Date(sub.createdAt) > new Date(unsubAt);
    });
    if (eligible.length === 0) return;
    let sent = 0, attempted = 0, failed = 0;

    const storefrontUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
    const productUrl = storefrontUrl ? `${storefrontUrl}/product/${product._id}` : null;

    for (const sub of eligible) {
      try {
        // Claim before sending: if the process dies mid-loop, the worst case
        // is one missing email — never a duplicate.
        const claimed = await BackInStockSubscription.updateOne(
          { _id: sub._id, notifiedAt: null },
          { $set: { notifiedAt: new Date() } }
        );
        if (claimed.modifiedCount === 0) continue;

        const name = escapeHtml(sub.productName || product.name || 'Product');
        const result = await deliverEmail({
          email: sub.email,
          subject: `Back in stock: ${sub.productName || product.name}`,
          message: `${sub.productName || product.name} is available again.`,
          html: appendUnsubscribeFooter(`
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 24px;">
              <h2 style="color: #333;">${name} is back in stock</h2>
              <p>Good news — the item you asked about is available again. Stock moves fast, so grab it while it's there.</p>
              ${productUrl ? `<p><a href="${productUrl}" style="display:inline-block;background:#b91c1c;color:#fff;padding:12px 24px;border-radius:8px;text-decoration:none;">View product</a></p>` : ''}
              <p style="color:#888;font-size:12px;">You received this because you asked to be notified. This is a one-time email — you won't hear about this product again unless you sign up again.</p>
            </div>`, sub.email),
        });
        attempted += 1;
        if (result && result.success !== false) sent += 1; else failed += 1;
      } catch (sendError) {
        console.error(`Back-in-stock email failed for subscription ${sub._id}:`, sendError.message);
      }
    }
    // Honest accounting: claimed ≠ emailed — without SMTP credentials the send
    // layer no-ops, and "notified N" would overstate what actually happened.
    console.log(`Back-in-stock: claimed ${eligible.length} subscription(s) for ${product.name || product._id} — ${sent} email(s) sent, ${failed} not sent (check email config)`);
  } catch (error) {
    console.error('Back-in-stock notification scan failed:', error.message);
  }
}

module.exports = { notifyBackInStock };
