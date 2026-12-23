const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof for audience-count honesty (2026-12-23). Delta-based so it
// survives shared fixture state: the recipient-group counts must respond
// exactly to controlled inserts — guest orders must NOT inflate customer
// segments, suppressed subscribers must NOT count as newsletter audience.
// Complements the static shape pin in bulk-email-count-honesty.test.js.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

async function groupCounts(token) {
  const { status, json } = await api('/admin/emails/recipient-groups', { token });
  assert.equal(status, 200, `recipient-groups should return 200, got ${status}`);
  const groups = Array.isArray(json.data) ? json.data : [];
  const map = {};
  for (const g of groups) map[g.id] = g.count;
  return map;
}

test('segment counts respond exactly to controlled audience deltas', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: process.env.ADMIN_INITIAL_USERNAME || 'uitest-admin', password: process.env.ADMIN_INITIAL_PASSWORD || 'UiTest@12345' },
    });
    assert.equal(login.status, 200, `admin login failed: ${login.status}`);
    const token = login.json.token;

    const before = await groupCounts(token);
    const runId = `audpin-${Date.now()}`;

    // 1. a guest order (user: null) in the recent window must NOT move recent_active
    await conn.collection('orders').insertOne({
      user: null, status: 'pending', total: 100, items: [], createdAt: new Date(),
      shippingAddress: { fullName: runId }, paymentStatus: 'unpaid',
    });
    const afterGuest = await groupCounts(token);
    assert.equal(afterGuest.recent_active, before.recent_active,
      `guest order must not inflate recent_active (${before.recent_active} → ${afterGuest.recent_active})`);
    assert.equal(afterGuest.pending_orders, before.pending_orders,
      `guest order must not inflate pending_orders (${before.pending_orders} → ${afterGuest.pending_orders})`);

    // 2. a real customer order in the window must move recent_active by exactly 1
    const customerInsert = await conn.collection('users').insertOne({
      name: runId, email: `${runId}@test.local`, password: 'x', role: 'customer',
      createdAt: new Date(),
    });
    await conn.collection('orders').insertOne({
      user: customerInsert.insertedId, status: 'pending', total: 100, items: [], createdAt: new Date(),
      shippingAddress: { fullName: runId }, paymentStatus: 'unpaid',
    });
    const afterCustomer = await groupCounts(token);
    assert.equal(afterCustomer.recent_active, before.recent_active + 1,
      `customer order must move recent_active by exactly 1 (${before.recent_active} → ${afterCustomer.recent_active})`);

    // 3. a newsletter subscriber counts, but only until suppressed
    const subEmail = `${runId}@sub.test`;
    await conn.collection('newslettersubscriptions').insertOne({ email: subEmail, createdAt: new Date() });
    const afterSub = await groupCounts(token);
    assert.equal(afterSub.newsletter, before.newsletter + 1,
      `active subscriber must count (${before.newsletter} → ${afterSub.newsletter})`);
    await conn.collection('emailsuppressions').insertOne({ email: subEmail, unsubscribedAt: new Date() });
    const afterSupp = await groupCounts(token);
    assert.equal(afterSupp.newsletter, before.newsletter,
      `suppressed subscriber must not count (${before.newsletter} expected, got ${afterSupp.newsletter})`);

    // cleanup
    await conn.collection('orders').deleteMany({ 'shippingAddress.fullName': runId });
    await conn.collection('users').deleteOne({ _id: customerInsert.insertedId });
    await conn.collection('newslettersubscriptions').deleteOne({ email: subEmail });
    await conn.collection('emailsuppressions').deleteOne({ email: subEmail });
  } finally {
    await conn.close();
  }
});
