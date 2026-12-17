const test = require('node:test');
const assert = require('node:assert');

// Guests are the majority of shoppers and have no account page — email is
// their ONLY visibility into payments, refunds and shipping. Every notification
// keyed on order.user.email silently skips them; this regression class has
// been fixed four separate times. Pin the shared resolver and scan the
// money-path controllers for raw bypasses.
test('orderRecipient resolves registered, guest, and legacy guestInfo shapes', () => {
  const { orderRecipient } = require('../src/utils/orderRecipient');
  const registered = orderRecipient({ user: { email: 'a@b.c', name: 'A' } });
  assert.strictEqual(registered.email, 'a@b.c');

  const guest = orderRecipient({ guestEmail: 'g@b.c', guestName: 'G' });
  assert.strictEqual(guest.email, 'g@b.c');
  assert.strictEqual(guest.name, 'G');

  const legacy = orderRecipient({ guestInfo: { email: 'l@b.c', name: 'L' } });
  assert.strictEqual(legacy.email, 'l@b.c');

  const shipFallback = orderRecipient({ guestEmail: 's@b.c', shippingAddress: { fullName: 'Ship Name' } });
  assert.strictEqual(shipFallback.name, 'Ship Name');

  assert.strictEqual(orderRecipient({}), null, 'no email anywhere means no recipient');
});

test('money-path notification sites never key directly on order.user.email', () => {
  const fs = require('fs');
  const payment = fs.readFileSync(require('path').join(__dirname, '../src/controllers/paymentController.js'), 'utf8');
  const admin = fs.readFileSync(require('path').join(__dirname, '../src/controllers/adminOrderController.js'), 'utf8');
  for (const [name, src] of [['paymentController', payment], ['adminOrderController', admin]]) {
    const emailLines = src.split('\n').filter((l) => l.includes('email: order.user.email'));
    assert.strictEqual(emailLines.length, 0, `${name} has notification sites bypassing the guest-inclusive resolver`);
  }
  assert.ok(payment.includes('orderRecipient'), 'payment confirmations resolve recipients through the shared helper');
  assert.ok(admin.includes('orderRecipient'), 'refund notification resolves through the shared helper');
});
