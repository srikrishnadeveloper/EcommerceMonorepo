const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Inventory-drift regression guard: processing→delivered is a legal direct
// transition, but consumption only happened on the shipped transition. A
// directly-delivered order hit its terminal state with the reservation still
// locked — those units stayed unpurchasable forever, invisible shrink.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');

test('direct delivery finalizes inventory consumption', () => {
  const deliveredIdx = src.indexOf("if (status === 'delivered')");
  assert.ok(deliveredIdx !== -1, 'delivered branch exists');
  const branch = src.slice(deliveredIdx, deliveredIdx + 1200);
  assert.match(branch, /consumeReservationForFulfilledOrder|consumeOrderInventory/, 'consumption happens on delivery when never shipped');
  assert.match(branch, /!order\.inventoryUpdated/, 'guarded so shipped orders never double-consume');
});
