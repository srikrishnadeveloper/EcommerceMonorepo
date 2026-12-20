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
    // Anti-vacuity pin: a failed render is an empty DOM, and an axe scan
    // over an empty DOM reports zero violations. Require real content first.
    const bodyText = await page.locator('body').innerText();
    expect(
      bodyText.replace(/\s+/g, '').length,
      `anti-vacuity: ${path} rendered nearly empty — scan would pass vacuously`
    ).toBeGreaterThan(200);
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

// The comment above promised auth-gated pins "below" — they were never
// written. These are the post-login money-path surfaces: account, order
// history, checkout. Sign-in runs once in beforeAll through the real UI;
// scan quality is pinned by an anti-vacuity assertion — a blank render
// produces an empty scan report, so each page must carry real text.
const AUTH_PAGES = ['/account', '/orders', '/checkout'];
test.describe('authenticated money-path pages', () => {
  // The suite is pre-authenticated through playwright's storageState (see
  // playwright.config.ts) — logging in again inside the test misbehaves:
  // an already-authenticated session never leaves /login on submit, which
  // is exactly what red CI showed 2026-12-20. The pin that matters is that
  // the injected session is VALID — verify once, loudly, before scanning.
  test.beforeAll(async ({ browser }) => {
    const page = await browser.newPage();
    await page.goto('/account');
    await page.waitForTimeout(3000);
    const body = await page.locator('body').innerText();
    await page.close();
    if (!/My Account|Dashboard/.test(body)) {
      throw new Error('storage-state session is not authenticated — run tests/setup/create-storage-state.js first; scanning without it would cover the login page vacuously');
    }
  });

  for (const path of AUTH_PAGES) {
    test(`${path} (authenticated) has zero serious/critical violations`, async ({ page }) => {
      await page.goto(path);
      await page.waitForTimeout(4000);
      const bodyText = await page.locator('body').innerText();
      expect(
        bodyText.replace(/\s+/g, '').length,
        `anti-vacuity: ${path} rendered nearly empty — an axe scan over a blank page passes vacuously`
      ).toBeGreaterThan(200);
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
        `axe violations on ${path} (authenticated)`
      ).toEqual([]);
    });
  }
});

// Modal-open coverage — born 2026-12-21 when the dialog-behavior sweep found
// every hand-rolled modal stranded keyboard users (no Escape, no focus
// management) and the surface-only scans never rendered a modal at all.
test('clear-cart dialog open state: zero violations + Escape close + focus management', async ({ page }) => {
  await page.goto('/product/almond-flour');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  const addBtn = page.getByRole('button', { name: /add to cart/i }).first();
  await expect(addBtn).toBeVisible({ timeout: 10000 });
  await addBtn.click();
  await page.waitForTimeout(1000);
  await page.goto('/cart');
  await page.waitForTimeout(2000);
  const clearBtn = page.getByRole('button', { name: /clear cart/i }).first();
  await clearBtn.click();
  await page.waitForTimeout(1200);
  // Anti-vacuity: the dialog must genuinely be open.
  const dialog = page.locator('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])');
  expect(await dialog.count(), 'clear-cart dialog must expose dialog semantics').toBeGreaterThan(0);
  // Anti-vacuity: the open dialog must be the clear-cart one — the header search
  // dialog also matches the selector, and the first version of this test scanned
  // that instead (caught by probing the aria-label).
  const openLabel = await page.evaluate(() => document.querySelector('[role="dialog"][aria-modal="true"]:not([aria-hidden="true"])')?.getAttribute('aria-label'));
  expect(openLabel, 'the open dialog must be the clear-cart confirmation').toBe('Clear Cart?');
  // Focus must be inside the dialog — keyboard users must not be stranded beneath.
  const focusInside = await page.evaluate(() => {
    const el = document.activeElement;
    return el instanceof HTMLElement && el.closest('[role="dialog"]') !== null;
  });
  expect(focusInside, 'focus must move inside the dialog when it opens').toBe(true);
  await page.evaluate(axeSource);
  const results = await page.evaluate(async () => {
    // @ts-ignore — injected above
    return await axe.run(document, { resultTypes: ['violations'] });
  });
  const serious = results.violations.filter((v: any) => v.impact === 'serious' || v.impact === 'critical');
  expect(
    serious.map((v: any) => `${v.id} x${v.nodes.length}`),
    'axe violations in clear-cart dialog open state'
  ).toEqual([]);
  // Escape must close it.
  await page.keyboard.press('Escape');
  await page.waitForTimeout(900);
  expect(await dialog.count(), 'Escape must close the dialog').toBe(0);
});
