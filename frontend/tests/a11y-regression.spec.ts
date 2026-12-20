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
  test.beforeEach(async ({ page }) => {
    await page.goto('/login');
    await page.fill('input[type="email"]', process.env.E2E_USER_EMAIL || 'e2e@test.local');
    await page.fill('input[type="password"]', process.env.E2E_USER_PASSWORD || 'E2eTest@12345');
    await page.click('button[type="submit"]');
    await page.waitForTimeout(3000);
    // Auth-confirmed pin: a failed login leaves us on /login, and every
    // "authenticated" scan below would silently cover the login page
    // instead — green over the wrong DOM. Fail loudly instead.
    expect(page.url(), 'fixture customer login must succeed').not.toContain('/login');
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
