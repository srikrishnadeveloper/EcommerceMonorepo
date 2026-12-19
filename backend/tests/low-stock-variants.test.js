const test = require('node:test');
const assert = require('node:assert/strict');
const { computeVariantLowStock } = require('../src/utils/orderInventory');

// Per-variant low-stock alerting: consumption moves variant counters, so a
// base-level check can never fire correctly for variant products — verified
// in the harness that variant products either alerted once-ever or never.
// These pins lock the per-variant semantics.

const variantProduct = (variants, extra = {}) => ({
  name: 'Mixed nuts',
  lowStockThreshold: 2,
  lowStockAlertedVariants: [],
  variants,
  ...extra,
});

test('a newly low variant is detected with its exact availability', () => {
  const v = { _id: 'v1', size: '1kg', stockQuantity: 2, reservedQuantity: 1, inStock: true };
  const { newlyLow, nextAlerted } = computeVariantLowStock(variantProduct([v]));
  assert.equal(newlyLow.length, 1);
  assert.equal(newlyLow[0].available, 1);
  assert.deepEqual(nextAlerted, ['v1']);
});

test('a healthy sibling variant does not alert', () => {
  const low = { _id: 'v1', size: '1kg', stockQuantity: 2, reservedQuantity: 0, inStock: true };
  const plenty = { _id: 'v2', size: '250g', stockQuantity: 50, reservedQuantity: 0, inStock: true };
  const { newlyLow, nextAlerted } = computeVariantLowStock(variantProduct([low, plenty]));
  assert.equal(newlyLow.length, 1);
  assert.deepEqual(nextAlerted.sort(), ['v1', 'v2'].sort().filter((x) => x === 'v1'));
});

test('an already-alerted variant does not re-alert on the same crossing', () => {
  const v = { _id: 'v1', size: '1kg', stockQuantity: 1, reservedQuantity: 0, inStock: true };
  const { newlyLow, nextAlerted } = computeVariantLowStock(variantProduct([v], { lowStockAlertedVariants: ['v1'] }));
  assert.equal(newlyLow.length, 0);
  assert.deepEqual(nextAlerted, ['v1']);
});

test('recovery above the threshold re-arms the alert for the next crossing', () => {
  const v = { _id: 'v1', size: '1kg', stockQuantity: 10, reservedQuantity: 0, inStock: true };
  const { newlyLow, nextAlerted } = computeVariantLowStock(variantProduct([v], { lowStockAlertedVariants: ['v1'] }));
  assert.equal(newlyLow.length, 0);
  assert.deepEqual(nextAlerted, []);
});

test('reserved units count against availability — a fully reserved variant is unavailable', () => {
  const v = { _id: 'v1', size: '500g', stockQuantity: 5, reservedQuantity: 5, inStock: true };
  const { newlyLow } = computeVariantLowStock(variantProduct([v]));
  assert.equal(newlyLow.length, 1);
  assert.equal(newlyLow[0].available, 0);
});

test('out-of-stock-disabled variants are skipped entirely', () => {
  const v = { _id: 'v1', size: '1kg', stockQuantity: 0, reservedQuantity: 0, inStock: false };
  const { newlyLow, nextAlerted } = computeVariantLowStock(variantProduct([v]));
  assert.equal(newlyLow.length, 0);
  assert.deepEqual(nextAlerted, []);
});
