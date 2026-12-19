const test = require('node:test');
const assert = require('node:assert/strict');

// Checkout double-submit race — proven live both directions 2026-12-19:
// pre-fix, two concurrent checkouts of the same cart both returned 201 and
// TWO orders existed (inventory atomics protected stock counts, never order
// duplication); post-fix the loser gets a 400 and exactly one order exists.
// The fix is an atomic cart claim: the first request empties the cart while
// reading it; failure paths restore the claimed items verbatim.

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

test('cart claim is atomic — the read-and-clear race cannot produce duplicate orders', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require('node:path').resolve(__dirname, '../src/controllers/orderController.js'), 'utf8');
  const start = src.indexOf('const createOrderFromCart');
  const body = src.slice(start, src.indexOf('// Get current user', start));
  assert.match(body, /findOneAndUpdate\(\s*\{ _id: req\.user\.id, 'cart\.0': \{ \$exists: true \} \}/, 'atomic conditional claim present');
  assert.match(body, /restoreClaimedCart/, 'restoration path exists');
  assert.ok(!/Clear user cart after creating order/.test(body), 'no redundant late clear that could erase concurrent additions');
});

test('live: concurrent duplicate checkouts produce exactly one order, failure preserves the cart', async (t) => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const login = await api('/auth/login', {
      method: 'POST',
      body: { email: 'e2e@test.local', password: 'E2eTest@12345' },
    });
    assert.strictEqual(login.status, 200);
    const token = login.json.token;
    const db = conn.db;
    const user = await db.collection('users').findOne({ email: 'e2e@test.local' });
    const product = await db.collection('products').findOne({ slug: 'almond-flour' });
    assert.ok(product, 'fixture product missing');
    const addr = {
      fullName: 'Race Test', phone: '9999999999', addressLine1: '1 Test St',
      city: 'X', state: 'Y', postalCode: '600001', country: 'India',
    };

    const before = await db.collection('orders').countDocuments({ user: user._id });
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { cart: [{ product: product._id, quantity: 1, _id: new mongoose.Types.ObjectId() }] } }
    );

    const [r1, r2] = await Promise.all([
      api('/orders', { method: 'POST', token, body: { shippingAddress: addr } }),
      api('/orders', { method: 'POST', token, body: { shippingAddress: addr } }),
    ]);
    const successes = [r1, r2].filter((r) => r.status === 201).length;
    const after = await db.collection('orders').countDocuments({ user: user._id });
    assert.strictEqual(after - before, 1, `exactly one order may exist, got ${after - before}`);
    assert.strictEqual(successes, 1, 'exactly one checkout may succeed');

    // failure restoration: impossible quantity fails validation, cart survives
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { cart: [{ product: product._id, quantity: 99999, _id: new mongoose.Types.ObjectId() }] } }
    );
    const fail = await api('/orders', { method: 'POST', token, body: { shippingAddress: addr } });
    assert.notStrictEqual(fail.status, 201);
    const postFail = await db.collection('users').findOne({ _id: user._id });
    assert.strictEqual(postFail.cart.length, 1, 'failed checkout must preserve the cart');

    // cleanup
    await db.collection('orders').deleteMany({ user: user._id });
    await db.collection('users').updateOne({ _id: user._id }, { $set: { cart: [] } });
  } finally {
    await conn.close();
  }
});
