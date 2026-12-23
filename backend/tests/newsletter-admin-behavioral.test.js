const test = require('node:test');
const assert = require('node:assert/strict');

// Subscriber-management pin (2026-12-23): the admin surface endpoints must
// list with correct suppression joins, export exact CSV, delete honestly, and
// refuse unauthenticated access.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

test('admin subscriber list/export/delete are digit-exact and auth-gated', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    // unauthenticated must refuse
    const unauth = await fetch(`${BASE}/admin/newsletter/subscribers`);
    assert.equal(unauth.status, 401, 'unauthenticated list must be refused');

    const loginRes = await fetch(`${BASE}/admin-auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
    });
    const { token } = await loginRes.json();
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

    // seed probe + suppression pair
    const email = `nlpin${Date.now()}@test.local`;
    await conn.collection('newslettersubscriptions').insertOne({ email, source: 'footer', subscribedAt: new Date() });
    await conn.collection('emailsuppressions').insertOne({ email, unsubscribedAt: new Date(Date.now() + 1000) });

    const listRes = await fetch(`${BASE}/admin/newsletter/subscribers?search=nlpin`, { headers });
    const list = await listRes.json();
    assert.equal(list.success, true);
    const row = list.data.find((r) => r.email === email);
    assert.ok(row, 'probe must appear in search results');
    assert.equal(row.status, 'unsubscribed', 'suppression join must mark it unsubscribed');

    // export carries exact row
    const csvRes = await fetch(`${BASE}/admin/newsletter/subscribers/export`, { headers });
    const csv = await csvRes.text();
    assert.ok(csv.includes(`"${email}","footer"`), 'export must carry the probe row');
    assert.ok(csv.split('\n')[0].startsWith('email,source'), 'csv header exact');

    // delete removes subscription but NEVER the suppression
    const delRes = await fetch(`${BASE}/admin/newsletter/subscribers/${row._id}`, { method: 'DELETE', headers });
    assert.equal((await delRes.json()).success, true);
    const subCount = await conn.collection('newslettersubscriptions').countDocuments({ email });
    assert.equal(subCount, 0, 'subscription row deleted');
    const supCount = await conn.collection('emailsuppressions').countDocuments({ email });
    assert.equal(supCount, 1, 'suppression must survive deletion — deletion never resurrects mailing');

    await conn.collection('emailsuppressions').deleteMany({ email });
  } finally {
    await conn.close();
  }
});
