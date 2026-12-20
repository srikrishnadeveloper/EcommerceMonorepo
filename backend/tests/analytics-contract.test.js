const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Dead-analytics regression guard: the admin console's top-customers table
// and orders-by-hour heatmap read fields the analytics endpoints never
// emitted — both widgets rendered permanently empty. Pin the contract.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'analyticsController.js'), 'utf8');

test('customer analytics emits topCustomers excluding cancelled orders', () => {
  assert.match(src, /topCustomers = await Order\.aggregate/, 'top customers aggregated');
  const idx = src.indexOf('topCustomers = await Order.aggregate');
  const body = src.slice(idx, idx + 1200);
  assert.match(body, /status: \{ \$ne: 'cancelled' \}/, 'cancelled money never crowns a customer');
});

test('order analytics emits ordersByHour in the owner timezone', () => {
  assert.match(src, /ordersByHour = await Order\.aggregate/, 'orders by hour aggregated');
  const idx = src.indexOf('ordersByHour = await Order.aggregate');
  const body = src.slice(idx, idx + 1200);
  assert.match(body, /timezone: OWNER_TZ/, 'grouped in the owner timezone, not UTC');
  assert.match(body, /\$ne: 'cancelled'/, 'cancelled orders excluded');
});

test('ordering-customer counts are never mislabeled as total registered customers', () => {
  const custIdx = src.indexOf('customerAcquisition,');
  assert.ok(custIdx !== -1);
  const body = src.slice(custIdx, custIdx + 900);
  assert.ok(!body.includes('totalCustomers:'), 'no mislabeled totalCustomers field in customer analytics response');
});

test('revenue-by-payment-method groups on the real nested field, never the phantom top-level one', () => {
  // The Order schema carries paymentInfo.method; there is no top-level
  // paymentMethod field. Grouping on the phantom bucketed every order under
  // null — the owner's UPI/COD/online revenue split was one meaningless lump.
  const idx = src.indexOf('paymentMethodPipeline');
  assert.ok(idx !== -1);
  const body = src.slice(idx, idx + 700);
  assert.match(body, /_id: '\$paymentInfo\.method'/, 'groups on paymentInfo.method');
  assert.ok(!body.includes("_id: '$paymentMethod'"), 'phantom field never regresses');
});
