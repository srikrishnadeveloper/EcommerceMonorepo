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

const ADMIN_PAGES = ['#analytics', '#products', '#orders', '#customers', '#payments'];

test('admin hub has zero serious/critical/heading/region violations on every page', async ({ page }) => {
  await page.goto('/');
  await page.fill('input[name="username"], input[type="text"]', 'uitest-admin');
  await page.fill('input[type="password"]', 'UiTest@12345');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3500);

  const allViolations: string[] = [];
  for (const hash of ADMIN_PAGES) {
    await page.evaluate((h) => { window.location.hash = h; }, hash);
    await page.waitForTimeout(2500);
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
