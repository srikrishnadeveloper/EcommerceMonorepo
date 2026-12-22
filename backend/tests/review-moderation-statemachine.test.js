const test = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, opts = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(opts.token ? { Authorization: `Bearer ${opts.token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  let json = null;
  try { json = await r.json(); } catch { /* non-json */ }
  return { status: r.status, json };
}

// The moderation state machine controls what the public sees: public product
// review listings filter strictly on status 'approved'. A pending review must
// be invisible, approval must publish it, rejection must hide it again — and
// none of these transitions may be reachable without an admin token.
test('review moderation state machine controls public visibility exactly', async () => {
  if (!process.env.DATABASE) return; // harness-only behavioral check
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const db = conn.db;

  const login = await api('/admin-auth/login', {
    method: 'POST',
    body: { username: 'uitest-admin', password: 'UiTest@12345' },
  });
  assert.strictEqual(login.status, 200, 'admin login failed — harness admin missing');
  const token = login.json.token;

  const prod = await db.collection('products').findOne({});
  assert.ok(prod, 'seeded product required');
  const reviewId = new mongoose.Types.ObjectId();
  const marker = `modprobe-${Date.now().toString(36)}`;

  try {
    await db.collection('reviews').insertOne({
      _id: reviewId,
      product: prod._id,
      user: new mongoose.Types.ObjectId(),
      name: 'Moderation Probe',
      rating: 4,
      comment: marker,
      status: 'pending',
      createdAt: new Date(),
      updatedAt: new Date(),
    });

    // 1. pending review is invisible to the public
    const before = await api(`/reviews/product/${prod._id}`);
    const beforeTexts = JSON.stringify(before.json);
    assert.ok(!beforeTexts.includes(marker), 'pending review leaked into public listing');

    // 2. moderation endpoints reject anonymous and unknown-status transitions
    const anon = await api(`/admin/reviews/${reviewId}`, { method: 'PATCH', body: { status: 'approved' } });
    // The pin is that the moderation never lands — which rejection mechanism
    // fires (401 auth vs 429 shared-harness rate ceiling) is incidental.
    assert.notStrictEqual(anon.status, 200, `anonymous moderation must fail, got ${anon.status}`);
    const afterAnon = await db.collection('reviews').findOne({ _id: reviewId });
    assert.strictEqual(afterAnon.status, 'pending', 'anonymous attempt mutated moderation state!');
    const badStatus = await api(`/admin/reviews/${reviewId}`, { method: 'PATCH', token, body: { status: 'definitely-not-a-status' } });
    assert.strictEqual(badStatus.status, 400, 'invalid status must be rejected');

    // 3. approval publishes exactly this review
    const approve = await api(`/admin/reviews/${reviewId}`, { method: 'PATCH', token, body: { status: 'approved' } });
    assert.strictEqual(approve.status, 200, 'approval failed');
    const after = await api(`/reviews/product/${prod._id}`);
    assert.ok(JSON.stringify(after.json).includes(marker), 'approved review not publicly visible');

    // 4. rejection hides it again
    const reject = await api(`/admin/reviews/${reviewId}`, { method: 'PATCH', token, body: { status: 'rejected' } });
    assert.strictEqual(reject.status, 200, 'rejection failed');
    const final = await api(`/reviews/product/${prod._id}`);
    assert.ok(!JSON.stringify(final.json).includes(marker), 'rejected review still publicly visible');

    // 5. deletion removes it permanently
    const del = await api(`/admin/reviews/${reviewId}`, { method: 'DELETE', token });
    assert.strictEqual(del.status, 200, 'deletion failed');
    assert.ok(!(await db.collection('reviews').findOne({ _id: reviewId })), 'deleted review still in database');
  } finally {
    await db.collection('reviews').deleteMany({ comment: marker });
    await conn.close();
  }
});
