const mongoose = require('mongoose');
const User = require('../models/User');
require('../models/Product'); // register schema for populate() when this module is used standalone
const Order = require('../models/Order');
const { sendEmail } = require('./email');
const { escapeHtml, safeHttpUrl } = require('./htmlEscape');
const EmailSuppression = require('../models/EmailSuppression');
const { appendUnsubscribeFooter } = require('./unsubscribe');

// Abandoned-cart recovery — the highest-ROI automation in ecommerce
// (industry-standard recovery rates run 5-10% of emailed carts). A shopper
// who added items and left is the warmest possible lead; without a reminder
// that revenue is simply gone.
//
// Eligibility, deliberately conservative to stay on the right side of spam:
//   - verified registered user with a non-empty cart
//   - cart last touched 24-96 hours ago (not too fresh — they may still be
//     shopping; not too stale — the moment has passed)
//   - no order in the last 24 hours (they may have bought since)
//   - no recovery email in the last 7 days (one nudge per week at most)
// Email failure never throws; the cooldown records BEFORE sending so a
// flaky SMTP can't re-nudge the same person every hour.

const COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000;      // one nudge per week
const MIN_AGE_MS = 24 * 60 * 60 * 1000;           // cart idle at least a day
const MAX_AGE_MS = 96 * 60 * 60 * 1000;           // beyond 4 days the moment is gone
const BATCH_CAP = 200;

const abandonedCartReminderSchema = new mongoose.Schema({
  user: { type: mongoose.Schema.ObjectId, ref: 'User', required: true, unique: true },
  lastSentAt: { type: Date, required: true },
}, { timestamps: true });
const AbandonedCartReminder = mongoose.models.AbandonedCartReminder
  || mongoose.model('AbandonedCartReminder', abandonedCartReminderSchema);

const buildReminderEmail = (user, items, branding, cartUrl) => {
  const rows = items.slice(0, 3).map((item) => {
    const name = escapeHtml(item.product?.name || 'Item');
    const price = item.product?.price != null ? `₹${Number(item.product.price).toLocaleString('en-IN')}` : '';
    return `<tr>
      <td style="padding: 10px 0; border-bottom: 1px solid #eee;">
        <span style="font-size: 15px; color: #222;">${name}</span>
        <span style="font-size: 13px; color: #888;"> × ${item.quantity}</span>
      </td>
      <td style="padding: 10px 0; border-bottom: 1px solid #eee; text-align: right; font-size: 15px; color: #222;">${price}</td>
    </tr>`;
  }).join('');
  const extra = items.length > 3
    ? `<p style="font-size: 13px; color: #888; margin: 8px 0 0;">and ${items.length - 3} more item${items.length - 3 === 1 ? '' : 's'}</p>`
    : '';
  const firstName = escapeHtml((user.name || 'there').split(' ')[0]);

  return `
    <div style="max-width: 600px; margin: 0 auto; font-family: 'Segoe UI', Tahoma, sans-serif; background: #ffffff;">
      <div style="background: #1a1a1a; padding: 20px 24px;">
        <span style="color: #ffffff; font-size: 18px; font-weight: 600;">${escapeHtml(branding.companyName)}</span>
      </div>
      <div style="padding: 28px 24px;">
        <h2 style="margin: 0 0 8px; font-size: 20px; color: #111;">You left something behind, ${firstName}</h2>
        <p style="margin: 0 0 20px; font-size: 14px; color: #555; line-height: 1.5;">
          These items are still in your cart — no pressure, just a friendly note in case you meant to come back.
        </p>
        <table style="width: 100%; border-collapse: collapse;">${rows}</table>
        ${extra}
        <div style="text-align: center; margin: 28px 0 8px;">
          <a href="${cartUrl}" style="display: inline-block; background: #1a1a1a; color: #ffffff; text-decoration: none; padding: 13px 34px; border-radius: 6px; font-size: 15px; font-weight: 600;">Return to your cart</a>
        </div>
        <p style="font-size: 12px; color: #999; text-align: center; margin-top: 24px; line-height: 1.5;">
          You're receiving this because you have items in your ${escapeHtml(branding.companyName)} cart.
          We send at most one reminder per week.
        </p>
      </div>
    </div>`;
};

// Lazy require to avoid a load cycle: orderEmails requires models too.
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

