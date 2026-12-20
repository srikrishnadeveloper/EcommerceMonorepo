const test = require('node:test');
const assert = require('node:assert/strict');

const Category = require('../src/models/Category');
const { _findCategoryByNameOrSlug } = require('../src/controllers/productController');

test('category lookup preserves exact-name precedence before slug fallback', async () => {
  const originalFindOne = Category.findOne;
  const calls = [];
  const named = { name: 'Exact Name', slug: 'different-slug' };
  Category.findOne = async (query) => {
    calls.push(query);
    return query.name === 'Exact Name' ? named : null;
  };
  try {
    const result = await _findCategoryByNameOrSlug('Exact Name');
    assert.equal(result, named);
    assert.deepEqual(calls, [{ name: 'Exact Name' }], 'exact-name hit must not query slug');
  } finally {
    Category.findOne = originalFindOne;
  }
});

test('category lookup falls back to public slug and canonicalizes to the matched document', async () => {
  const originalFindOne = Category.findOne;
  const calls = [];
  const bySlug = { name: 'E2E Fixtures', slug: 'e2e-fixtures' };
  Category.findOne = async (query) => {
    calls.push(query);
    if (query.name) return null;
    return query.slug === 'e2e-fixtures' ? bySlug : null;
  };
  try {
    const result = await _findCategoryByNameOrSlug('e2e-fixtures');
    assert.equal(result, bySlug);
    assert.deepEqual(calls, [{ name: 'e2e-fixtures' }, { slug: 'e2e-fixtures' }]);
    assert.equal(result.name, 'E2E Fixtures', 'callers must store canonical name, not the slug');
  } finally {
    Category.findOne = originalFindOne;
  }
});
