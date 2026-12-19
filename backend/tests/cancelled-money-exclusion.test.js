// Fleet-wide invariant: no order-money aggregation may count cancelled orders.
// Born 2026-12-19 — the same defect class surfaced FIVE times in one day
// (top customers ×2, revenue stats, repeat-customer evidence, order-list
// summary, coupon redemptions). A cancelled order's money never existed;
// counting it inflates every number the owner uses to run the business.
// This scan is the permanent guard: any future aggregation over $total
// without a cancelled exclusion fails CI.
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync, readdirSync } = require('node:fs');
const { join } = require('node:path');

test('no Order aggregation over $total lacks a cancelled exclusion', () => {
  const offenders = [];
  for (const root of ['src/controllers', 'src/services', 'src/utils']) {
    for (const f of readdirSync(join(__dirname, '..', root))) {
      if (!f.endsWith('.js')) continue;
      const p = join(__dirname, '..', root, f);
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/Order\.aggregate\(\[/g)) {
        const block = src.slice(m.index, m.index + 900);
        if (block.includes('$total') && !block.includes('cancelled')) {
          const line = src.slice(0, m.index).split('\n').length;
          offenders.push(`${root}/${f}:${line}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `money aggregations counting cancelled orders:\n${offenders.join('\n')}`);
});

test('no manual order-total summation lacks a cancelled exclusion', () => {
  // The .reduce-sum variant of the same class — caught calculateCustomerMetrics
  // inflating the 'Total Spent' tile in the customer detail modal.
  const offenders = [];
  for (const root of ['src/controllers', 'src/services', 'src/utils']) {
    for (const f of readdirSync(join(__dirname, '..', root))) {
      if (!f.endsWith('.js')) continue;
      const p = join(__dirname, '..', root, f);
      const src = readFileSync(p, 'utf8');
      for (const m of src.matchAll(/Order\.find\(/g)) {
        const block = src.slice(m.index, m.index + 500);
        if (/reduce\([\s\S]{0,120}order\.total/.test(block) && !block.includes('cancelled')) {
          const line = src.slice(0, m.index).split('\n').length;
          // refund analytics sum refundInfo.amount (money actually returned),
          // not order.total — they are not this class.
          offenders.push(`${root}/${f}:${line}`);
        }
      }
    }
  }
  assert.deepEqual(offenders, [], `manual money summations counting cancelled orders:\n${offenders.join('\n')}`);
});
