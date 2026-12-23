const test = require('node:test');
const assert = require('node:assert/strict');
// Regression pin for the severe money-state lie fixed 2026-12-23: when the
// admin rejects a UPI payment, the customer's tracking endpoint must expose
// the failure — paymentVerificationStatus 'failed' plus the owner's reason.
// Before the fix the banner keyed off UTR presence (which rejection never
// clears), so the customer saw "verification in progress" forever.
const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.91.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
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

test('rejected UPI payment is visible as failed on the customer tracking endpoint', async () => {
  if (!process.env.DATABASE) return; // harness-only behavioral check
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const cleanup = { orders: [], products: [] };
  try {
    const login = await api('/admin-auth/login', {
      method: 'POST',
      body: { username: 'uitest-admin', password: 'UiTest@12345' },
    });
    assert.strictEqual(login.status, 200, 'admin login failed');
    const token = login.json.token;
    const db = conn.db;

    const prod = await db.collection('products').insertOne({
      name: `vis-test-${Date.now()}`, slug: `vis-test-${Date.now()}`,
      price: 100, stockQuantity: 10, reservedQuantity: 1,
      trackInventory: true, inStock: true, status: 'active',
      categoryId: new mongoose.Types.ObjectId(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.products.push(prod.insertedId);
    const userId = new mongoose.Types.ObjectId();
    const ord = await db.collection('orders').insertOne({
      user: userId,
      items: [{ name: 'vis-fixture', quantity: 1, price: 100, itemTotal: 100, product: prod.insertedId }],
      shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
      paymentMethod: 'upi', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
      subtotal: 100, total: 100,
      status: 'pending', paymentStatus: 'unpaid',
      paymentInfo: { status: 'pending_verification', utr: `UTRV${Date.now()}` },
      inventoryReserved: true, inventoryReservedAt: new Date(),
      createdAt: new Date(), updatedAt: new Date(),
    });
    cleanup.orders.push(ord.insertedId);

    const rejectionReason = `behavioral-probe rejection ${Date.now()}`;
    const rej = await api('/payment-settings/verify-payment', {
      method: 'POST', token,
      body: { orderId: String(ord.insertedId), verified: false, notes: rejectionReason },
    });
    assert.strictEqual(rej.status, 200, `rejection failed: ${JSON.stringify(rej.json).slice(0, 200)}`);

    const orderAfter = await db.collection('orders').findOne({ _id: ord.insertedId });
    assert.strictEqual(orderAfter.paymentInfo.status, 'failed', 'rejection must persist failed status');
    assert.ok(String(orderAfter.paymentInfo.failureReason || '').includes('behavioral-probe'),
      `failureReason must carry the owner's note, got "${orderAfter.paymentInfo.failureReason}"`);

    // the exposure contract: orderTracking util maps these exact fields
    const { buildOrderTrackingPayload } = require('../src/utils/orderTracking.js');
    const payload = buildOrderTrackingPayload(orderAfter);
    assert.strictEqual(payload.order.paymentVerificationStatus, 'failed',
      `tracking payload must expose failed status, got ${payload.order.paymentVerificationStatus} — money-state lie regression!`);
    assert.ok(String(payload.order.paymentFailureReason || '').includes('behavioral-probe'),
      'tracking payload must expose the rejection reason to the customer');
  } finally {
    const db = conn.db;
    if (cleanup.orders.length) await db.collection('orders').deleteMany({ _id: { $in: cleanup.orders } });
    if (cleanup.products.length) await db.collection('products').deleteMany({ _id: { $in: cleanup.products } });
    await conn.close();
  }
});
