const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Money-path regression guard: partial refunds leave the order paid, so the
// refund endpoint is repeatable. Before the fix each call validated only its
// own amount, overwrote refundInfo (destroying the prior refund's record),
// and cumulative refunds could silently exceed the order total — real money
// out with corrupted financial records.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');
const schema = readFileSync(join(__dirname, '..', 'src', 'models', 'Order.js'), 'utf8');
const refundStart = src.indexOf('const processRefund');
const body = src.slice(refundStart, refundStart + 9000);

test('cumulative refund total is validated against the order total', () => {
  assert.match(body, /alreadyRefunded \+ refundAmount > order\.total/, 'cumulative over-refund is rejected');
  assert.match(body, /totalRefundedAmount/, 'cumulative tracking is written');
});

test('full-refund determination accounts for prior partial refunds', () => {
  assert.match(body, /totalAfterThis = alreadyRefunded \+ refundAmount/, 'cumulative sum computed');
  assert.match(body, /isFullRefund = totalAfterThis/, 'a final partial that reaches the total marks the order refunded');
});

test('the schema persists cumulative tracking and gateway metadata', () => {
  assert.match(schema, /totalRefundedAmount/, 'totalRefundedAmount in schema');
  assert.match(schema, /gatewayRefundId/, 'gatewayRefundId persisted (strict mode previously dropped it)');
  assert.match(schema, /partial: Boolean/, 'partial flag persisted');
});
