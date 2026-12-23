const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Refund-liability visibility pins: a cancelled paid order means the store
// owes the customer money, but the owner alert is email-only — and email
// silently no-ops when SendGrid is unconfigured (the production state).
// The refundDue list filter is the only UI surface where owed money is
// visible. The schema default puts cancellation.refundStatus 'pending' on
// never-cancelled orders too, so the filter must pin all three conditions
// or the queue fills with noise.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');

test('refundDue filter exists on the orders list endpoint', () => {
  assert.match(src, /req\.query\.refundDue === 'true'/, 'refundDue query param honored');
});

test('the filter pins all three liability conditions — not just the noisy refundStatus default', () => {
  const blockStart = src.indexOf("req.query.refundDue === 'true'");
  const block = src.slice(blockStart, blockStart + 300);
  assert.match(block, /filter\.status = 'cancelled'/, 'status pinned to cancelled');
  assert.match(block, /filter\.paymentStatus = 'paid'/, 'payment pinned to paid');
  assert.match(block, /cancellation\.refundStatus/, 'refund status pinned pending');
});

test('the filter overrides rather than combines with user-supplied status filters', () => {
  // refundDue is a preset: a user filtering status=delivered AND refundDue
  // must get the liability set, not an impossible intersection.
  const filterStart = src.indexOf('const filter = {};');
  const refundDuePos = src.indexOf("req.query.refundDue === 'true'");
  const datePos = src.indexOf('if (dateFrom || dateTo)', filterStart);
  assert.ok(refundDuePos > filterStart && refundDuePos < datePos, 'refundDue evaluated after the basic filters, overriding them');
});
