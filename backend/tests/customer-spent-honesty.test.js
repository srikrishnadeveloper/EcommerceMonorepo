const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// 'Total spent' is decision-grade money surface in the admin console: the
// owner reads it to judge customer value. Before the fix it summed unpaid
// orders too — a customer who never paid a rupee showed Rs 2,577 'spent'.
// The pin locks the paid-only semantics.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'customerController.js'), 'utf8');

test('totalSpent derives from paid orders only', () => {
  assert.match(src, /paidOrders\s*=\s*orders\.filter\(\(order\)\s*=>\s*order\.paymentStatus === 'paid'\)/);
  assert.match(src, /totalSpent\s*=\s*paidOrders\.reduce/);
});

test('cancelled and refunded orders are excluded from the order set', () => {
  assert.match(src, /status:\s*\{\s*\$nin:\s*\['cancelled',\s*'refunded'\]\s*\}/);
});

test('average order value divides by paid orders, not all orders', () => {
  assert.match(src, /averageOrderValue\s*=\s*paidOrders\.length\s*>\s*0\s*\?\s*totalSpent\s*\/\s*paidOrders\.length/);
});

const analyticsSrc = readFileSync(join(__dirname, '..', 'src', 'services', 'analyticsService.js'), 'utf8');

test('analytics customer segments also derive money from paid orders only', () => {
  const block = analyticsSrc.slice(analyticsSrc.indexOf('updateCustomerAnalytics'));
  assert.match(block, /paidOrders\s*=\s*customerOrders\.filter\(\(order\)\s*=>\s*order\.paymentStatus === 'paid'\)/);
  assert.match(block, /totalSpent\s*=\s*paidOrders\.reduce/);
});

test('analytics excludes refunded orders from the customer order set', () => {
  const block = analyticsSrc.slice(analyticsSrc.indexOf('updateCustomerAnalytics'));
  assert.match(block, /\$nin:\s*\['cancelled',\s*'refunded'\]/);
});
