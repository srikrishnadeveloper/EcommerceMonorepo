const test = require('node:test');
const assert = require('node:assert');

// Regression pins for the variant-seam blindness class (2026-12-23/24): the
// store carries two parallel product models (legacy sizes + variants) and any
// code reading TOP-LEVEL stockQuantity/price is variant-blind — truth lives in
// the variants array. Four separate surfaces carried the defect in one
// evening; these pins lock the purchase gate's own derivation semantics so no
// future refactor can silently re-split them. Semantics verified against the
// live derivation before pinning (2026-12-24).

const mongoose = require('mongoose');

function makeProduct(over) {
  const Product = require('../src/models/Product');
  return new Product(Object.assign({
    name: 'pin', price: 1, category: 'x', hasVariants: true,
    stockQuantity: 0, reservedQuantity: 0, trackInventory: true,
    variants: [],
  }, over));
}

test('deriveInStock truth table — variant model', async () => {
  const Product = require('../src/models/Product');
  assert.strictEqual(typeof Product.deriveInStock, 'function', 'deriveInStock must stay exported for inventory-adjacent services');

  // One sellable variant => available even when top-level stockQuantity is 0.
  assert.strictEqual(Product.deriveInStock(makeProduct({
    variants: [
      { size: '250g', price: 100, stockQuantity: 0, reservedQuantity: 0 },
      { size: '1kg', price: 300, stockQuantity: 4, reservedQuantity: 1 },
    ],
  })), true, 'sellable variant => available');

  // All-zero variants => unavailable even when top-level numbers look healthy.
  assert.strictEqual(Product.deriveInStock(makeProduct({
    stockQuantity: 50,
    variants: [
      { size: '250g', price: 100, stockQuantity: 0, reservedQuantity: 0 },
      { size: '1kg', price: 300, stockQuantity: 0, reservedQuantity: 0 },
    ],
  })), false, 'all-zero variants => unavailable regardless of top-level stock');

  // Fully reserved variant is not sellable.
  assert.strictEqual(Product.deriveInStock(makeProduct({
    variants: [{ size: '250g', price: 100, stockQuantity: 2, reservedQuantity: 2 }],
  })), false, 'fully-reserved variant => unavailable');

  // Variant-level inStock:false removes the variant from sellability.
  assert.strictEqual(Product.deriveInStock(makeProduct({
    variants: [{ size: '250g', price: 100, stockQuantity: 5, reservedQuantity: 0, inStock: false }],
  })), false, 'variant inStock:false => not sellable');
});

test('deriveInStock truth table — simple model and untracked', async () => {
  const Product = require('../src/models/Product');
  assert.strictEqual(Product.deriveInStock(makeProduct({
    hasVariants: false, stockQuantity: 3, reservedQuantity: 1,
  })), true, 'simple product with free stock => available');
  assert.strictEqual(Product.deriveInStock(makeProduct({
    hasVariants: false, stockQuantity: 2, reservedQuantity: 2,
  })), false, 'simple fully-reserved => unavailable');
  assert.strictEqual(Product.deriveInStock(makeProduct({
    hasVariants: false, trackInventory: false, stockQuantity: 0, reservedQuantity: 0,
  })), true, 'untracked products are always available');
});
