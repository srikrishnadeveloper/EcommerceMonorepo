const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of guest-order token security: the tokenized link is the
// ONLY way to view a guest order — no token, wrong token, and cross-order
// token reuse must all fail, while the correct token works.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const crypto = require('crypto');

async function api(path) {
  const ip = `10.82.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    headers: { 'x-forwarded-for': `${ip}, 127.0.0.1`, 'x-vercel-forwarded-for': ip },
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: guest order access requires the exact correct token', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const db = conn.db;
    const suffix = Date.now().toString(36);
    // two guest orders with distinct token hashes
    const mkGuest = async (label) => {
      const token = crypto.randomBytes(24).toString('hex');
      const hash = crypto.createHash('sha256').update(token).digest('hex');
      const r = await db.collection('orders').insertOne({
        items: [{ name: `guest-${label}`, quantity: 1, price: 100, itemTotal: 100, product: new mongoose.Types.ObjectId() }],
        shippingAddress: { fullName: `Guest ${label}`, phone: '9', addressLine1: '1 secret lane', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
        paymentMethod: 'cod', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
        subtotal: 100, total: 100, status: 'pending', paymentStatus: 'unpaid',
        guestEmail: `guest-${label}-${suffix}@test.local`,
        guestAccessTokenHash: hash,
        createdAt: new Date(), updatedAt: new Date(),
      });
      ids.push(r.insertedId);
      return { id: r.insertedId, token };
    };
    const a = await mkGuest('a');
    const b = await mkGuest('b');

    // 1. correct token opens the order — positive control
    const good = await api(`/orders/guest/${a.id}?accessToken=${a.token}`);
    assert.strictEqual(good.status, 200, `correct token rejected: ${good.status}`);

    // 2. no token — must reject
    const none = await api(`/orders/guest/${a.id}`);
    assert.ok([400, 401, 403].includes(none.status), `tokenless guest read succeeded with ${none.status}!`);

    // 3. wrong token — must reject
    const wrong = await api(`/orders/guest/${a.id}?accessToken=${'deadbeef'.repeat(6)}`);
    assert.ok([400, 401, 403, 404].includes(wrong.status), `forged guest token accepted with ${wrong.status}!`);

    // 4. cross-order token reuse — b's token must not open a's order
    const cross = await api(`/orders/guest/${a.id}?accessToken=${b.token}`);
    assert.ok([400, 401, 403, 404].includes(cross.status),
      `cross-order token reuse succeeded with ${cross.status} — one emailed link exposes every guest order!`);

    // 5. negative control on response content: rejections must not include order details
    const leak = JSON.stringify(cross.json) + JSON.stringify(wrong.json) + JSON.stringify(none.json);
    assert.ok(!leak.includes('secret lane'), 'rejected responses leak shipping address content!');
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});
