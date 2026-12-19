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
