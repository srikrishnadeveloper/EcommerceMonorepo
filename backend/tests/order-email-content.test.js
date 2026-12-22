const test = require('node:test');
const assert = require('node:assert');

// Behavioral proof for the money-bearing content of customer order emails:
// the confirmation a customer receives must carry the exact order total,
// exact item rows (quantity x unit price), and must escape every
// user-controlled string — a customer named `<script>` or a hostile product
// name must never execute in a mail client. Zero coverage existed for this
// 600-line construction module before this pin.
test('order confirmation email carries exact money truth and escapes user input', async () => {
  if (!process.env.DATABASE) return; // harness-only behavioral check
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);

  // Intercept the sendEmail dependency BEFORE orderEmails is required —
  // it destructures sendEmail at load time, so the require cache is the seam.
  const emailPath = require.resolve('../src/utils/email');
  const captured = [];
  require.cache[emailPath] = {
    id: emailPath, filename: emailPath, loaded: true,
    exports: { sendEmail: async (args) => { captured.push(args); return { success: true }; } },
  };
  delete require.cache[require.resolve('../src/utils/orderEmails')];
  const { sendOrderConfirmationEmail } = require('../src/utils/orderEmails');

  const oid = new mongoose.Types.ObjectId();
  const order = {
    _id: oid,
    createdAt: new Date('2026-12-20T10:00:00Z'),
    total: 1248.5,
    subtotal: 1348.5,
    discount: 100,
    couponCode: 'SAVE100',
    shipping: 0,
    status: 'processing',
    items: [
      { name: 'Premium Almonds <script>alert(1)</script>', quantity: 2, price: 499.25, itemTotal: 998.5 },
      { name: 'Cashews', quantity: 1, price: 250, itemTotal: 250 },
    ],
    shippingAddress: { fullName: 'T', addressLine1: 'x', city: 'c', state: 's', postalCode: '600001', phone: '9999999999' },
  };
  const user = { name: 'Buyer <b>Bold</b>', email: 'buyer@test.local' };

  try {
    await sendOrderConfirmationEmail(user, order, {});
    assert.ok(captured.length >= 1, 'confirmation email sent');
    const customerMail = captured.find((m) => (m.email || m.to) === 'buyer@test.local');
    assert.ok(customerMail, 'a copy is addressed to the buyer');
    const html = customerMail.html;
    assert.ok(html, 'html body present');

    // money truth: exact total formatted to two decimals
    assert.ok(html.includes('₹1248.50'), 'exact order total must appear formatted — got none');
    // the full money breakdown a customer reconciles against their payment
    assert.ok(html.includes('₹1348.50'), 'subtotal exact');
    assert.ok(html.includes('−₹100.00') || html.includes('-₹100.00') || html.includes('₹100.00'), 'discount exact');
    assert.ok(html.includes('SAVE100'), 'coupon code shown so the customer recognizes the discount');
    assert.ok(html.includes('FREE'), 'free shipping rendered');
    // item rows: quantity × unit price exactness
    assert.ok(html.includes('2 × ₹499.25'), 'item quantity x price exact');
    assert.ok(html.includes('₹998.50'), 'line total (qty x unit) exact');
    assert.ok(html.includes('1 × ₹250.00'), 'second item formatted to two decimals');
    // order identity: the suffix customers recognize
    assert.ok(html.includes(oid.toString().slice(-8)), 'order number suffix present');

    // injection resistance: user-controlled strings must be entity-escaped
    assert.ok(!html.includes('<script>alert(1)</script>'), 'hostile product name executed raw — XSS in email!');
    assert.ok(!html.includes('<b>Bold</b>'), 'hostile user name rendered raw');
    assert.ok(html.includes('&lt;script&gt;') || html.includes('&lt;'), 'escaped form of hostile input present');
  } finally {
    delete require.cache[emailPath];
    delete require.cache[require.resolve('../src/utils/orderEmails')];
    await mongoose.disconnect();
  }
});

test('payment-received and cancellation emails carry exact money truth', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);

  const emailPath = require.resolve('../src/utils/email');
  const captured = [];
  require.cache[emailPath] = {
    id: emailPath, filename: emailPath, loaded: true,
    exports: { sendEmail: async (args) => { captured.push(args); return { success: true }; } },
  };
  delete require.cache[require.resolve('../src/utils/orderEmails')];
  const { sendPaymentReceivedEmail, sendOrderCancellationEmail } = require('../src/utils/orderEmails');

  const order = {
    _id: new mongoose.Types.ObjectId(),
    createdAt: new Date(),
    total: 749.5,
    subtotal: 749.5,
    shipping: 0,
    discount: 0,
    status: 'processing',
    paymentStatus: 'paid',
    items: [{ name: 'Pistachios', quantity: 1, price: 749.5, itemTotal: 749.5 }],
    shippingAddress: { fullName: 'T', addressLine1: 'x', city: 'c', state: 's', postalCode: '600001', phone: '9999999999' },
  };
  const user = { name: 'Buyer', email: 'buyer2@test.local' };

  try {
    // payment proof is the customer's receipt — the amount must be exact
    captured.length = 0;
    await sendPaymentReceivedEmail(user, order);
    const payMail = captured.find((m) => (m.email || m.to) === 'buyer2@test.local');
    assert.ok(payMail, 'payment proof sent to buyer');
    assert.ok(payMail.html.includes('749.50'), 'payment proof carries exact paid amount');

    // cancellation must show the customer what happens to their money
    captured.length = 0;
    await sendOrderCancellationEmail(user, order, 'customer-request');
    const cancelMail = captured.find((m) => (m.email || m.to) === 'buyer2@test.local');
    assert.ok(cancelMail, 'cancellation email sent to buyer');
    assert.ok(cancelMail.html.includes('749.50'), 'cancellation carries exact amount at stake');
  } finally {
    delete require.cache[emailPath];
    delete require.cache[require.resolve('../src/utils/orderEmails')];
    await mongoose.disconnect();
  }
});
