const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of product search correctness: a shopper searching a
// product's actual name must find it, a nonsense query must return empty
// (not everything, not an error), and inactive products must not surface.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function search(q) {
  const ip = `10.86.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}/products/search?q=${encodeURIComponent(q)}`, {
    headers: { 'x-forwarded-for': `${ip}, 127.0.0.1`, 'x-vercel-forwarded-for': ip },
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: search finds real products, excludes inactive, empty for nonsense', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { products: [], categories: [] };
  try {
    const db = conn.db;
    const suffix = `zxq${Date.now().toString(36)}`;
    const cat = await db.collection('categories').insertOne({
      name: `search-cat-${suffix}`, slug: `search-cat-${suffix}`, status: 'active',
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.categories.push(cat.insertedId);

    const active = await db.collection('products').insertOne({
      name: `Zebra Walnut ${suffix}`, slug: `zebra-walnut-${suffix}`,
      price: 100, stockQuantity: 10, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: cat.insertedId,
      images: [{ url: '/images/x.png', publicId: 'x' }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    const inactive = await db.collection('products').insertOne({
      name: `Zebra Walnut Hidden ${suffix}`, slug: `zebra-hidden-${suffix}`,
      price: 100, stockQuantity: 10, reservedQuantity: 0,
      trackInventory: true, inStock: true, status: 'inactive',
      categoryId: cat.insertedId,
      images: [{ url: '/images/x.png', publicId: 'x' }],
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(active.insertedId, inactive.insertedId);

    const found = await search(`zebra walnut ${suffix}`);
    assert.strictEqual(found.status, 200, `search failed: ${found.status}`);
    const items = found.json.products || found.json.data?.products || found.json.data || [];
    const names = items.map((p) => p.name || '');
    assert.ok(names.some((n) => n.includes(`Zebra Walnut ${suffix}`)),
      `active product not found in search results: ${names.slice(0, 5).join(', ')}`);
    assert.ok(!names.some((n) => n.includes('Hidden')),
      'inactive product surfaced in search — customers can discover delisted items!');

    const nonsense = await search(`qqqnnnzzz${suffix}`);
    assert.strictEqual(nonsense.status, 200);
    const nItems = nonsense.json.products || nonsense.json.data?.products || nonsense.json.data || [];
    assert.strictEqual(nItems.length, 0, `nonsense query returned ${nItems.length} results — search is not actually matching`);
  } finally {
    const db = conn.db;
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    if (cleanup.categories.length) await db.collection('categories').deleteMany({ _id: { $in: cleanup.categories } });
    await conn.close();
  }
});
