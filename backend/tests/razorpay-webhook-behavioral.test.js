const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

// Behavioral proof of webhook authenticity enforcement — the money-critical
// boundary: a forged payment.captured webhook must NEVER mark an order paid,
// and a correctly-signed one must. Without signature enforcement anyone who
// knows the endpoint can mark their own orders paid for free.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const SECRET = 'probe-webhook-secret-12345';

async function webhook(payloadObj, signature) {
  const ip = `10.85.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const raw = Buffer.from(JSON.stringify(payloadObj));
  const r = await fetch(`${BASE}/payments/razorpay/webhook`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(signature ? { 'x-razorpay-signature': signature } : {}),
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: raw,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const sign = (payloadObj) =>
  crypto.createHmac('sha256', SECRET).update(Buffer.from(JSON.stringify(payloadObj))).digest('hex');

const capturedEvent = (orderId, razorpayOrderId) => ({
  event: 'payment.captured',
  payload: { payment: { entity: { id: `pay_probe${Date.now()}`, order_id: razorpayOrderId, notes: { orderId }, amount: 10000, currency: 'INR', status: 'captured' } } },
});

test('behavioral: forged webhook never pays an order; validly-signed one does', async () => {
  if (!process.env.DATABASE) return;
  // requires the harness booted with RAZORPAY_WEBHOOK_SECRET=probe-webhook-secret-12345
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const db = conn.db;
    const mkOrder = async () => {
      const r = await db.collection('orders').insertOne({
        user: new mongoose.Types.ObjectId(),
        items: [{ name: 'webhook-fixture', quantity: 1, price: 100, itemTotal: 100, product: new mongoose.Types.ObjectId() }],
        shippingAddress: { fullName: 'T', phone: '9', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001', country: 'India' },
        paymentMethod: 'razorpay', itemsPrice: 100, shippingPrice: 0, taxPrice: 0, totalPrice: 100,
        subtotal: 100, total: 100,
        status: 'pending', paymentStatus: 'unpaid',
        paymentInfo: { status: 'initiated', method: 'razorpay', paymentId: `order_rp_${Date.now()}${Math.floor(Math.random() * 1e4)}` },
        createdAt: new Date(), updatedAt: new Date(),
      });
      ids.push(r.insertedId);
      return r.insertedId;
    };

    // 1. FORGED signature on a captured event — must reject, order stays unpaid
    const forgedTarget = await mkOrder();
    const forgedDoc = await db.collection('orders').findOne({ _id: forgedTarget });
    const ev = capturedEvent(String(forgedTarget), forgedDoc.paymentInfo.paymentId);
    const forged = await webhook(ev, 'deadbeef'.repeat(8));
    assert.ok([400, 401, 403].includes(forged.status),
      `forged webhook accepted with ${forged.status} — free orders possible!`);
    const afterForged = await db.collection('orders').findOne({ _id: forgedTarget });
    assert.strictEqual(afterForged.paymentStatus, 'unpaid', 'forged webhook mutated payment state — critical vulnerability!');

    // 2. missing signature entirely — must reject
    const noSig = await webhook(ev);
    assert.ok([400, 401, 403].includes(noSig.status), `unsigned webhook accepted with ${noSig.status}!`);

    // 3. correctly-signed capture — the legitimate path MUST work (a webhook
    //    pipeline that rejects everything is silent revenue loss)
    const legitTarget = await mkOrder();
    const legitDoc = await db.collection('orders').findOne({ _id: legitTarget });
    const lev = capturedEvent(String(legitTarget), legitDoc.paymentInfo.paymentId);
    const legit = await webhook(lev, sign(lev));
    assert.strictEqual(legit.status, 200,
      `validly-signed webhook rejected: ${JSON.stringify(legit.json).slice(0, 200)} — the real payment pipeline would break`);
    const afterLegit = await db.collection('orders').findOne({ _id: legitTarget });
    assert.strictEqual(afterLegit.paymentStatus, 'paid',
      `correctly-signed capture did not mark the order paid (got ${afterLegit.paymentStatus}) — money arrives but orders stay unpaid!`);

    // 4. replay the identical webhook (Razorpay retries deliveries) — must be
    //    idempotent: acknowledged without error, no double-processing
    const replay = await webhook(lev, sign(lev));
    assert.strictEqual(replay.status, 200, `webhook replay errored: ${replay.status}`);
    const afterReplay = await db.collection('orders').findOne({ _id: legitTarget });
    assert.strictEqual(afterReplay.paymentStatus, 'paid', 'replay corrupted the paid state');
    // one payment id recorded once — a second distinct capture for the same
    //    order must not silently attach a conflicting payment either
    const conflictEv = capturedEvent(String(legitTarget), legitDoc.paymentInfo.paymentId);
    conflictEv.payload.payment.entity.id = 'pay_conflictingprobe';
    const conflict = await webhook(conflictEv, sign(conflictEv));
    assert.ok([200, 409].includes(conflict.status), `conflict probe unexpected status ${conflict.status}`);
    const afterConflict = await db.collection('orders').findOne({ _id: legitTarget });
    assert.strictEqual(afterConflict.paymentStatus, 'paid', 'conflicting capture corrupted state');
  } finally {
    if (ids.length) await conn.db.collection('orders').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});
