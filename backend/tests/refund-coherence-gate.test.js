const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Pin for the refund coherence gate (shipped 2026-12-24): before, an unpaid
// order could be marked 'refunded' — writing refund ledger entries (amount,
// processedAt, refund totals downstream) for money that was never collected.
// Refunded means money went back out, so the gate must keep refusing unless
// the order was actually paid first.

const controller = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');

test('refuses refund when the order was never paid', () => {
  assert.match(controller, /oldPaymentStatus !== 'paid'/);
  assert.match(controller, /Cannot refund an order that was never paid/);
});

test('the refusal is a conflict, not a silent no-op or a success', () => {
  assert.match(controller, /res\.status\(409\)\.json\(\{[\s\S]{0,200}Cannot refund an order that was never paid/);
});

test('the gate runs before any refund ledger writes', () => {
  const gateIdx = controller.indexOf("oldPaymentStatus !== 'paid'");
  const ledgerIdx = controller.indexOf('order.refundInfo = {');
  assert.ok(gateIdx > -1, 'gate present');
  assert.ok(ledgerIdx > -1, 'ledger write present');
  assert.ok(gateIdx < ledgerIdx, 'gate precedes ledger write');
});

test('the legitimate paid-first path stays open', () => {
  assert.match(controller, /paymentStatus === 'refunded'/);
  assert.match(controller, /refundInfo = \{[\s\S]{0,200}processedAt/);
});
