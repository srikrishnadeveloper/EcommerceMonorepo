// Guest order recovery must actually rotate the access token. Born 2026-12-23
// when the browser-driven verification lane found the recovery flow completely
// dead: isValidEmail was missing from the inputValidation destructure, every
// request threw before rotating, and the anti-enumeration uniform response —
// correct in itself — rendered the failure invisible. The rotation promise
// ('older links no longer work') was theater for the entire life of the flow.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-with-at-least-32-characters!!';

const GUEST_EMAIL = 'recovery-rotation@test.local';
let orderId;
let originalToken;

before(async () => {
  if (!process.env.DATABASE) return;
  await mongoose.connect(process.env.DATABASE);
  const Order = require('../src/models/Order');
  const Product = require('../src/models/Product');
  const { generateGuestAccessToken, hashGuestAccessToken } = require('../src/utils/guestAccess');
  await Order.deleteMany({ guestEmail: GUEST_EMAIL });
  const product = await Product.findOne();
  if (!product) throw new Error('fixture product required');
  originalToken = generateGuestAccessToken();
  const order = await Order.create({
    items: [{ product: product._id, name: 'fixture', quantity: 1, price: 100, itemTotal: 100 }],
    shippingAddress: { fullName: 'Rotation Test', addressLine1: '1 Test St', city: 'Chennai', state: 'TN', postalCode: '600001', phone: '9876543210' },
    paymentInfo: { method: 'cod', status: 'initiated' },
    subtotal: 100, shipping: 10, total: 110,
    guestEmail: GUEST_EMAIL,
    guestName: 'Rotation Test',
    guestAccessTokenHash: hashGuestAccessToken(originalToken)
  });
  orderId = order._id.toString();
});

after(async () => {
  if (!process.env.DATABASE) return;
  const Order = require('../src/models/Order');
  await Order.deleteMany({ guestEmail: GUEST_EMAIL });
  await mongoose.disconnect();
});

function base() {
  return (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
}

test('recovery rotates the token hash in the database', async () => {
  if (!process.env.DATABASE) return;
  const Order = require('../src/models/Order');
  const before_ = await Order.findById(orderId).select('+guestAccessTokenHash');
  const res = await fetch(`${base()}/orders/guest/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: GUEST_EMAIL, orderId: orderId.slice(-8) })
  });
  assert.strictEqual(res.status, 200);
  const after_ = await Order.findById(orderId).select('+guestAccessTokenHash');
  assert.notStrictEqual(
    String(after_.guestAccessTokenHash),
    String(before_.guestAccessTokenHash),
    'a matching recovery request must rotate the stored token hash — an unchanged hash means the rotation promise is theater'
  );
});

test('the pre-recovery token no longer grants access after rotation', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/orders/guest/${orderId}?accessToken=${originalToken}`);
  assert.strictEqual(res.status, 404, 'the rotated-out token must be dead');
});

test('recovery response stays uniform for non-matching orders', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/orders/guest/recover`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'nobody@nowhere.test', orderId: 'deadbeef' })
  });
  assert.strictEqual(res.status, 200);
  const body = await res.json();
  assert.ok(/fresh tracking link is on its way/i.test(body.message), 'anti-enumeration uniform response must be preserved');
});
