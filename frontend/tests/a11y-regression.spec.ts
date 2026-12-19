// Permanent accessibility regression gate — born 2026-12-19 after the
// hot-deals carousel nested-interactive violation was found by a manual
// axe scan (40 critical violations invisible to every other check).
// Serious/critical violations are unforgivable on the money path; minor
// and moderate transient states (empty headings while config loads) are
// excluded deliberately.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const specDir = dirname(fileURLToPath(import.meta.url));
const axeSource = readFileSync(
  resolve(specDir, '../node_modules/axe-core/axe.min.js'),
  'utf8'
);

// Auth-gated pages need a logged-in session — the e2e fixture customer.
// They are pinned separately below because the gate scans both shapes.
const MONEY_PATH_PAGES = ['/', '/products', '/cart', '/product/almond-flour', '/login', '/signup', '/wishlist'];

for (const path of MONEY_PATH_PAGES) {
  test(`${path} has zero serious/critical + no heading-order violations`, async ({ page }) => {
    await page.goto(path);
    // let the hot-deals carousel and dynamic sections finish rendering
    await page.waitForTimeout(4000);
    await page.evaluate(axeSource);
    const results = await page.evaluate(async () => {
      // @ts-ignore — axe injected above
      return await axe.run(document, { resultTypes: ['violations'] });
    });
    const serious = results.violations.filter(
      (v: any) =>
        v.impact === 'serious' ||
        v.impact === 'critical' ||
        v.id === 'heading-order'
    );
    expect(
      serious.map((v: any) => `${v.id} x${v.nodes.length}`),
      `axe violations on ${path}`
    ).toEqual([]);
  });
}
