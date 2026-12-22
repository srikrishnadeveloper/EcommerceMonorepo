const test = require('node:test');
const assert = require('node:assert/strict');
const { parseOrderQuantity, resolveItemUnitPrice, findMatchingVariant } = require('../src/utils/orderPricing');

test('parseOrderQuantity accepts positive integers within the cap', () => {
  assert.equal(parseOrderQuantity(undefined), 1);
  assert.equal(parseOrderQuantity(1), 1);
  assert.equal(parseOrderQuantity('2'), 2);
  assert.equal(parseOrderQuantity(99), 99);
});

test('parseOrderQuantity rejects zero, negative, fractional, malformed, and excessive quantities', () => {
  for (const value of [0, -1, 1.5, 'abc', '1.5', 100, 1000]) {
    assert.equal(parseOrderQuantity(value), null, String(value));
  }
});

test('resolveItemUnitPrice prefers matching active variant price', () => {
  const product = {
    price: 100,
    sizes: [{ name: 'M', price: 120 }],
    variants: [{ size: 'M', color: { name: 'Red' }, price: 130, isActive: true }],
  };
  assert.equal(resolveItemUnitPrice(product, 'M', 'Red'), 130);
  assert.equal(resolveItemUnitPrice(product, 'm', 'red'), 130);
});

test('resolveItemUnitPrice falls back to size price then base price', () => {
  const product = {
    price: 100,
    sizes: [{ name: 'M', price: 120 }],
    variants: [{ size: 'M', color: { name: 'Red' }, price: 130, isActive: true }],
  };
  assert.equal(resolveItemUnitPrice(product, 'M', 'Blue'), 120);
  assert.equal(resolveItemUnitPrice(product, '', ''), 100);
});

test('findMatchingVariant ignores inactive variants', () => {
  const product = {
    variants: [
      { size: 'M', color: { name: 'Red' }, price: 130, isActive: false },
      { size: 'M', color: { name: 'Blue' }, price: 140, isActive: true },
    ],
  };
  assert.equal(findMatchingVariant(product, 'M', 'Red'), null);
  assert.equal(findMatchingVariant(product, 'M', 'Blue').price, 140);
});

test('shippingForSubtotal is free strictly above 500 and flat otherwise', () => {
  const { shippingForSubtotal } = require('../src/utils/orderPricing');
  assert.equal(shippingForSubtotal(500), 10);
  assert.equal(shippingForSubtotal(500.01), 0);
  assert.equal(shippingForSubtotal(600), 0);
  assert.equal(shippingForSubtotal(0), 10);
  assert.equal(shippingForSubtotal(499.99), 10);
});

test('cart and admin order totals use the shared shipping rule', () => {
  const fs = require('node:fs');
  const cart = fs.readFileSync(require.resolve('../src/controllers/cartController.js'), 'utf8');
  const adminOrders = fs.readFileSync(require.resolve('../src/controllers/adminOrderController.js'), 'utf8');
  assert.match(cart, /shippingForSubtotal/);
  assert.match(adminOrders, /shippingForSubtotal/);
  assert.doesNotMatch(cart, /subtotal\s*>\s*50\s*\?\s*0\s*:\s*10/);
  assert.doesNotMatch(adminOrders, /subtotal\s*>\s*50\s*\?\s*0\s*:\s*10/);
});

test('manualUpiCapError blocks manual UPI above the cap and allows it at or below', () => {
  const { manualUpiCapError } = require('../src/controllers/orderController');
  assert.ok(manualUpiCapError('upi', 2000.01));
  assert.ok(manualUpiCapError('manual_upi', 5000));
  assert.equal(manualUpiCapError('upi', 2000), null);
  assert.equal(manualUpiCapError('manual_upi', 1999), null);
  assert.equal(manualUpiCapError('cod', 99999), null);
  assert.equal(manualUpiCapError(undefined, 99999), null);
});
