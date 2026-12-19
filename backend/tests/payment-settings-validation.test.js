const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Money-in-path regression guard: a typo'd UPI ID sends customer payments
// nowhere (or to a wrong account) with zero visible error. The settings
// update path must validate the format and refuse unknown keys.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentSettingsController.js'), 'utf8');

test('UPI ID format is validated when set', () => {
  const idx = src.indexOf('const updatePaymentSettings');
  const body = src.slice(idx, idx + 4000);
  assert.match(body, /@\[a-zA-Z\]/, 'validates the handle@bankshape format');
  assert.match(body, /Invalid UPI ID format/, 'honest rejection message');
});

test('only known UPI settings keys may merge', () => {
  const idx = src.indexOf('const updatePaymentSettings');
  const body = src.slice(idx, idx + 4000);
  assert.match(body, /allowedUpiKeys/, 'allowlist exists');
  assert.ok(!body.includes('...upiSettings\n'), 'raw body spread is gone from the merge');
});
