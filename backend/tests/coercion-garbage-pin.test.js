// Coercion-garbage class pin: String({}) is the literal '[object Object]' and
// String(['a@b.com']) is 'a@b.com' — public endpoints must type-validate
// BEFORE coercing, or malformed clients write garbage into owner-facing
// surfaces. Proven live 2026-12-24: contact accepted name:{} as '[object Object]'.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const read = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'controllers', f), 'utf8');

test('contact controller type-validates string fields before coercion', () => {
  const src = read('contactController.js');
  assert.match(src, /typeof name !== 'string'/, 'name type check missing');
  assert.match(src, /typeof email !== 'string'/, 'email type check missing');
  assert.match(src, /typeof message !== 'string'/, 'message type check missing');
  // the type check must come BEFORE the String() coercion it guards
  assert.ok(src.indexOf("typeof name !== 'string'") < src.indexOf('String(name)'), 'type check must precede coercion');
});

test('newsletter controller refuses non-string emails before coercion', () => {
  const src = read('newsletterController.js');
  assert.match(src, /typeof req\.body\.email !== 'string'/, 'newsletter type check missing');
});

test('back-in-stock controller refuses non-string emails before coercion', () => {
  const src = read('backInStockController.js');
  assert.match(src, /typeof email !== 'string'/, 'back-in-stock type check missing');
});

test('forgotPassword type-validates email while keeping uniform anti-enumeration response', () => {
  const src = read('authController.js');
  const fpStart = src.indexOf('const forgotPassword');
  const fpEnd = src.indexOf('const resetPassword', fpStart);
  const fp = src.slice(fpStart, fpEnd > fpStart ? fpEnd : fpStart + 3000);
  assert.match(fp, /typeof email !== 'string'/, 'forgotPassword type check missing');
  assert.match(fp, /If an account exists for this email/, 'anti-enumeration response must stay uniform');
});
