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
  // Fourteen real operator surfaces each get navigation settle time plus an
  // axe pass; the shared 45s default is below that honest serial budget.
  test.setTimeout(120_000);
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

// Modal-open states are separate render paths the surface scan never covers —
// the first modal probe (2026-12-21) found a critical nameless icon button, a
// failing-contrast discount badge, and absent dialog semantics invisible to
// every surface scan. Pin the flagship operator modal open.
test('product edit modal open state has zero serious/critical violations', async ({ page }) => {
  await page.goto('/');
  await page.fill('input[name="username"], input[type="text"]', 'uitest-admin');
  await page.fill('input[type="password"]', 'UiTest@12345');
  await page.click('button[type="submit"]');
  await page.waitForTimeout(3500);
  await page.getByRole('button', { name: /^Products$/i }).first().click();
  await page.waitForTimeout(2500);
  // Residue-immune location — see admin-core.spec.ts
  const search = page.locator('input[placeholder*="Search products"]');
  if (await search.count()) {
    await search.fill('Almond Flour');
    await page.waitForTimeout(1800);
  }
  const row = page.locator('tr, [class*="card"], [class*="row"]').filter({ hasText: 'Almond Flour' }).first();
  await row.locator('button').filter({ hasText: /edit/i }).first().click();
  await page.waitForTimeout(2000);
  // Anti-vacuity: the modal must genuinely be open — scanning the surface
  // underneath instead would pass vacuously.
  const nameInput = page.locator('input[name="name"]');
  await expect(nameInput).toHaveValue('Almond Flour');
  // Dialog semantics: screen readers need role=dialog + aria-modal to
  // understand the context shift — pin the structure, not just the scan.
  const dialog = page.locator('[role="dialog"][aria-modal="true"]');
  expect(await dialog.count(), 'modal must expose dialog semantics').toBeGreaterThan(0);
  // Dialog behavior (WCAG focus-order / dialog pattern): focus must move
  // inside the dialog when it opens, and Escape must close it. Hand-rolled
  // modals almost never manage either — pinned so they cannot regress.
  const focusInside = await page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.closest('[role="dialog"]') !== null;
  });
  expect(focusInside, 'focus must move inside the dialog when it opens').toBe(true);
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  expect(await dialog.count(), 'Escape must close the dialog').toBe(0);
  // Reopen for the scan below — the assertions above consumed the instance.
  await row.locator('button').filter({ hasText: /edit/i }).first().click();
  await page.waitForTimeout(1500);
  await expect(nameInput).toHaveValue('Almond Flour');
  await page.evaluate(axeSource);
  const results = await page.evaluate(async () => {
    // @ts-ignore — injected above
    return await axe.run(document, { resultTypes: ['violations'] });
  });
  const serious = results.violations.filter(
    (v: any) => v.impact === 'serious' || v.impact === 'critical' || v.id === 'heading-order'
  );
  expect(
    serious.map((v: any) => `${v.id} x${v.nodes.length}`),
    'axe violations in modal-open state'
  ).toEqual([]);
});
