const test = require('node:test');
const assert = require('node:assert/strict');

// Return-decision guard pins (2026-12-23), found by the browser-driven
// return lane: (1) re-deciding a return silently overwrote adminResponse —
// decisions are now final; (2) restock no longer fires for orders that never
// consumed inventory.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function adminToken() {
  const r = await fetch(`${BASE}/admin-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
  });
  return (await r.json()).token;
}

test('return re-decision refuses honestly instead of overwriting', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const token = await adminToken();
    const runId = `retpin-${Date.now()}`;
    const ins = await conn.collection('orders').insertOne({
      status: 'delivered', paymentStatus: 'paid', total: 100, items: [],
      createdAt: new Date(), shippingAddress: { fullName: runId },
      inventoryUpdated: true,
      returnRequest: { requested: true, message: 'pin', status: 'approved', adminResponse: 'original decision', respondedAt: new Date(), restocked: true },
    });
    const r = await fetch(`${BASE}/admin/orders/${ins.insertedId}/return`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'rejected', adminResponse: 'override attempt' }),
    });
    assert.equal(r.status, 409, `expected 409 final-decision refusal, got ${r.status}`);
    const j = await r.json();
    assert.match(j.message || '', /already approved/i, 'honest finality copy');
    const doc = await conn.collection('orders').findOne({ _id: ins.insertedId });
    assert.equal(doc.returnRequest.adminResponse, 'original decision', 'original decision not overwritten');
    await conn.collection('orders').deleteOne({ _id: ins.insertedId });
  } finally {
    await conn.close();
  }
});

test('approval of a non-consuming order does not inflate stock', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const token = await adminToken();
    const runId = `retpin2-${Date.now()}`;
    const prod = await conn.collection('products').insertOne({
      name: `Pin ${runId}`, slug: runId, price: 10, stockQuantity: 50, category: 'test',
      description: 'pin', images: ['x.png'], createdAt: new Date(),
    });
    // Clone a real order's shape exactly — synthetic fixtures fail schema
    // validation (the malformed-order 500 nit), so the fixture starts valid.
    // Self-sufficient schema-valid fixture — cloning ambient orders made the
    // pin depend on other tests' leftovers (CI-seeded mongo has no template).
    const clone = {
      guestEmail: `${runId}@test.local`, guestName: 'Pin',
      items: [{ product: prod.insertedId, name: `Pin ${runId}`, price: 10, quantity: 2, itemTotal: 20 }],
      subtotal: 20, shipping: 0, total: 20,
      shippingAddress: { fullName: runId, addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      inventoryUpdated: false, // never consumed — the shape that inflated before
      returnRequest: { requested: true, message: 'pin', status: 'pending' },
      timeline: [],
    };
    const order = await conn.collection('orders').insertOne(clone);
    const r = await fetch(`${BASE}/admin/orders/${order.insertedId}/return`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'approved', adminResponse: 'ok' }),
    });
    const j = await r.json();
    assert.equal(j.success, true, 'approval itself succeeds');
    const p = await conn.collection('products').findOne({ _id: prod.insertedId });
    assert.equal(p.stockQuantity, 50, `stock must not inflate on consumption-less orders (got ${p.stockQuantity})`);
    await conn.collection('orders').deleteOne({ _id: order.insertedId });
    await conn.collection('products').deleteOne({ _id: prod.insertedId });
  } finally {
    await conn.close();
  }
});
