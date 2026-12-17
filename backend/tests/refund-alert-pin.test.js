const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Refund obligations are the most time-sensitive money events in the store:
// money owed to a customer that nobody knows about. The alerts were added
// after audit found cancellations and payment-reconciliation states were
// invisible without polling the admin panel. A future refactor that drops
// them must fail loudly here rather than silently in production.
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('single-order cancellation path alerts the owner on refund obligations', () => {
  const src = read('src/controllers/adminOrderController.js');
  assert.match(src, /notifyOwnerOfRefundDue/, 'helper missing — refund alerts were removed or renamed');
  // both single and bulk paths must use the shared helper
  const uses = src.match(/notifyOwnerOfRefundDue\(order\)/g) || [];
  assert.ok(uses.length >= 2, `expected helper use in single AND bulk paths, found ${uses.length}`);
});

test('payment reconciliation states alert the owner', () => {
  const src = read('src/controllers/paymentController.js');
  assert.match(src, /notifyOwnerOfReconciliation/, 'reconciliation alert helper missing');
  const uses = src.match(/notifyOwnerOfReconciliation\(order,/g) || [];
  assert.ok(uses.length >= 2, `expected alerts for BOTH conflict types, found ${uses.length}`);
});

test('bulk cancellation releases coupon redemptions like the single path', () => {
  const src = read('src/controllers/adminOrderController.js');
  const releases = src.match(/releaseRedemptionForOrder\(order\)/g) || [];
  assert.ok(releases.length >= 2, `expected coupon release in both cancel paths, found ${releases.length}`);
});
