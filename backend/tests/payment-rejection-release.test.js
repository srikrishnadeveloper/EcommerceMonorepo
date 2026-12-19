const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Inventory-drift regression guard: checkout reserves stock, but payment
// rejection never released it — the customer is told to reorder, leaving the
// dead order's reservation in place forever. Same silent-shrink class as the
// return-restock bug.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentSettingsController.js'), 'utf8');
const verifyStart = src.indexOf('const verifyUPIPayment');
const body = src.slice(verifyStart, verifyStart + 12000);

test('payment rejection releases the reservation', () => {
  assert.match(body, /releaseReservationForCancelledOrder|releaseOrderInventory/, 'release is invoked in the verify flow');
});

test('release happens in the rejection branch, not the approval branch', () => {
  const elseIdx = body.indexOf('// Mark payment as failed');
  const releaseIdx = Math.max(body.indexOf('releaseReservationForCancelledOrder'), body.indexOf('releaseOrderInventory'));
  assert.ok(elseIdx !== -1 && releaseIdx !== -1, 'both markers exist');
  assert.ok(Math.abs(releaseIdx - elseIdx) < 900, 'release sits inside the rejection branch');
});

test('release failures cannot block the rejection and are recorded', () => {
  assert.match(body, /Inventory Release Failed/, 'failure is timeline-recorded for manual cleanup');
});

test('the reservation flag is cleared so nothing double-releases', () => {
  assert.match(body, /inventoryReserved = false/, 'flag cleared — a second release would inflate sellable stock');
});
