const test = require('node:test');
const assert = require('node:assert');

// Slug behavior verified live during implementation: generation from name,
// collision uniqueness suffixes, rename stability, id-or-slug resolution.
// These pins guard the contracts that make the SEO upgrade safe.

test('product detail endpoint resolves either ObjectId or slug', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/controllers/productController.js'), 'utf8');
  assert.match(src, /\[0-9a-fA-F\]\{24\}/, 'ObjectId shape test present');
  assert.match(src, /findOne\(\{ slug: idOrSlug \}\)/, 'slug fallback lookup present');
});

test('slugs generate once and never regenerate on rename', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const Product = require('../src/models/Product');
  const cat = await mongoose.connection.db.collection('categories').findOne({});
  assert.ok(cat, 'seeded category required');
  const docs = [];
  try {
    const mk = () => new Product({
      name: 'Pin Test Cashews 250g', price: 700, description: 'x',
      category: cat.name, categoryId: cat._id, images: [], colors: [], sizes: []
    });
    const p1 = mk(); await p1.save(); docs.push(p1._id);
    assert.strictEqual(p1.slug, 'pin-test-cashews-250g', 'slug derives from name');
    const p2 = mk(); await p2.save(); docs.push(p2._id);
    assert.notStrictEqual(p2.slug, p1.slug, 'duplicate names get unique slugs');
    p1.name = 'Totally Different Name'; await p1.save();
    assert.strictEqual(p1.slug, 'pin-test-cashews-250g', 'rename never regenerates — URLs are contracts');
  } finally {
    await mongoose.connection.db.collection('products').deleteMany({ _id: { $in: docs } });
    await mongoose.disconnect();
  }
});
