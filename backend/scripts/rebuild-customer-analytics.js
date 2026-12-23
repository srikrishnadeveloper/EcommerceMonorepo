// Rebuilds every CustomerAnalytics record from order truth.
//
// Before 2026-12-24 the analytics money metrics (totalSpent, segments,
// lifetimeValue) counted unpaid orders: a customer who never paid could be
// segmented high_value/vip and receive marketing treatment their spend never
// earned. The computation is fixed, but existing records keep the inflated
// values until something per-user triggers a rebuild. This script rebuilds
// all of them in one pass. Detection-first, safe to re-run.

require('dotenv').config();
const mongoose = require('mongoose');
const User = require('../src/models/User');
const Order = require('../src/models/Order');
const { CustomerAnalytics } = require('../src/models/Analytics');
const AnalyticsService = require('../src/services/analyticsService');

async function main() {
  const uri = process.env.DATABASE || process.env.MONGODB_URI;
  if (!uri) {
    console.error('DATABASE env var required');
    process.exit(1);
  }
  await mongoose.connect(uri);

  const userIdsWithOrders = await Order.distinct('user');
  console.log(`rebuilding analytics for ${userIdsWithOrders.length} customers with orders`);

  let rebuilt = 0;
  let corrected = 0;
  for (const userId of userIdsWithOrders) {
    const before = await CustomerAnalytics.findOne({ userId }).lean();
    await AnalyticsService.updateCustomerAnalytics(userId);
    const after = await CustomerAnalytics.findOne({ userId }).lean();
    rebuilt += 1;
    if (before && after && before.metrics?.totalSpent !== after.metrics?.totalSpent) {
      corrected += 1;
      console.log(`  corrected user ${userId}: totalSpent ${before.metrics.totalSpent} -> ${after.metrics.totalSpent}, segments ${JSON.stringify(before.segments)} -> ${JSON.stringify(after.segments)}`);
    }
  }
  console.log(`done: ${rebuilt} rebuilt, ${corrected} had inflated money metrics corrected`);
  await mongoose.disconnect();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
