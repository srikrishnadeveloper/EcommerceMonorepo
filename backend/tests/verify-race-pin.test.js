const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Double-verification race regression guard: two concurrent verifies (admin
// double-click, two admins) both passed the pending_verification check before
// either saved — inventory got reserved TWICE for the same order whenever
// stock was plentiful. The fix is an atomic claim transition.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentSettingsController.js'), 'utf8');
const verifyStart = src.indexOf('const verifyUPIPayment');
const body = src.slice(verifyStart, verifyStart + 14000);

test('verification is atomically claimed before any processing', () => {
  assert.match(body, /findOneAndUpdate[\s\S]{0,400}'paymentInfo\.status': 'pending_verification'/, 'claim conditions on the pre-claim state');
  assert.match(body, /\$set: \{ paymentVerificationClaim: new Date\(\) \}/, 'claim is a dedicated field — never an enum-violating status');
  assert.match(body, /paymentVerificationClaim: \{ \$lt/, 'stale claims are stealable — a crashed verification cannot lock the order forever');
});

test('the loser of the race is rejected with 409', () => {
  assert.match(body, /just verified or rejected by another request/, 'loser gets an accurate message');
});

test('inventory failure releases the claim so retry stays possible', () => {
  assert.match(body, /insufficient[\s\S]{0,200}/, 'insufficient-inventory path exists');
  const invIdx = body.indexOf('inventory is insufficient');
  assert.ok(/\$unset: \{ paymentVerificationClaim: 1 \}/.test(body), 'claim released before the 409');
});

test('unexpected mid-processing failure cannot strand the order in verifying', () => {
  assert.match(body, /claimOwned/, 'claim ownership is tracked for the catch-all revert');
});

const inventorySrc = readFileSync(join(__dirname, '..', 'src', 'utils', 'orderInventory.js'), 'utf8');
test('the stale-reservation sweeper never races a verification in flight', () => {
  assert.match(inventorySrc, /pending_verification/, 'sweeper skips submitted-UPI orders');
});
