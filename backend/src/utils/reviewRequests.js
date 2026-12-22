const Order = require('../models/Order');
require('../models/User'); // register schema for populate()
const Review = require('../models/Review');
require('../models/Product'); // register schema for populate()
const { sendEmail } = require('./email');
const { escapeHtml } = require('./htmlEscape');
const EmailSuppression = require('../models/EmailSuppression');
const { appendUnsubscribeFooter } = require('./unsubscribe');

// Post-delivery review requests — the missing conversion loop. Reviews drive
// purchase decisions, but nobody writes one unprompted; the proven pattern is
// a single well-timed ask a few days after delivery (long enough to have used
// the product, soon enough to remember the purchase).
//
// Deliberately conservative:
//   - exactly ONE request per order, ever (flag on the order itself)
//   - only products the customer hasn't already reviewed are mentioned
//   - only registered users (reviews require an account anyway)
//   - 3-10 days after actual delivery; older orders are abandoned, not nagged
// Email failure never throws; the per-order flag records BEFORE sending.

const MIN_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_AGE_MS = 10 * 24 * 60 * 60 * 1000;
const BATCH_CAP = 100;

const loadBranding = async () => {
  try {
    const SiteConfig = require('../models/SiteConfig');
    const siteConfig = await SiteConfig.findOne({ key: 'all' }).lean();
    const name = siteConfig?.config?.branding?.name || siteConfig?.config?.branding?.siteName || 'NutriNuts';
    return { companyName: name };
  } catch (_) {
    return { companyName: 'NutriNuts' };
  }
};

async function processReviewRequests(now = new Date(), options = {}) {
  const deliverEmail = options.sendEmail || sendEmail;
  const minAge = new Date(now.getTime() - MIN_AGE_MS);
  const maxAge = new Date(now.getTime() - MAX_AGE_MS);

  const orders = await Order.find({
    status: 'delivered',
    user: { $ne: null },
    reviewRequestSentAt: { $exists: false },
    'shippingInfo.actualDelivery': { $lte: minAge, $gte: maxAge },
  }).populate('user', 'name email').populate('items.product', 'name slug').limit(BATCH_CAP);

  if (!orders.length) return { attempted: 0, sent: 0 };

  // Review solicitations are promotional engagement mail, not order
  // transactional mail — suppression and an opt-out mechanism are mandatory
  // under bulk-sender rules, same as cart nudges and campaigns.
  const suppressedRows = await EmailSuppression.find({
    email: { $in: orders.map((o) => o.user?.email).filter(Boolean) },
  }).select('email').lean();
  const suppressed = new Set(suppressedRows.map((row) => row.email));

  const branding = await loadBranding();
  const baseUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!baseUrl) return { attempted: 0, sent: 0 }; // dead call-to-action is worse than no email
  // reviewRequestSentAt is written BEFORE the send — exactly-once per order —
  // so with no SMTP credentials every scan permanently burns the one review
  // request each order will ever get. Skip honestly; nothing is consumed and
  // requests flow the first scan after email is configured.
  if (!options.sendEmail && !process.env.SENDGRID_API_KEY) {
    console.log('Review-requests: skipping scan — SENDGRID_API_KEY not configured; nothing consumed');
    return { attempted: 0, sent: 0 };
  }
  let sent = 0, attempted = 0;

  for (const order of orders) {
    try {
      const customer = order.user;
      if (!customer?.email) continue;
      if (suppressed.has(customer.email)) continue;

      // Only ask about products not already reviewed by this customer.
      const productIds = (order.items || []).map((i) => i.product?._id).filter(Boolean);
      if (!productIds.length) continue;
      const already = await Review.find({ user: customer._id, product: { $in: productIds } }).select('product').lean();
      const reviewedSet = new Set(already.map((r) => r.product.toString()));
      const pendingItems = order.items.filter((i) => i.product && !reviewedSet.has(i.product._id.toString()));
      if (!pendingItems.length) continue;

      // Record BEFORE sending — exactly one request per order, even if SMTP flakes.
      // updateOne rather than save(): a full-document save re-validates every
      // required field, and legacy orders that predate schema additions would
      // fail validation and get retried forever without ever sending.
      await Order.updateOne({ _id: order._id }, { $set: { reviewRequestSentAt: now } });

      const rows = pendingItems.slice(0, 4).map((item) => {
        const url = `${baseUrl}/product/${item.product.slug || item.product._id}`;
        return `<tr><td style="padding: 10px 0; border-bottom: 1px solid #eee;">
          <a href="${url}" style="color: #1a1a1a; font-size: 15px; text-decoration: none;">${escapeHtml(item.product.name || 'Your item')}</a>
        </td><td style="padding: 10px 0; border-bottom: 1px solid #eee; text-align: right;">
          <a href="${url}" style="color: #b45309; font-size: 13px; text-decoration: none; font-weight: 600;">Write a review →</a>
        </td></tr>`;
      }).join('');
      const firstName = escapeHtml((customer.name || 'there').split(' ')[0]);

      attempted += 1;
      let html = `
          <div style="max-width: 600px; margin: 0 auto; font-family: 'Segoe UI', Tahoma, sans-serif; background: #ffffff;">
            <div style="background: #1a1a1a; padding: 20px 24px;">
              <span style="color: #ffffff; font-size: 18px; font-weight: 600;">${escapeHtml(branding.companyName)}</span>
            </div>
            <div style="padding: 28px 24px;">
              <h2 style="margin: 0 0 8px; font-size: 20px; color: #111;">How is everything tasting, ${firstName}?</h2>
              <p style="margin: 0 0 20px; font-size: 14px; color: #555; line-height: 1.5;">
                Your order was delivered a few days ago. A quick honest review helps other shoppers choose —
                and tells us what to keep doing or fix.
              </p>
              <table style="width: 100%; border-collapse: collapse;">${rows}</table>
              <p style="font-size: 12px; color: #999; text-align: center; margin-top: 24px; line-height: 1.5;">
                You receive exactly one review request per order — this is the only one for this purchase.
              </p>
            </div>
          </div>`;
      const result = await deliverEmail({
        email: customer.email,
        subject: `How are you liking your order, ${firstName}?`,
        html: appendUnsubscribeFooter(html, customer.email),
      });
      if (result && result.success !== false) sent += 1;
    } catch (_) {
      // individual failure must not break the batch
    }
  }
  return { attempted, sent };
}

let sweeperStarted = false;
function startReviewRequestSweeper() {
  if (sweeperStarted) return;
  sweeperStarted = true;
  const { runSweeperGuarded } = require('./opportunisticSweep');
  const run = async () => {
    try {
      await runSweeperGuarded('review-requests', async () => {
        const { attempted, sent } = await processReviewRequests();
        if (attempted) console.log(`Review requests: ${attempted} attempt(s), ${sent} email(s) sent${sent < attempted ? ' — check email config' : ''}`);
      });
    } catch (error) {
      console.error('Review-request sweeper error:', error);
    }
  };
  const initialTimer = setTimeout(run, 90 * 1000);
  const interval = setInterval(run, 60 * 60 * 1000);
  initialTimer.unref?.();
  interval.unref?.();
}

module.exports = { processReviewRequests, startReviewRequestSweeper };
