/*
 * End-to-end manual-UPI payment lifecycle smoke test. Assumes the API server
 * is running against the same MongoDB database named by DATABASE.
 *
 * Covers the money-path guards: proof submission, admin verification,
 * double-verification rejection, cancelled-order protection, and audit
 * attribution coming from the admin record rather than the request body.
 */
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const Product = require('../src/models/Product');
const Category = require('../src/models/Category');
const Admin = require('../src/models/Admin');

const baseUrl = process.env.SMOKE_BASE_URL || `http://localhost:${process.env.PORT || 5099}`;
const database = process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
  });
  let body = null;
  try { body = await response.json(); } catch { /* empty */ }
  return { status: response.status, body };
}

const SHIPPING = {
  fullName: 'CI Lifecycle',
  addressLine1: '1 Test Street',
  city: 'Chennai',
  state: 'TN',
  postalCode: '600001',
  phone: '9999999999',
};

// shapeTag varies the order shape per order: the checkout idempotency guard
// (2026-12-19) keys on payer+items+address, so two intentionally-separate
// identical orders within the guard window are indistinguishable from a
// double-submit and the second is refused with 409 — correct behavior the
// smoke must not trip over. Red in CI 2026-12-19 before this variance.
async function createGuestUpiOrder(productId, shapeTag = '') {
  const create = await request('/api/orders/guest', {
    method: 'POST',
    body: JSON.stringify({
      items: [{ productId: productId.toString(), quantity: 1 }],
      customerEmail: 'lifecycle@example.com',
      customerName: 'CI Lifecycle',
      shippingAddress: { ...SHIPPING, addressLine1: `1 Test Street${shapeTag}` },
      paymentMethod: 'upi',
    }),
  });
  assert(create.status === 201 || create.status === 200, `guest order create status ${create.status}: ${JSON.stringify(create.body)}`);
  const data = create.body.data || create.body;
  return { orderId: data._id || data.order?._id, token: data.guestAccessToken || data.order?.guestAccessToken };
}