async function processAbandonedCarts(now = new Date(), options = {}) {
  const deliverEmail = options.sendEmail || sendEmail;
  const minAge = new Date(now.getTime() - MIN_AGE_MS);
  const maxAge = new Date(now.getTime() - MAX_AGE_MS);

  const candidates = await User.find({
    emailVerified: true,
    cartUpdatedAt: { $lte: minAge, $gte: maxAge },
    'cart.0': { $exists: true },
  }).select('_id name email cart cartUpdatedAt').populate({ path: 'cart.product', select: 'name price slug', options: { lean: true } }).limit(BATCH_CAP).lean();

  if (!candidates.length) return { attempted: 0, sent: 0 };

  // Marketing consent applies to cart nudges too: they are promotional
  // re-engagement mail under every bulk-sender regime, not order
  // transactional mail. Without this check a user who unsubscribed keeps
  // getting weekly reminders with no way out — the exact complaint-driven
  // spam-classification pattern that kills sender reputation.
  const suppressedRows = await EmailSuppression.find({
    email: { $in: candidates.map((u) => u.email) },
  }).select('email').lean();
  const suppressed = new Set(suppressedRows.map((row) => row.email));

  const branding = await loadBranding();
  const baseUrl = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  if (!baseUrl) return { attempted: 0, sent: 0 }; // without a storefront URL the email's call-to-action is broken — skip rather than send a dead link
  // Without SMTP credentials every send is a guaranteed no-op — but the
  // cooldown is recorded BEFORE sending, so each scan would burn a week of
  // nudges without a single email leaving. Skip honestly instead; nothing is
  // consumed and reminders flow the first scan after email is configured.
  if (!options.sendEmail && !process.env.SENDGRID_API_KEY) {
    console.log('Abandoned-cart: skipping scan — SENDGRID_API_KEY not configured; nothing consumed');
    return { attempted: 0, sent: 0 };
  }
  const cartUrl = safeHttpUrl(`${baseUrl}/cart`) || baseUrl;
  const orderCutoff = new Date(now.getTime() - MIN_AGE_MS);
  let sent = 0, attempted = 0;

  for (const user of candidates) {
    try {
      // Cooldown check — one nudge per week at most.
      if (suppressed.has(user.email)) continue;

      const reminder = await AbandonedCartReminder.findOne({ user: user._id }).lean();
      if (reminder && now.getTime() - new Date(reminder.lastSentAt).getTime() < COOLDOWN_MS) continue;

      // Recent-order check — they may have already bought through another path.
      const recentOrder = await Order.exists({ user: user._id, createdAt: { $gte: orderCutoff } });
      if (recentOrder) continue;

      const items = (user.cart || []).filter((item) => item.product);
      if (!items.length) continue;

      // Record the cooldown BEFORE sending so an SMTP outage can't re-nudge hourly.
      await AbandonedCartReminder.updateOne(
        { user: user._id },
        { $set: { lastSentAt: now } },
        { upsert: true }
      );

      attempted += 1;
      const result = await deliverEmail({
        email: user.email,
        subject: `You left something in your cart — ${branding.companyName}`,
        html: appendUnsubscribeFooter(buildReminderEmail(user, items, branding, cartUrl), user.email),
      });
      if (result && result.success !== false) sent += 1;
    } catch (_) {
      // individual failure must not break the batch
    }
  }
  return { attempted, sent };
}

let sweeperStarted = false;
function startAbandonedCartSweeper() {
  if (sweeperStarted) return;
  sweeperStarted = true;
  const { runSweeperGuarded } = require('./opportunisticSweep');
  const run = async () => {
    try {
      await runSweeperGuarded('abandoned-carts', async () => {
        const { attempted, sent } = await processAbandonedCarts();
        if (attempted) console.log(`Abandoned-cart recovery: ${attempted} attempt(s), ${sent} email(s) sent${sent < attempted ? ' — check email config' : ''}`);
      });
    } catch (error) {
      console.error('Abandoned-cart sweeper error:', error);
    }
  };
  const initialTimer = setTimeout(run, 60 * 1000);
  const interval = setInterval(run, 60 * 60 * 1000);
  initialTimer.unref?.();
  interval.unref?.();
}

module.exports = { processAbandonedCarts, startAbandonedCartSweeper, AbandonedCartReminder };
