const test = require('node:test');
const assert = require('node:assert/strict');

// Rating-integrity pin (2026-12-23): rating/review-count must derive from the
// review lifecycle exclusively — the API must strip them from create/update
// payloads, closing the fabrication vector.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

test('product create/update cannot fabricate ratings', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const loginRes = await fetch(`${BASE}/admin-auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
    });
    const { token } = await loginRes.json();
    const runId = `ratepin-${Date.now()}`;
    const cat = await conn.collection('categories').findOne({});
    assert.ok(cat, 'need one category in harness');

    const createRes = await fetch(`${BASE}/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        name: `Pin ${runId}`, price: 10, stockQuantity: 1, category: cat.name,
        description: 'pin', images: ['x.png'], rating: 5, reviews: 999,
      }),
    });
    const created = await createRes.json();
    const pid = created.data?._id || created._id;
    assert.ok(pid, `create succeeded: ${JSON.stringify(created).slice(0, 120)}`);
    const doc = await conn.collection('products').findOne({ _id: new mongoose.Types.ObjectId(pid) });
    assert.ok(!doc.rating || doc.rating === 0, `fabricated rating must not persist (got ${doc.rating})`);
    assert.ok(!doc.reviews || doc.reviews === 0, `fabricated review count must not persist (got ${doc.reviews})`);

    // give it a legitimate state then try to overwrite
    await conn.collection('products').updateOne({ _id: new mongoose.Types.ObjectId(pid) }, { $set: { rating: 4.2, reviews: 7 } });
    const updRes = await fetch(`${BASE}/products/${pid}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ rating: 1.0, reviews: 1 }),
    });
    await updRes.json();
    const after = await conn.collection('products').findOne({ _id: new mongoose.Types.ObjectId(pid) });
    assert.equal(after.rating, 4.2, 'update must not overwrite computed rating');
    assert.equal(after.reviews, 7, 'update must not overwrite computed review count');

    await conn.collection('products').deleteOne({ _id: new mongoose.Types.ObjectId(pid) });
  } finally {
    await conn.close();
  }
});
