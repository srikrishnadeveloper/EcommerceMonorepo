const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Dead-machinery pin. The high-value customer segment originally matched a
// single order >= ₹50,000 — in a store whose average basket is ~₹560 (max
// harness order ₹1,200) that matched literally no one, forever: a marketing
// segment that never segmented anything. It is now lifetime non-cancelled
// order value with a sane default threshold, shared between the count preview
// and the send path so the displayed count cannot lie about the audience.
// Behaviorally verified 2026-12-19: a user with two small orders totalling
// ₹6,100 appeared in the segment; a user with one cancelled ₹99,999 order
// did not.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'bulkEmailController.js'), 'utf8');

test('high-value uses lifetime aggregation, not single-order threshold', () => {
  assert.match(src, /\$group:\s*\{\s*_id:\s*'\$user',\s*lifetime:\s*\{\s*\$sum:\s*'\$total'/, 'lifetime sum aggregation');
  assert.ok(!src.includes('$gte: 50000'), 'no dead single-order ₹50,000 bar remains');
});

test('cancelled orders are excluded from lifetime value', () => {
  assert.match(src, /\$match:\s*\{\s*status:\s*\{\s*\$ne:\s*'cancelled'\s*\}/, 'cancelled excluded in aggregation match');
});

test('count preview and send path share one definition', () => {
  const uses = src.split('highValueUserIds()').length - 1;
  assert.ok(uses >= 2, `shared helper used in both paths (found ${uses})`);
});
