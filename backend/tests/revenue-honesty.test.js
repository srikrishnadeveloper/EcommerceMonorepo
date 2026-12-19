// Revenue-honesty pins: the analytics service must expose collected revenue
// (paid-only) beside order value, and growth must be null-honest without a
// baseline — never a fake-precise 0%. Born 2026-12-19 when a harness probe
// showed ₹18,957 order value vs ₹2,720 actually collected.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '../src/services/analyticsService.js'), 'utf8');

test('collectedRevenue is computed paid-only in the aggregation', () => {
  assert.match(SRC, /collectedRevenue:\s*{/);
  assert.match(SRC, /\$cond:\s*\[\{\s*\$eq:\s*\['\$paymentStatus',\s*'paid'\]\s*\}/);
});

test('collectedRevenue is exposed in the returned metrics', () => {
  assert.match(SRC, /collectedRevenue:\s*current\.collectedRevenue/);
});

test('growth is null-honest without a baseline, never fake-zero', () => {
  assert.match(SRC, /revenueGrowth[\s\S]{0,200}: null/);
  assert.match(SRC, /orderGrowth[\s\S]{0,200}: null/);
  // the old dishonest form must not come back
  assert.doesNotMatch(SRC, /previous\.totalRevenue\s*>\s*0[\s\S]{0,120}:\s*0\b/);
});

test('dead originalRevenue parameter stays removed (nested $sum was invalid mongo)', () => {
  assert.doesNotMatch(SRC, /originalRevenue/);
});

test('no fabricated projections anywhere in the service', () => {
  assert.doesNotMatch(SRC, /\*\s*1\.1/);
});