(async () => {
  await mongoose.connect(database);
  const suffix = Date.now().toString(36);
  const category = await Category.create({ name: `CI Lifecycle Cat ${suffix}`, status: 'active' });
  const product = await Product.create({
    name: `CI Lifecycle Product ${suffix}`,
    price: 100,
    description: 'Temporary lifecycle smoke product',
    category: 'ci-lifecycle',
    categoryId: category._id,
    images: ['/ci-smoke.png'],
    inStock: true,
    trackInventory: false,
  });
  const admin = await Admin.findOneAndUpdate(
    { username: 'ci-lifecycle-admin' },
    { username: 'ci-lifecycle-admin', password: 'not-used', priority: 1, isActive: true },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const token = jwt.sign(
    { id: admin._id, type: 'admin', jti: crypto.randomUUID() },
    process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters',
    { audience: 'admin' }
  );
  const auth = { authorization: `Bearer ${token}` };
  const createdOrderIds = [];

  try {
    // 1. Happy path: guest order → UPI proof → pending verification
    const { orderId, token: guestToken } = await createGuestUpiOrder(product._id, ' (happy)');
    createdOrderIds.push(orderId);
    assert(orderId && guestToken, `order id/token missing: ${orderId} ${guestToken}`);

    const badTxn = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId, upiTransactionId: 'short', guestAccessToken: guestToken }),
    });
    assert(badTxn.status === 400, `malformed txn id should be 400, got ${badTxn.status}`);

    const txnId = `CI${suffix}`.toUpperCase().replace(/[^A-Z0-9]/g, '') + '1234567890';
    const submit = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId, upiTransactionId: txnId, guestAccessToken: guestToken }),
    });
    assert(submit.status === 200, `submit-upi status ${submit.status}: ${JSON.stringify(submit.body)}`);
    let orderDoc = await mongoose.connection.collection('orders').findOne({ _id: new mongoose.Types.ObjectId(orderId) });
    assert(orderDoc.paymentInfo?.status === 'pending_verification', `expected pending_verification, got ${orderDoc.paymentInfo?.status}`);

    // Wrong guest token must not be able to submit proofs
    const { orderId: victimId } = await createGuestUpiOrder(product._id, ' (victim)');
    createdOrderIds.push(victimId);
    const forged = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId: victimId, upiTransactionId: txnId + 'XX', guestAccessToken: '0'.repeat(48) }),
    });
    assert(forged.status === 404, `forged proof submit should be 404, got ${forged.status}`);

    // 2. Admin verification → paid + processing, attributed to the admin
    const verify = await request('/api/payment-settings/verify-payment', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ orderId, verified: true, notes: 'ci smoke', adminId: 'forged-admin-name' }),
    });
    assert(verify.status === 200, `verify-payment status ${verify.status}: ${JSON.stringify(verify.body)}`);
    orderDoc = await mongoose.connection.collection('orders').findOne({ _id: new mongoose.Types.ObjectId(orderId) });
    assert(orderDoc.paymentStatus === 'paid', `expected paid, got ${orderDoc.paymentStatus}`);
    assert(orderDoc.status === 'processing', `expected processing, got ${orderDoc.status}`);
    const timeline = JSON.stringify(orderDoc.timeline || []);
    assert(!timeline.includes('forged-admin-name'), 'audit trail must ignore body-supplied adminId');
    const verifiedEntry = (orderDoc.timeline || []).find(e => e.action === 'Payment Verified');
    assert(verifiedEntry?.performedBy === 'ci-lifecycle-admin', `audit attribution wrong: ${JSON.stringify(verifiedEntry)}`);

    // 3. Double verification rejected
    const reverify = await request('/api/payment-settings/verify-payment', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ orderId, verified: true }),
    });
    assert(reverify.status === 400, `double verify should be 400, got ${reverify.status}`);

    // 4. Cancelled orders: verify must be 409, proof submission must be 409
    const { orderId: cancelId, token: cancelToken } = await createGuestUpiOrder(product._id, ' (cancel)');
    createdOrderIds.push(cancelId);
    await mongoose.connection.collection('orders').updateOne(
      { _id: new mongoose.Types.ObjectId(cancelId) },
      { $set: { status: 'cancelled' } }
    );
    const verifyCancelled = await request('/api/payment-settings/verify-payment', {
      method: 'POST',
      headers: auth,
      body: JSON.stringify({ orderId: cancelId, verified: true }),
    });
    assert(verifyCancelled.status === 409, `verify cancelled should be 409, got ${verifyCancelled.status}`);
    const submitCancelled = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId: cancelId, upiTransactionId: txnId + 'YY', guestAccessToken: cancelToken }),
    });
    assert(submitCancelled.status === 409, `submit on cancelled should be 409, got ${submitCancelled.status}`);

    // 5. Duplicate transaction id across orders rejected
    const { orderId: dupId, token: dupToken } = await createGuestUpiOrder(product._id, ' (dup)');
    createdOrderIds.push(dupId);
    const dupSubmit = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId: dupId, upiTransactionId: txnId, guestAccessToken: dupToken }),
    });
    assert(dupSubmit.status === 409 || dupSubmit.status === 400,
      `duplicate txn id should be rejected, got ${dupSubmit.status}: ${JSON.stringify(dupSubmit.body)}`);

    console.log('smoke-payment-lifecycle: all assertions passed');
  } finally {
    for (const id of createdOrderIds) {
      if (id) await mongoose.connection.collection('orders').deleteOne({ _id: new mongoose.Types.ObjectId(id) });
    }
    await Product.deleteOne({ _id: product._id });
    await Category.deleteOne({ _id: category._id });
    await mongoose.disconnect();
  }
})().catch((err) => {
  console.error('smoke-payment-lifecycle FAILED:', err.message);
  process.exit(1);
});
