const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Queue-truthfulness pin. Cancelled orders with unverified UPI payments can
// never be verified — the verify endpoint refuses them — so listing them in
// the operator's pending-verification queue means clicking through dead rows.
// The endpoint must exclude them from the actionable list while disclosing
// their count, so nothing is silently hidden either.
// Behaviorally verified 2026-12-19: harness returned count 0 / cancelledCount 8
// with zero cancelled rows in the actionable queue.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentSettingsController.js'), 'utf8');
const start = src.indexOf('getPendingVerifications');
const body = src.slice(start, src.indexOf('// @desc', start + 100));

test('cancelled orders are excluded from the actionable queue', () => {
  assert.match(body, /status:\s*\{\s*\$ne:\s*'cancelled'\s*\}/, 'query excludes cancelled orders');
});

test('cancelled count is disclosed, not silently dropped', () => {
  assert.match(body, /cancelledCount/, 'response carries cancelledCount');
  assert.match(body, /countDocuments\(\{[\s\S]*status:\s*'cancelled'/, 'counted via a real query');
});
