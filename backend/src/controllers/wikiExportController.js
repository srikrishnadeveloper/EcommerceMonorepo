const Order = require('../models/Order');
const User = require('../models/User');
const {
  buildBusinessDigestMarkdown,
  writeWikiMarkdownToGitHub,
  wikiPathForDate,
} = require('../utils/wikiExport');
const { ownerLocalDateString, ownerLocalDaysAgo, ownerLocalDayRangeUtc } = require('../utils/localDate');

function dateRangeFor(dateParam) {
  // The business day is the owner's IST calendar day, not the UTC day: a
  // UTC-midnight window counts the first 5.5 IST morning hours into the
  // previous day's digest and splits late-evening trading across two days.
  const dateStr = dateParam || ownerLocalDateString(new Date());
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dateStr))) return null;
  return ownerLocalDayRangeUtc(dateStr);
}

async function gatherDailyStats(start, end) {
  const createdWindow = { createdAt: { $gte: start, $lt: end } };
  const [orders, newCustomers, crashGroupsActive, crashGroupsNew] = await Promise.all([
    Order.find(createdWindow).select('total status paymentStatus couponCode items').lean(),
    User.countDocuments(createdWindow),
    // Store reliability signals: crash groups ACTIVE that day (lastSeenAt in
    // window) vs FIRST seen that day. Occurrence counts are cumulative across
    // days, so per-day occurrence attribution would be dishonest — distinct
    // signatures are exact.
    require('../models/ClientError').countDocuments({ lastSeenAt: { $gte: start, $lt: end } }),
    require('../models/ClientError').countDocuments({ firstSeenAt: { $gte: start, $lt: end } }),
  ]);
  // Inventory health: the owner should learn about sellout risk in the daily
  // digest, not by discovering dead listings. Same shared computation as the
  // admin analytics endpoint — the two can never drift apart.
  const { computeInventoryHealth } = require('../utils/inventoryHealth');
  const inventory = await computeInventoryHealth(require('../models/Product'));
  // The owner's action queue: UPI payments customers have claimed (UTR
  // submitted) that nobody has verified yet. NOT window-scoped — these
  // accumulate across days until verified or rejected, so the digest reports
  // the full outstanding queue regardless of when each order was placed.
  const verificationQueue = await Order.find({
    'paymentInfo.status': 'pending_verification',
    status: { $ne: 'cancelled' },
  }).select('total').lean();

  const revenueOrders = orders.filter((order) => order.status !== 'cancelled');
  const revenue = revenueOrders.reduce((sum, order) => sum + (order.total || 0), 0);
  // Honest accounting: order value is not collected money. Manual-UPI orders
  // sit unpaid until the owner verifies the transfer, so the digest must not
  // let the wiki brain remember order volume as cash in hand.
  const collectedRevenue = revenueOrders
    .filter((order) => order.paymentStatus === 'paid')
    .reduce((sum, order) => sum + (order.total || 0), 0);
  const statusBreakdown = {};
  for (const order of orders) {
    statusBreakdown[order.status] = (statusBreakdown[order.status] || 0) + 1;
  }
  const productUnits = new Map();
  for (const order of revenueOrders) {
    for (const item of order.items || []) {
      if (!item.name) continue;
      productUnits.set(item.name, (productUnits.get(item.name) || 0) + (item.quantity || 0));
    }
  }
  const topProducts = [...productUnits.entries()]
    .map(([name, units]) => ({ name, units }))
    .sort((a, b) => b.units - a.units)
    .slice(0, 10);

  return {
    date: start.toISOString(),
    orders: orders.length,
    cancelled: statusBreakdown.cancelled || 0,
    revenue,
    collectedRevenue,
    averageOrderValue: revenueOrders.length ? revenue / revenueOrders.length : 0,
    newCustomers,
    couponRedemptions: revenueOrders.filter((order) => order.couponCode).length,
    crashGroupsActive,
    crashGroupsNew,
    inventory,
    pendingVerificationCount: verificationQueue.length,
    pendingVerificationValue: verificationQueue.reduce((sum, order) => sum + (order.total || 0), 0),
    statusBreakdown,
    topProducts,
  };
}

// GET/POST /api/admin/wiki-export/daily — aggregate-only business digest,
// optionally written to the owner's wiki repo when write=true.
const exportDailyDigest = async (req, res) => {
  try {
    const source = { ...(req.query || {}), ...(req.body || {}) };
    if (source.date && !/^\d{4}-\d{2}-\d{2}$/.test(String(source.date))) {
      return res.status(400).json({ success: false, message: 'date must be YYYY-MM-DD' });
    }
    const range = dateRangeFor(source.date);
    if (!range) {
      return res.status(400).json({ success: false, message: 'Invalid date' });
    }

    const stats = await gatherDailyStats(range.start, range.end);
    const markdown = buildBusinessDigestMarkdown(stats);
    const wantsWrite = source.write === true || source.write === 'true' || source.write === '1';

    const data = {
      markdown,
      path: wikiPathForDate(stats.date),
      privacy: { aggregatesOnly: true, customerDataIncluded: false },
    };
    if (wantsWrite) {
      try {
        data.github = await writeWikiMarkdownToGitHub(markdown, stats.date);
      } catch (writeError) {
        return res.status(502).json({ success: false, message: writeError.message, data });
      }
    }
    return res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Wiki export error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// Automatic daily export — when JOS_WIKI_GITHUB_TOKEN and JOS_WIKI_REPO are
// configured, write the previous day's digest to the wiki shortly after
// midnight UTC and once at startup if today's write is still pending.
// In-memory state only: re-writing the same date overwrites identical
// content, so restarts cannot produce duplicates.
let wikiSchedulerStarted = false;
let lastExportedDate = null;

async function runScheduledWikiExport() {
  if (!process.env.JOS_WIKI_GITHUB_TOKEN || !process.env.JOS_WIKI_REPO) return;
  try {
    const dateIso = ownerLocalDaysAgo(new Date(), 1);
    if (lastExportedDate === dateIso) return;

    // Only export once the owner's day has fully ended — after 00:30 IST,
    // which is 19:00 UTC the previous day (the scheduler ticks hourly, so a
    // simple UTC-hour gate suffices: before 19:00 UTC the IST date hasn't
    // even rolled, and the dateIso check handles the rest).
    if (new Date().getUTCHours() < 19) return;

    const range = dateRangeFor(dateIso);
    const stats = await gatherDailyStats(range.start, range.end);
    const markdown = buildBusinessDigestMarkdown(stats);
    await writeWikiMarkdownToGitHub(markdown, stats.date);
    lastExportedDate = dateIso;
    console.log(`Wiki digest auto-exported for ${dateIso}`);
  } catch (error) {
    console.error('Scheduled wiki export failed:', error.message);
  }
}

function startDailyWikiExportScheduler() {
  if (wikiSchedulerStarted) return;
  wikiSchedulerStarted = true;
  const initialTimer = setTimeout(runScheduledWikiExport, 60 * 1000);
  const interval = setInterval(runScheduledWikiExport, 60 * 60 * 1000);
  initialTimer.unref?.();
  interval.unref?.();
}

module.exports = { exportDailyDigest, startDailyWikiExportScheduler };
