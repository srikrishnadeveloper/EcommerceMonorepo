const test = require('node:test');
const assert = require('node:assert/strict');

// Product create/update errors must discriminate operator input validation
// from infrastructure failure. Validation feedback is legitimate admin UX;
// internal database/library detail is not.

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

async function withMongo(fn) {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    await fn();
  } finally {
    await mongoose.disconnect();
  }
}

async function makeCategory(stamp) {
  const Category = require('../src/models/Category');
  const category = await Category.create({
    name: `Validation Oracle ${stamp}`,
    slug: `validation-oracle-${stamp}`,
    status: 'active'
  });
  return category;
}

const validProduct = (category, stamp) => ({
  name: `Validation Product ${stamp}`,
  price: 10,
  description: 'Validation oracle product',
  category: category.name,
  categoryId: category._id.toString(),
  images: ['oracle.png'],
  stockQuantity: 1
});

test('create returns field-level validation feedback without raw internal error text', async () => {
  await withMongo(async () => {
    const Category = require('../src/models/Category');
    const { createProduct } = require('../src/controllers/productController');
    const stamp = Date.now();
    const category = await makeCategory(stamp);
    try {
      const body = validProduct(category, stamp);
      delete body.price;
      const res = mockRes();
      await createProduct({ body }, res);
      assert.equal(res.statusCode, 400);
      assert.equal(res.body.success, false);
      assert.equal(res.body.message, 'Validation Error');
      assert.ok(Array.isArray(res.body.errors), 'validation messages must be exposed as an errors array');
      assert.ok(res.body.errors.some((message) => /price/i.test(message)), `price feedback missing: ${res.body.errors}`);
      assert.equal('error' in res.body, false, 'raw internal error field must not be present');
    } finally {
      await Category.deleteOne({ _id: category._id });
    }
  });
});

test('create maps non-validation failure to generic 500', async () => {
  await withMongo(async () => {
    const Category = require('../src/models/Category');
    const Product = require('../src/models/Product');
    const { createProduct } = require('../src/controllers/productController');
    const stamp = Date.now();
    const category = await makeCategory(stamp);
    const originalSave = Product.prototype.save;
    const secret = `internal create failure ${stamp}`;
    Product.prototype.save = async function() { throw new Error(secret); };
    try {
      const res = mockRes();
      await createProduct({ body: validProduct(category, stamp) }, res);
      assert.equal(res.statusCode, 500);
      assert.deepEqual(res.body, { success: false, message: 'Error creating product' });
      assert.equal(JSON.stringify(res.body).includes(secret), false);
    } finally {
      Product.prototype.save = originalSave;
      await Category.deleteOne({ _id: category._id });
    }
  });
});

test('update returns field-level validation feedback but genericizes non-validation failure', async () => {
  await withMongo(async () => {
    const Category = require('../src/models/Category');
    const Product = require('../src/models/Product');
    const { updateProduct } = require('../src/controllers/productController');
    const stamp = Date.now();
    const category = await makeCategory(stamp);
    const product = await Product.create(validProduct(category, stamp));
    try {
      const invalidRes = mockRes();
      await updateProduct({
        params: { id: product._id.toString() },
        body: { tags: Array.from({ length: 21 }, (_, i) => `tag${i}`) }
      }, invalidRes);
      assert.equal(invalidRes.statusCode, 400);
      assert.equal(invalidRes.body.message, 'Validation Error');
      assert.ok(invalidRes.body.errors.some((message) => /20 tags/i.test(message)), `tag feedback missing: ${invalidRes.body.errors}`);
      assert.equal('error' in invalidRes.body, false);

      const originalFindByIdAndUpdate = Product.findByIdAndUpdate;
      const secret = `internal update failure ${stamp}`;
      Product.findByIdAndUpdate = async () => { throw new Error(secret); };
      try {
        const internalRes = mockRes();
        await updateProduct({ params: { id: product._id.toString() }, body: { price: 11 } }, internalRes);
        assert.equal(internalRes.statusCode, 500);
        assert.deepEqual(internalRes.body, { success: false, message: 'Error updating product' });
        assert.equal(JSON.stringify(internalRes.body).includes(secret), false);
      } finally {
        Product.findByIdAndUpdate = originalFindByIdAndUpdate;
      }
    } finally {
      await Product.deleteOne({ _id: product._id });
      await Category.deleteOne({ _id: category._id });
    }
  });
});
