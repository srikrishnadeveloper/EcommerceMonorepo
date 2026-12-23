// Behavioral pin: a variant product's purchasable unit is the variant, never
// the bare product. Before the gate, order lines with empty or fabricated
// variant selections fell through findMatchingVariant to base-inventory
// accounting — reserving and consuming stock against a bucket the warehouse
// never picks from, and price-arbitraging the base price. The storefront cart
// is browser-local, so validateOrderInventory is the only enforcement point
// money actually passes through.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { validateOrderInventory } = require('../src/utils/inventory');

const variantProduct = {
  name: 'Trail Mix',
  inStock: true,
  trackInventory: true,
  hasVariants: true,
  stockQuantity: 50, // base stock deliberately non-zero: the fall-through trap
  reservedQuantity: 0,
  variants: [
    { size: '250g', price: 299, stockQuantity: 7, reservedQuantity: 0, isActive: true, inStock: true },
    { size: '500g', price: 549, stockQuantity: 0, reservedQuantity: 0, isActive: true, inStock: false },
  ],
};

test('empty selection on a variant product refuses with honest choose-copy', () => {
  const err = validateOrderInventory(variantProduct, 1, '', '');
  assert.match(err, /Please choose an option/);
});

test('fabricated selection refuses with not-available copy', () => {
  const err = validateOrderInventory(variantProduct, 1, '999xyz-fake', '');
  assert.match(err, /not available in the selected options/);
});

test('in-stock variant selection passes (negative control)', () => {
  const err = validateOrderInventory(variantProduct, 1, '250g', '');
  assert.equal(err, null);
});

test('out-of-stock variant refuses with units copy, not the corruption fall-through', () => {
  const err = validateOrderInventory(variantProduct, 1, '500g', '');
  assert.ok(err && !/Please choose/.test(err), 'should be the OOS refusal, not the choose-copy');
});

test('simple products unaffected — no variants means no gate', () => {
  const simple = { name: 'Cashews', inStock: true, trackInventory: true, hasVariants: false, stockQuantity: 5, reservedQuantity: 0, variants: [] };
  assert.equal(validateOrderInventory(simple, 1, '', ''), null);
});
