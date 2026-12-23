const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof for the null-inflation metric fixes (2026-12-23): a paid
// GUEST order (user: null) must not move CLV segments or retention at all —
// guests are not customers. Delta-based to survive shared fixture state.
// This test exists because the shape-pin version was pinning dead service
// code while the live controller pipelines carried the defect.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

test('guest paid orders do not inflate customer analytics', async () => {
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
    assert.ok(token, 'admin login failed');

    const getAnalytics = async () => {
      const r = await fetch(`${BASE}/analytics/customers`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const j = await r.json();
      assert.equal(r.status, 200);
      return j.data;
    };

    const summarize = (data) => ({
      clvCustomers: (data.clvSegments || []).reduce((n, s) => n + (s.customerCount || 0), 0),
      clvRevenue: (data.clvSegments || []).reduce((n, s) => n + (s.totalRevenue || 0), 0),
      retention: Math.round((data.retentionRate || 0) * 1000),
    });

    const before = summarize(await getAnalytics());

    const runId = `nullpin-${Date.now()}`;
    // TWO paid guest orders, large totals — if nulls group into one phantom
    // customer, clvCustomers moves by 1 and clvRevenue by 199998; retention
    // would count the phantom as a returning customer.
    await conn.collection('orders').insertMany([1, 2].map((i) => ({
      user: null, status: 'delivered', paymentStatus: 'paid', total: 99999, items: [],
      createdAt: new Date(), shippingAddress: { fullName: runId },
    })));

    const after = summarize(await getAnalytics());
    assert.equal(after.clvCustomers, before.clvCustomers,
      `CLV customer count moved on guest orders (${before.clvCustomers} → ${after.clvCustomers}) — null grouping regression`);
    assert.equal(after.clvRevenue, before.clvRevenue,
      `CLV revenue moved on guest orders (${before.clvRevenue} → ${after.clvRevenue}) — null grouping regression`);
    assert.equal(after.retention, before.retention,
      `retention rate moved on guest orders — null pseudo-customer counted`);

    await conn.collection('orders').deleteMany({ 'shippingAddress.fullName': runId });
  } finally {
    await conn.close();
  }
});
