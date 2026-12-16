const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Money-path regression guard: order cancellation must be a single conditional
// write. A read-then-write cancel races payment verification — a payment
// completing mid-cancel had its 'processing' status silently overwritten back
// to cancelled (money captured, order dead, no review flag).

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'orderController.js'), 'utf8');
const cancelStart = src.indexOf('const cancelMyOrder');
const cancelBody = src.slice(cancelStart, cancelStart + 3000);

test('cancelMyOrder claims cancellation atomically with a conditional update', () => {
  assert.ok(cancelStart !== -1, 'cancelMyOrder exists');
  assert.match(cancelBody, /findOneAndUpdate/, 'uses an atomic conditional write');
  assert.match(cancelBody, /status:\s*'pending'/, 'the write is conditioned on pending status');
  assert.match(cancelBody, /paymentStatus:\s*\{ \$ne: 'paid' \}/, 'paid orders can never be cancelled into the void');
});

test('cancelMyOrder does not decide cancellation from a stale read', () => {
  // The vulnerable pattern: findOne first, then branch on order.status from
  // that snapshot, then save(). After the atomic fix the only findOne is the
  // post-failure lookup for the error message.
  const firstFindOne = cancelBody.indexOf('await Order.findOne({');
  const atomicWrite = cancelBody.indexOf('findOneAndUpdate');
  assert.ok(atomicWrite !== -1, 'atomic write present');
  assert.ok(firstFindOne === -1 || firstFindOne > atomicWrite, 'no read-decide-write sequence before the atomic claim');
});
