const test = require('node:test');
const assert = require('node:assert');

// The wishlist had zero behavioral coverage despite being a core engagement
// surface. These pins exercise the live API: round-trip, idempotency,
// input validation, nonexistent-product refusal, and deleted-product hygiene.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function api(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${RUN_IP}, 127.0.0.1`,
      'x-vercel-forwarded-for': RUN_IP,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

async function login() {
  const r = await api('/auth/login', {
    method: 'POST',
    body: { email: 'e2e@test.local', password: 'E2eTest@12345' },
  });
  assert.strictEqual(r.status, 200, `fixture login failed: ${JSON.stringify(r.json).slice(0, 120)}`);
  return r.json.token;
}

test('wishlist round-trip: add, read back, idempotent re-add, remove, clear', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const token = await login();
    const product = await conn.db.collection('products').findOne({ slug: 'almond-flour' });
    assert.ok(product, 'fixture product missing — run the e2e seed');
    const pid = product._id.toString();

    // starts empty (or is emptied)
    await api('/wishlist', { method: 'DELETE', token });

    // add
    const add = await api(`/wishlist/${pid}`, { method: 'POST', token });
    assert.strictEqual(add.status, 200);
    assert.strictEqual(add.json.count, 1);
    assert.ok(add.json.data.some((p) => p._id === pid || p._id?.toString() === pid), 'populated product present');

    // re-adding is idempotent — no duplicates, honest message
    const dupe = await api(`/wishlist/${pid}`, { method: 'POST', token });
    assert.strictEqual(dupe.json.count, 1, 'double-add must not duplicate');
    assert.match(dupe.json.message, /already/i);

    // read back — exactly one entry
    const get = await api('/wishlist', { token });
    assert.strictEqual(get.json.count, 1);

    // remove
    const rm = await api(`/wishlist/${pid}`, { method: 'DELETE', token });
    assert.strictEqual(rm.json.count, 0);

    // restore: add + clear leaves empty
    await api(`/wishlist/${pid}`, { method: 'POST', token });
    const clear = await api('/wishlist', { method: 'DELETE', token });
    assert.strictEqual(clear.json.count, 0);
  } finally {
    await conn.close();
  }
});

test('wishlist refuses invalid ids and nonexistent products honestly', async () => {
  if (!process.env.DATABASE) return;
  const token = await login();
  const bad = await api('/wishlist/not-an-objectid', { method: 'POST', token });
  assert.strictEqual(bad.status, 400);
  assert.strictEqual(bad.json.success, false);

  const ghost = await api('/wishlist/507f1f77bcf86cd799439011', { method: 'POST', token });
  assert.strictEqual(ghost.status, 404, 'nonexistent product must be 404, not silently wishlisted');
  assert.strictEqual(ghost.json.success, false);
});

test('wishlist requires authentication — no anonymous access', async () => {
  if (!process.env.DATABASE) return;
  const anon = await api('/wishlist');
  assert.ok([401, 403].includes(anon.status), `anonymous wishlist read must be refused, got ${anon.status}`);
});

test('a deleted product does not crash or null-poison the populated wishlist', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const token = await login();
    // create a throwaway product, wishlist it, then delete it underneath
    const ghost = {
      name: `Ghost ${Date.now()}`, slug: `ghost-${Date.now()}`, price: 1,
      description: 'x', category: 'test', images: [], inStock: true,
    };
    const ins = await conn.db.collection('products').insertOne(ghost);
    const pid = ins.insertedId.toString();
    await api(`/wishlist/${pid}`, { method: 'POST', token });
    await conn.db.collection('products').deleteOne({ _id: ins.insertedId });

    const get = await api('/wishlist', { token });
    assert.strictEqual(get.status, 200, 'wishlist read must survive a deleted product');
    const nulls = (get.json.data || []).filter((p) => p === null);
    assert.strictEqual(nulls.length, 0, 'populate must not emit null entries the frontend can crash on');
    // cleanup: remove the dangling reference so other tests see a clean list
    await api(`/wishlist/${pid}`, { method: 'DELETE', token });
  } finally {
    await conn.close();
  }
});
