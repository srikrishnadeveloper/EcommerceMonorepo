// Permanent accessibility regression gate for the admin hub — born
// 2026-12-19 after the first axe scan found contrast/heading/landmark
// violations invisible to every other check.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { dirname, resolve } from 'path';

const specDir = dirname(fileURLToPath(import.meta.url));
const axeSource = readFileSync(
  resolve(specDir, '../node_modules/axe-core/axe.min.js'),
  'utf8'
);

const ADMIN_PAGES = ['#analytics', '#products', '#orders', '#customers', '#payments', '#coupons', '#categories', '#reviews', '#bulk-email', '#export', '#images', '#admin-management', '#about-page', '#settings'];

test('admin hub has zero serious/critical/heading/region violations on every page', async ({ page }) => {
  await page.goto('/');
  await page.fill('input[name="username"], input[type="text"]', 'uitest-admin');
  await page.fill('input[type="password"]', 'UiTest@12345');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3500);

  // Navigation must go through the real UI: the dashboard reads the hash
  // once at mount and has no hashchange listener, so assigning
  // window.location.hash navigates nowhere — the first version of this spec
  // scanned the landing page once per entry and reported it as five pages.
  const NAV_LABELS: Record<string, RegExp> = {
    '#analytics': /^Analytics$/i,
    '#products': /^Products$/i,
    '#orders': /^Orders$/i,
    '#customers': /^Customers$/i,
    '#payments': /^Payments$/i,
    '#coupons': /^Coupons$/i,
    '#categories': /^Categories$/i,
    '#reviews': /^Reviews$/i,
    '#bulk-email': /^Bulk Email$/i,
    '#export': /^Export Reports$/i,
    '#images': /^Images$/i,
    '#admin-management': /^Admin/i,
    '#about-page': /^About/i,
    '#settings': /^Settings$/i,
  };
  const allViolations: string[] = [];
  let previousText = '';
  for (const hash of ADMIN_PAGES) {
    const label = NAV_LABELS[hash];
    if (!label) throw new Error(`no nav label mapped for ${hash}`);
    await page.getByRole('button', { name: label }).first().click();
    await page.waitForTimeout(2500);
    // Anti-vacuity pin: if navigation silently failed, every scan covers the
    // same skeleton and this suite reports green over nothing. Require the
    // rendered content to actually change between pages.
    const bodyText = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    if (bodyText === previousText) {
      allViolations.push(`${hash}: navigation produced identical content — vacuous scan`);
    }
    previousText = bodyText;
    await page.evaluate(axeSource);
    const results = await page.evaluate(async () => {
      // @ts-ignore — injected above
      return await axe.run(document, { resultTypes: ['violations'] });
    });
    for (const v of results.violations as any[]) {
      if (v.impact === 'serious' || v.impact === 'critical' || v.id === 'heading-order' || v.id === 'region') {
        allViolations.push(`${hash}: ${v.id} x${v.nodes.length}`);
      }
    }
  }
  expect(allViolations, 'axe violations across admin pages').toEqual([]);
});
