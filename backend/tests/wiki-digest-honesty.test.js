// Wiki-digest honesty pins: the daily business digest exported to the owner's
// wiki brain is how the store remembers itself — the numbers in it must be
// exactly true. Born 2026-12-19: the digest exists at the intersection of the
// two flagship systems (store -> wiki brain), and a cancelled order's coupon
// was being remembered as a redemption.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { buildBusinessDigestMarkdown } = require('../src/utils/wikiExport');

const ctl = readFileSync(join(__dirname, '..', 'src', 'controllers', 'wikiExportController.js'), 'utf8');

test('cancelled-order coupons are not remembered as redemptions', () => {
  assert.match(ctl, /couponRedemptions: revenueOrders\.filter/, 'redemptions count only non-cancelled orders');
  assert.doesNotMatch(ctl, /couponRedemptions: orders\.filter/);
});

test('cancelled orders are excluded from revenue but reported as a count', () => {
  assert.match(ctl, /revenueOrders = orders\.filter\(\(order\) => order\.status !== 'cancelled'\)/);
  assert.match(ctl, /cancelled: statusBreakdown\.cancelled \|\| 0/);
});

test('behavioral: the markdown states order value and collected revenue as distinct truths', () => {
  const md = buildBusinessDigestMarkdown({
    date: '2026-12-19T00:00:00.000Z',
    orders: 3,
    revenue: 1500,
    collectedRevenue: 500,
    averageOrderValue: 500,
    newCustomers: 1,
    cancelled: 1,
    couponRedemptions: 2,
    statusBreakdown: { pending: 2, cancelled: 1 },
    topProducts: [{ name: 'Almonds', units: 4 }],
  });
  assert.match(md, /₹1500\.00 in order value/);
  assert.match(md, /₹500\.00 collected, the rest pending payment verification/);
  assert.match(md, /\| Collected revenue \| ₹500\.00 \|/);
  assert.match(md, /\| Cancelled orders \| 1 \|/);
  // privacy: the digest never carries customer identity — only aggregates
  assert.match(md, /only aggregate counts and product names/);
});

test('behavioral: unknown collection figures render as unknown, never as silently-assumed-collected', () => {
  const md = buildBusinessDigestMarkdown({
    date: '2026-12-19T00:00:00.000Z',
    orders: 1,
    revenue: 800,
    averageOrderValue: 800,
    newCustomers: 0,
    cancelled: 0,
    couponRedemptions: 0,
    statusBreakdown: {},
    topProducts: [],
  });
  assert.match(md, /unknown \(pre-split export\)/);
  assert.doesNotMatch(md, /₹800\.00 collected/);
});

test('behavioral: fully-collected days do not cry pending', () => {
  const md = buildBusinessDigestMarkdown({
    date: '2026-12-19T00:00:00.000Z',
    orders: 1,
    revenue: 800,
    collectedRevenue: 800,
    averageOrderValue: 800,
    newCustomers: 0,
    cancelled: 0,
    couponRedemptions: 0,
    statusBreakdown: {},
    topProducts: [],
  });
  assert.doesNotMatch(md, /pending payment verification/);
});
