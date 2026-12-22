const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {
  FREE_SHIPPING_THRESHOLD,
  FLAT_SHIPPING_FEE,
} = require('../src/utils/orderPricing');

// The production storefront promises free shipping over ₹500 while real
// products are ₹199+. The charge path, estimate path, fallback copy and seed
// copy must not drift apart again: customers must be charged what the store
// promises.
test('shipping threshold and fee are consistent across charge, estimate, and copy', () => {
  assert.strictEqual(FREE_SHIPPING_THRESHOLD, 500);
  assert.strictEqual(FLAT_SHIPPING_FEE, 10);

  const frontendPricing = fs.readFileSync(path.join(__dirname, '../../frontend/src/utils/pricing.ts'), 'utf8');
  assert.match(frontendPricing, /FREE_SHIPPING_THRESHOLD\s*=\s*500/);
  assert.match(frontendPricing, /FLAT_SHIPPING_FEE\s*=\s*10/);

  const fallback = fs.readFileSync(path.join(__dirname, '../../frontend/src/components/AnnouncementBar.tsx'), 'utf8');
  const defaults = fs.readFileSync(path.join(__dirname, '../src/controllers/siteConfigController.js'), 'utf8');
  const seed = fs.readFileSync(path.join(__dirname, '../scripts/seed-site-config.js'), 'utf8');
  const faq = fs.readFileSync(path.join(__dirname, '../../frontend/src/components/FAQPage.tsx'), 'utf8');
  for (const [label, source] of [['fallback', fallback], ['defaults', defaults], ['seed', seed], ['faq', faq]]) {
    assert.match(source, /₹500/, `${label} must promise the actual ₹500 threshold`);
    assert.doesNotMatch(source, /₹50(?!\d)/, `${label} must not resurrect the false ₹50 promise`);
  }
});

test('storefront cart service has no divergent inline shipping rule', () => {
  const cartService = fs.readFileSync(path.join(__dirname, '../../frontend/src/services/cartService.js'), 'utf8');
  assert.match(cartService, /computeOrderEstimate/);
  assert.doesNotMatch(cartService, />\s*50\s*\?\s*0\s*:\s*10/);
  assert.doesNotMatch(cartService, />\s*500\s*\?\s*0\s*:\s*10/);
});
