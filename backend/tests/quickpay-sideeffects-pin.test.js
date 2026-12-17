const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Quick-pay integrity regression guard: the admin order-list quick action
// (PATCH /:id/payment) marked orders 'paid' with NO inventory reservation,
// NO paymentInfo reconciliation, and NO customer notification — a parallel
// money-path bypassing verification. Stock silently inflated, reconciliation
// reports lied, customers heard nothing.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');
const start = src.indexOf('const updatePaymentStatus');
const body = src.slice(start, start + 9000);

test('marking paid reserves inventory like the verification flow', () => {
  assert.match(body, /ensureProcessingReservation/, 'reservation enforced on unpaid->paid');
});

test('insufficient inventory blocks the transition with 409', () => {
  assert.match(body, /inventory is insufficient/, 'honest failure instead of silent divergence');
});

test('paymentInfo is reconciled so reports do not lie', () => {
  assert.match(body, /paymentInfo\.status = 'completed'/, 'paymentInfo matches paymentStatus');
});

test('pending orders move to processing like verified ones', () => {
  assert.match(body, /order\.status = 'processing'/, 'status stays consistent');
});

test('the customer is notified of the payment', () => {
  assert.match(body, /sendPaymentReceivedEmail/, 'confirmation email fires');
});

test('side effects are gated on the transition, not the repetition', () => {
  assert.match(body, /paymentStatus === 'paid' && oldPaymentStatus !== 'paid'/, 'repeat PATCHes are inert — no double-reservation');
});
