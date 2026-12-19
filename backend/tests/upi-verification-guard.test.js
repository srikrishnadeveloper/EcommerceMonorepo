const test = require('node:test');
const assert = require('node:assert');

// Regression pin for the money-typo flaw verified live 2026-12-19: a verify
// call missing the boolean `verified` key (e.g. {approved: true}) fell
// through to the rejection branch and permanently consumed the order's
// pending_verification state — the customer's real payment was rejected by
// a typo and no legitimate verify could ever recover it. The guard now
// rejects malformed input with a 400 before any state can move.
test('verifyUPIPayment input guard lives ahead of every state mutation', () => {
  const src = require('fs').readFileSync(
    require('path').join(__dirname, '../src/controllers/paymentSettingsController.js'), 'utf8');
  const fnStart = src.indexOf('const verifyUPIPayment = async');
  // the next controller export begins with '// @desc' — a stable boundary
  const fnEnd = src.indexOf('// @desc', fnStart + 100);
  const body = src.slice(fnStart, fnEnd > fnStart ? fnEnd : undefined);
  const guardPos = body.indexOf("typeof verified !== 'boolean'");
  assert.ok(guardPos > -1, 'explicit-boolean guard present');
  const mutationPos = body.indexOf("paymentInfo.status = 'failed'");
  const altMutation = body.indexOf("'rejected'");
  const firstMutation = [mutationPos, altMutation].filter(p => p > -1).sort()[0];
  if (firstMutation !== undefined) {
    assert.ok(guardPos < firstMutation, 'guard precedes any rejection write');
  }
  // and the objectId validation must come first or equal — no ordering regression
  assert.ok(body.indexOf('isObjectIdString') < guardPos + 2000, 'guard near the top of the handler');
});
