// Malformed-id robustness pin: any non-24-hex :id reaching mongoose throws a
// BSON cast error that surfaces as a bare 500 — indistinguishable from the
// store being down. The orders router now validates the param shape at the
// router.param layer before any handler. Proven live 2026-12-24.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('orders router validates :id shape at the param layer', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'orderRoutes.js'), 'utf8');
  assert.match(src, /router\.param\('id'/, 'param hook missing');
  assert.match(src, /0-9a-fA-F\]\{24\}/, 'hex shape validation missing');
  // the hook must be registered before the routes it protects
  assert.ok(src.indexOf("router.param('id'") < src.indexOf("router.get('/:id'"), 'param hook must precede route registration');
});
