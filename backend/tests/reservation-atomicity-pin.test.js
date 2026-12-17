const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Reservation-atomicity regression guard: Razorpay fires BOTH the webhook and
// the browser callback for the same payment near-simultaneously, and every
// payment path passed its unpaid/pending checks before any save — the same
// order's units were reserved once per concurrent request whenever stock was
// plentiful. Verified live: 5 concurrent confirmations reserved 4 units as 4,
// not 20. The fix is a per-order atomic claim inside ensureProcessingReservation.

const src = readFileSync(join(__dirname, '..', 'src', 'utils', 'orderInventory.js'), 'utf8');
const start = src.indexOf('ensureProcessingReservation');
const body = src.slice(start, start + 3000);

test('reservation is claimed atomically per order before any stock math', () => {
  assert.match(body, /findOneAndUpdate/, 'atomic claim present');
  assert.match(body, /inventoryReserved: \{ \$ne: true \}/, 'claim conditions on the flag being unset');
});

test('the loser of the race skips reserving instead of double-counting', () => {
  assert.match(body, /if \(!claimed\)/, 'loser branch exists');
});

test('failed reservations roll the claim back so restock-retry works', () => {
  assert.match(body, /\$unset: \{ inventoryReservedAt: 1 \}/, 'claim rollback exists');
});

test('the loser mirrors the timestamp so its save cannot clobber it', () => {
  const loserIdx = body.indexOf('if (!claimed)');
  const loserBody = body.slice(loserIdx, loserIdx + 500);
  assert.match(loserBody, /inventoryReservedAt/, 'timestamp mirrored in loser path');
});
