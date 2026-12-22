const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof that revenue analytics tell money truth: cancelled and
// refunded orders must vanish from revenue, and unpaid orders must not count
// as collected. Fixtures live in a far-past window no other test touches, so
// the aggregation is exactly reproducible regardless of parallel suite state.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.97.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
const DAY = '2019-06-15T12:00:00.000Z';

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

test('behavioral: revenue analytics exclude cancelled/refunded and count only paid as collected', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, `admin login failed: ${JSON.stringify(login.json).slice(0, 120)}`);
    const token = login.json.token;

    const db = conn.db;
    const mk = (total, status, paymentStatus) => ({
      user: new mongoose.Types.ObjectId(),
      items: [{ name: 'analytics-fixture', quantity: 1, price: total, itemTotal: total, product: new mongoose.Types.ObjectId() }],
      shippingAddress: { fullName: 'A', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'cod', itemsPrice: total, shippingPrice: 0, taxPrice: 0, totalPrice: total,
      subtotal: total, total,
      status, paymentStatus,
      createdAt: new Date(DAY), updatedAt: new Date(DAY),
    });
    // the money-truth matrix: only A (delivered+paid, 500) and D (processing+unpaid, 150) count
    const docs = [
      mk(500, 'delivered', 'paid'),
      mk(300, 'cancelled', 'unpaid'),
      mk(200, 'refunded', 'refunded'),
      mk(150, 'processing', 'unpaid'),
    ];
    const r = await db.collection('orders').insertMany(docs);
    ids.push(...Object.values(r.insertedIds));

    const res = await api('/analytics/revenue?startDate=2019-06-01&endDate=2019-06-30&granularity=monthly', { token });
    assert.strictEqual(res.status, 200, `revenue query failed: ${JSON.stringify(res.json).slice(0, 200)}`);

    const series = res.json.timeSeriesData || res.json.data?.timeSeries || [];
    const row = series.find((x) => x._id && x._id.year === 2019 && x._id.month === 6);
    assert.ok(row, `no aggregation row for 2019-06 in ${JSON.stringify(series).slice(0, 200)}`);
    assert.strictEqual(row.revenue, 650, `revenue must be 500+150=650 (cancelled/refunded excluded), got ${row.revenue}`);
    assert.strictEqual(row.collectedRevenue, 500, `collected must be paid-only 500, got ${row.collectedRevenue}`);
    assert.strictEqual(row.orders, 2, `order count must exclude cancelled/refunded, got ${row.orders}`);
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});
