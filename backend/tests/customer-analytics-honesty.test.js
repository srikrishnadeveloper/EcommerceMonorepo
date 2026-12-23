// Customer-analytics honesty pins. Born 2026-12-19: the admin customer
// console fabricated engagement — totalSessions was literally Math.random(),
// averageSessionDuration was a hardcoded string, registration timestamps were
// presented as "last active", and "active this week" counted signups rather
// than activity. Fiction-as-measurement in a production operations console.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

const SRC = readFileSync(join(__dirname, '..', 'src', 'controllers', 'customerController.js'), 'utf8');

test('no fabricated session metrics anywhere in the controller', () => {
  assert.doesNotMatch(SRC, /Math\.random/, 'random data must never be presented as metrics');
  assert.doesNotMatch(SRC, /totalSessions/);
  assert.doesNotMatch(SRC, /averageSessionDuration/);
  assert.doesNotMatch(SRC, /activityMetrics/);
});

test('lastActive derives from real order activity, falling back to registration', () => {
  assert.match(SRC, /lastOrder && lastOrder\.createdAt > registrationTs/);
  assert.doesNotMatch(SRC, /lastActive: customer\._id\.getTimestamp\(\)/);
});

test('activeThisWeek counts customers with non-cancelled orders this week, not signups', () => {
  assert.match(SRC, /Order\.distinct\('user', \{\s*createdAt: \{ \$gte: thisWeek \}/);
  assert.match(SRC, /status: \{ \$ne: 'cancelled' \}/);
  // the old registration-proxy must not come back
  assert.doesNotMatch(SRC, /activeThisWeek[^\n]*countDocuments\(\{ _id: \{ \$gte: thisWeekOid/);
});

test('top customers by spending exclude cancelled orders — cancelled money is not revenue', () => {
  const topStart = SRC.indexOf('topCustomersBySpending = await Order.aggregate');
  const block = SRC.slice(topStart, topStart + 700);
  // Evolved 2026-12-24: the aggregation now additionally pins paymentStatus
  // 'paid' (unpaid money is not spending either). The assertion accepts the
  // strengthened match — cancelled exclusion must survive in whatever shape.
  assert.match(block, /\$ne: 'cancelled'/);
  assert.match(block, /paymentStatus: 'paid'/);
});
