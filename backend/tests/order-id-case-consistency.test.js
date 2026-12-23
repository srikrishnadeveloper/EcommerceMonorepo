// Regression pin: the customer-facing order reference is the last 8 hex
// characters of the Mongo _id, and every surface (storefront, admin, emails)
// renders it UPPERCASE. Five of six email templates rendered lowercase while
// the payment email and every UI rendered uppercase — customers comparing
// their payment email to their shipping email saw two different-looking order
// numbers. The suffix-lookup path normalizes input to lowercase, so the
// uppercase display form is safe end-to-end.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

const SRC = path.join(__dirname, '..', 'src');

function collectJs(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectJs(full));
    else if (entry.name.endsWith('.js')) out.push(full);
  }
  return out;
}

test('every order-id display slice(-8) is uppercased across backend src', () => {
  const offenders = [];
  for (const file of collectJs(SRC)) {
    const src = fs.readFileSync(file, 'utf8');
    // order references are order._id slices; flag any slice(-8) not uppercased
    const matches = src.match(/_id\.toString\(\)\.slice\(-8\)(?!\.toUpperCase)/g);
    if (matches) offenders.push(`${path.basename(file)}: ${matches.length} un-uppercased order-id render(s)`);
  }
  assert.deepEqual(offenders, []);
});

test('orderEmails renders the uppercase form in the confirmation subject', () => {
  const src = fs.readFileSync(path.join(SRC, 'utils', 'orderEmails.js'), 'utf8');
  assert.match(src, /slice\(-8\)\.toUpperCase\(\)/);
  assert.doesNotMatch(src, /slice\(-8\)\}/);
});
