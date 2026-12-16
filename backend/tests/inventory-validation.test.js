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

test('consumeOrderInventory compensates earlier consumed items when a later item fails', async () => {
  const Product = require('../src/models/Product');
  const { consumeOrderInventory } = require('../src/utils/orderInventory');
  const originalFindById = Product.findById;

  const first = {
    name: 'First',
    inStock: true,
    trackInventory: true,
    stockQuantity: 10,
    reservedQuantity: 2,
    variants: [],
    consumed: 0,
    restored: 0,
    updateStock: async function() { this.consumed += 1; },
    restoreConsumedInventory: async function() { this.restored += 1; },
  };
  const second = {
    name: 'Second',
    inStock: true,
    trackInventory: true,
    stockQuantity: 10,
    reservedQuantity: 2,
    variants: [],
    updateStock: async function() { throw new Error('write failed'); },
    restoreConsumedInventory: async function() {},
  };

  Product.findById = async (id) => id === 'first' ? first : second;
  try {
    await assert.rejects(
      consumeOrderInventory({
        items: [
          { product: 'first', name: 'First', quantity: 1 },
          { product: 'second', name: 'Second', quantity: 1 },
        ],
      }),
      /write failed/
    );
    assert.equal(first.consumed, 1);
    assert.equal(first.restored, 1);
  } finally {
    Product.findById = originalFindById;
  }
});

test('backorder inventory rollback restores reservations without inventing stock', async () => {
  const Product = require('../src/models/Product');
  const { consumeOrderInventory } = require('../src/utils/orderInventory');
  const originalFindById = Product.findById;

  const restoreCalls = [];
  const backordered = {
    name: 'Backordered',
    inStock: true,
    trackInventory: true,
    allowBackorder: true,
    stockQuantity: 0,
    reservedQuantity: 2,
    variants: [],
    updateStock: async function() {},
    restoreConsumedInventory: async function(...args) { restoreCalls.push(args); },
  };
  const failing = {
    name: 'Failing',
    inStock: true,
    trackInventory: true,
    stockQuantity: 10,
    reservedQuantity: 2,
    variants: [],
    updateStock: async function() { throw new Error('write failed'); },
    restoreConsumedInventory: async function() {},
  };

  Product.findById = async (id) => id === 'backordered' ? backordered : failing;
  try {
    await assert.rejects(
      consumeOrderInventory({
        items: [
          { product: 'backordered', name: 'Backordered', quantity: 1 },
          { product: 'failing', name: 'Failing', quantity: 1 },
        ],
      }),
      /write failed/
    );
    assert.deepEqual(restoreCalls, [[0, 1]]);
  } finally {
    Product.findById = originalFindById;
  }
});
