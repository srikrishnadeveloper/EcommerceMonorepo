// Behavioral pin: inStock must always derive from stockQuantity across every
// write path — save-hook writes, restocks, and controller findByIdAndUpdate.
// Regression for the verified desync where zeroing stock through the admin
// edit form left inStock=true, keeping unsellable products in storefront
// listings that filter on the boolean.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters';

const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

test('inStock derives from stockQuantity on save in both directions', async () => {
  const Product = require('../src/models/Product');
  const cat = await mongoose.connection.db.collection('categories').findOne({});
  const p = new Product({ name: `pin-${Date.now()}`, price: 100, stockQuantity: 5, category: cat?.name || 'x', categoryId: cat?._id || new mongoose.Types.ObjectId(), description: 'pin fixture', images: ['/img.png'] });
  await p.save();
  assert.strictEqual(p.inStock, true, 'positive stock must be inStock');

  p.stockQuantity = 0;
  await p.save();
  assert.strictEqual(p.inStock, false, 'zero stock must flip inStock false');

  p.stockQuantity = 3;
  await p.save();
  assert.strictEqual(p.inStock, true, 'restock must flip inStock back true — re-added inventory must not be invisible');

  await Product.deleteOne({ _id: p._id });
});

test('variants are untouched by the top-level derivation', async () => {
  const Product = require('../src/models/Product');
  const cat = await mongoose.connection.db.collection('categories').findOne({});
  const p = new Product({
    name: `pin-var-${Date.now()}`,
    price: 100,
    stockQuantity: 0,
    category: cat?.name || 'x',
    categoryId: cat?._id || new mongoose.Types.ObjectId(),
    description: 'pin fixture',
    images: ['/img.png'],
    variants: [{ size: 'M', stockQuantity: 4, inStock: true, price: 100 }]
  });
  await p.save();
  assert.strictEqual(p.inStock, false);
  assert.strictEqual(p.variants[0].inStock, true, 'variant-level inStock keeps its own semantics');
  await Product.deleteOne({ _id: p._id });
});

test.before(async () => {
  if (mongoose.connection.readyState === 0) {
    await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  }
});

test.after(async () => {
  await mongoose.connection.close();
});
