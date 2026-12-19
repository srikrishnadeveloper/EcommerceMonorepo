const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Dead-analytics regression guard: the admin console read lowStockCount /
// outOfStockCount / totalProducts from /products/stats, but the endpoint
// never emitted the first two and nested everything under data — the console
// showed zero products forever. Pin the contract both sides rely on.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'productController.js'), 'utf8');

test('product stats emits lowStockCount and outOfStockCount', () => {
  const statsIdx = src.indexOf('const getProductStats');
  assert.ok(statsIdx !== -1);
  const body = src.slice(statsIdx, statsIdx + 4000);
  assert.match(body, /lowStockCount/, 'low stock count emitted');
  assert.match(body, /outOfStockCount/, 'out of stock count emitted');
});

test('low stock computation is variant-aware', () => {
  const statsIdx = src.indexOf('const getProductStats');
  const body = src.slice(statsIdx, statsIdx + 4000);
  assert.match(body, /hasVariants/, 'variant products evaluated per-variant');
  assert.match(body, /Math\.min/, 'the binding constraint is the lowest variant');
});

const feSrc = readFileSync(join(__dirname, '..', '..', 'adminfrontend', 'src', 'pages', 'Analytics.tsx'), 'utf8');

test('admin analytics reads the nested stats shape', () => {
  assert.match(feSrc, /productsData\.data\?\.totalProducts/, 'total products read from data nesting');
  assert.match(feSrc, /productsData\.data\?\.lowStockCount/, 'low stock read from data nesting');
});
