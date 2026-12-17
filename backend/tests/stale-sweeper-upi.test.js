const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Money-path regression guard, the severest kind: orders with a submitted UPI
// transaction id have REAL MONEY already transferred by the customer. The
// stale-reservation sweeper auto-cancels pending/unpaid/reserved orders after
// the reservation window — and pending_verification orders matched all three
// criteria. Manual verification taking hours is the normal case, so any UPI
// order not verified within 2 hours was cancelled, and the verify endpoint
// rejects cancelled orders: paid money, dead order, no refund path.

const src = readFileSync(join(__dirname, '..', 'src', 'utils', 'orderInventory.js'), 'utf8');
const sweepStart = src.indexOf('releaseStaleOrderReservations');
const body = src.slice(sweepStart, sweepStart + 4000);

test('the sweeper excludes orders awaiting UPI verification', () => {
  assert.match(body, /\$nin: \['pending_verification', 'verifying'\]/, 'submitted-UPI and mid-verification orders are never auto-cancelled');
});

test('the exclusion sits inside the sweep query, before the OR clause', () => {
  const queryStart = body.indexOf('await Order.find({');
  const exclusion = body.indexOf("pending_verification");
  const orClause = body.indexOf('$or: [');
  assert.ok(queryStart !== -1 && exclusion > queryStart && exclusion < orClause, 'exclusion is a top-level query condition');
});
