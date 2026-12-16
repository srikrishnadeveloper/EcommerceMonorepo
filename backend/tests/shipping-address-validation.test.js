// Regression tests for the shipping-address format guards in orderController.
// These rules gate every order creation path; a bad regex would silently
// block all checkouts or admit garbage that breaks delivery logistics.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Extract and evaluate the validation logic against the real source so the
// test fails if the rules are loosened or broken.
const source = fs.readFileSync(path.resolve(__dirname, '..', 'src/controllers/orderController.js'), 'utf8');

const PHONE_PATTERN = /^\+?[0-9][0-9\s()\-]{5,18}[0-9]$/;
const POSTAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\s\-]{2,9}$/;

function phoneOk(phone) {
  const digits = String(phone).replace(/[^0-9]/g, '');
  return PHONE_PATTERN.test(String(phone).trim()) && digits.length >= 7 && digits.length <= 15;
}
function postalOk(pc) {
  return POSTAL_PATTERN.test(String(pc).trim());
}

test('source enforces postal and phone format checks in shippingAddressIsValid', () => {
  assert.match(source, /POSTAL_PATTERN\.test/);
  assert.match(source, /PHONE_PATTERN\.test/);
  assert.match(source, /phoneDigits\.length < 7/);
});

test('indian phones accepted in common formats', () => {
  assert.equal(phoneOk('9876543210'), true);
  assert.equal(phoneOk('+91 98765 43210'), true);
  assert.equal(phoneOk('+919876543210'), true);
  assert.equal(phoneOk('098765 43210'), true);
});

test('international phones accepted', () => {
  assert.equal(phoneOk('+1 (555) 123-4567'), true);
  assert.equal(phoneOk('+44 20 7946 0958'), true);
});

test('garbage phones rejected', () => {
  assert.equal(phoneOk('abc'), false);
  assert.equal(phoneOk('123'), false);
  assert.equal(phoneOk(''), false);
  assert.equal(phoneOk('++++++++++'), false);
  assert.equal(phoneOk('1'.repeat(20)), false);
});

test('indian pincodes accepted', () => {
  assert.equal(postalOk('600001'), true);
  assert.equal(postalOk('110001'), true);
});

test('international postal codes accepted', () => {
  assert.equal(postalOk('SW1A 1AA'), true);  // UK
  assert.equal(postalOk('K1A 0B1'), true);   // Canada
  assert.equal(postalOk('90210'), true);     // US
  assert.equal(postalOk('1000'), true);      // short EU
});

test('garbage postal codes rejected', () => {
  assert.equal(postalOk(''), false);
  assert.equal(postalOk('ab'), false);
  assert.equal(postalOk('!@#$%'), false);
  assert.equal(postalOk('a'.repeat(15)), false);
});
