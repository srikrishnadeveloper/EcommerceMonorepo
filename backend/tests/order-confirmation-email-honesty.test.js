const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('module');

// Transactional-email honesty pin (2026-12-23): the order confirmation email
// must not claim an unpaid order is being processed, must carry payment
// instructions for manual-UPI orders, and must mirror the checkout dispatch
// promise (5-7 business days) instead of a fictional single delivery date.

const origLoad = Module._load;
let captures = [];
Module._load = function (request, parent, isMain) {
  if (request === './email') {
    return { sendEmail: async (args) => { captures.push(args); return { success: true }; } };
  }
  return origLoad.apply(this, arguments);
};

const { sendOrderConfirmationEmail } = require('../src/utils/orderEmails');

const base = {
  _id: { toString: () => 'abc12345xyz789' }, total: 500, subtotal: 480, shipping: 10,
  tax: 10, discount: 0, couponDiscount: 0, createdAt: new Date(), status: 'pending',
  items: [], shippingAddress: { fullName: 'T', street: 's', city: 'c', state: 'st', zipCode: '1', country: 'IN' },
};

async function renderCustomerEmail(order) {
  captures = [];
  await sendOrderConfirmationEmail({ name: 'Test', email: 't@t.com' }, { ...base, ...order }, {});
  const cust = captures.find((c) => c.email === 't@t.com');
  assert.ok(cust, 'customer email was sent');
  return cust.html;
}

test('unpaid manual-UPI order: honest payment-pending copy, no false processing claim', async () => {
  const html = await renderCustomerEmail({ paymentStatus: 'unpaid', paymentInfo: { method: 'manual_upi' } });
  assert.ok(html.includes('not yet paid'), 'discloses payment outstanding');
  assert.ok(html.includes('transaction reference'), 'tells the customer how to complete payment');
  assert.ok(!html.includes('are processing it now'), 'never claims an unpaid order is being processed');
  assert.ok(html.includes('of payment verification'), 'dispatch clock honestly starts at verification');
});

test('paid order: normal processing copy, no payment alarm', async () => {
  const html = await renderCustomerEmail({ paymentStatus: 'paid', paymentInfo: { method: 'manual_upi' } });
  assert.ok(html.includes('are processing it now'), 'processing copy for paid orders');
  assert.ok(!html.includes('not yet paid'), 'no false payment alarm');
  assert.ok(html.includes('Within 5–7 business days'), 'mirrors the checkout dispatch promise exactly');
  assert.ok(!html.includes('Estimated Delivery'), 'no fictional single delivery date');
});

test('no transactional email promises refund timing that contradicts the published policy', () => {
  const { readFileSync } = require('fs');
  const { join } = require('path');
  const emailsSrc = readFileSync(join(__dirname, '..', 'src', 'utils', 'orderEmails.js'), 'utf8');
  assert.ok(!emailsSrc.includes('3-5 business days'), 'cancellation email overpromises vs the 7-14 policy');
  assert.ok(emailsSrc.includes('7 to 14 business days'), 'cancellation email mirrors the published policy window');
  const policySrc = readFileSync(join(__dirname, '..', '..', 'frontend', 'src', 'pages', 'PoliciesPage.tsx'), 'utf8');
  assert.ok(policySrc.includes('7 to 14 business days'), 'policy still states the window the email mirrors');
});
