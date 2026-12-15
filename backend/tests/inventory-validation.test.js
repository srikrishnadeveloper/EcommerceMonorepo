const test = require('node:test');
const assert = require('node:assert/strict');
const { inventorySelection, validateOrderInventory } = require('../src/utils/inventory');

test('validateOrderInventory rejects quantity above base available stock', () => {
  const product = {
    name: 'Base product',
    inStock: true,
    trackInventory: true,
    allowBackorder: false,
    stockQuantity: 5,
    reservedQuantity: 2,
    variants: [],
  };
  assert.equal(validateOrderInventory(product, 3), null);
  assert.match(validateOrderInventory(product, 4), /Only 3 units/);
});

test('validateOrderInventory uses matching variant stock before base stock', () => {
  const product = {
    name: 'Variant product',
    inStock: true,
    trackInventory: true,
    allowBackorder: false,
    hasVariants: true,
    stockQuantity: 50,
    reservedQuantity: 0,
    variants: [{
      size: 'M',
      color: { name: 'Red' },
      isActive: true,
      inStock: true,
      stockQuantity: 2,
      reservedQuantity: 1,
    }],
  };
  const selection = inventorySelection(product, 'm', 'red');
  assert.equal(selection.available, 1);
  assert.equal(validateOrderInventory(product, 1, 'm', 'red'), null);
  assert.match(validateOrderInventory(product, 2, 'm', 'red'), /selected options/);
});

test('untracked inventory and backorders do not block checkout', () => {
  assert.equal(validateOrderInventory({ name: 'Untracked', inStock: true, trackInventory: false }, 99), null);
  assert.equal(validateOrderInventory({ name: 'Backorder', inStock: true, trackInventory: true, allowBackorder: true, stockQuantity: 0, reservedQuantity: 0, variants: [] }, 99), null);
});

test('inactive or out-of-stock variant is rejected', () => {
  const product = {
    name: 'Variant product',
    inStock: true,
    trackInventory: true,
    hasVariants: true,
    variants: [{
      size: 'M',
      color: { name: 'Red' },
      isActive: true,
      inStock: false,
      stockQuantity: 10,
      reservedQuantity: 0,
    }],
  };
  assert.match(validateOrderInventory(product, 1, 'M', 'Red'), /unavailable/);
});
