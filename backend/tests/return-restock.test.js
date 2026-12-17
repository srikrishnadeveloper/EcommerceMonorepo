const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Inventory-drift regression guard: fulfillment consumes stock and nothing
// ever put it back for approved returns — every approved return silently
// shrank the merchant's sellable inventory forever. The restock must happen
// exactly once per return, atomically, even if the status is flipped.

const adminSrc = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');
const modelSrc = readFileSync(join(__dirname, '..', 'src', 'models', 'Product.js'), 'utf8');
const orderSrc = readFileSync(join(__dirname, '..', 'src', 'models', 'Order.js'), 'utf8');

const returnStart = adminSrc.indexOf('const respondToReturn');
const returnBody = adminSrc.slice(returnStart, returnStart + 6000);

test('approved returns restock inventory', () => {
  assert.ok(returnStart !== -1, 'respondToReturn exists');
  assert.match(returnBody, /status === 'approved'/, 'restock is gated on approval');
  assert.match(returnBody, /restock/, 'restock logic present');
});

test('restock is idempotent via the restocked flag', () => {
  assert.match(returnBody, /!order\.returnRequest\.restocked/, 'guarded by the restocked flag');
  assert.match(returnBody, /restocked = true/, 'flag is set after restocking');
  assert.match(orderSrc, /restocked:[\s\S]{0,120}default: false/, 'order schema persists the flag');
});

test('variant products use the atomic variant restock', () => {
  assert.match(returnBody, /restockVariantInventory/, 'controller uses variant-aware restock');
  assert.match(modelSrc, /restockVariantInventory = async function/, 'model exposes the atomic variant method');
  const methodStart = modelSrc.indexOf('restockVariantInventory = async function');
  const methodBody = modelSrc.slice(methodStart, methodStart + 2500);
  assert.match(methodBody, /findOneAndUpdate/, 'variant restock is an atomic write');
  assert.match(methodBody, /\$add/, 'stock increments rather than being read-modify-written');
});

test('a failing item cannot block the return decision or other items', () => {
  assert.match(returnBody, /catch \(restockError\)/, 'per-item failure is contained');
});
