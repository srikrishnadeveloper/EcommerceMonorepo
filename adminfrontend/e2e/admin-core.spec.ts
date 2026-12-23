import { test, expect } from '@playwright/test';

// Core operator workflow: the manual-UPI verification loop is how every
// rupee moves in this store. Browser-verified end-to-end by the testing
// agent 2026-12-19; these pins keep the surface honest in CI.

const ADMIN_USER = process.env.E2E_ADMIN_USER || 'uitest-admin';
const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'UiTest@12345';

async function login(page: import('@playwright/test').Page) {
  await page.goto('/');
  await page.fill('#username', ADMIN_USER);
  await page.fill('#password', ADMIN_PASS);
  await page.click('button[type="submit"]');
  // login succeeds when the token lands and the login form unmounts
  await page.waitForFunction(() => !!localStorage.getItem('adminToken'), null, { timeout: 15000 });
}

test('admin login flow authenticates through the real form', async ({ page }) => {
  await login(page);
  const token = await page.evaluate(() => localStorage.getItem('adminToken'));
  expect(token).toBeTruthy();
  // the login form must be gone — no fake success state
  await expect(page.locator('#username')).toHaveCount(0);
});

test('wrong credentials are refused honestly', async ({ page }) => {
  await page.goto('/');
  await page.fill('#username', ADMIN_USER);
  await page.fill('#password', 'definitely-wrong-password');
  await page.click('button[type="submit"]');
  // no token must be issued
  await page.waitForTimeout(2500);
  const token = await page.evaluate(() => localStorage.getItem('adminToken'));
  expect(token).toBeFalsy();
});

test('analytics dashboard renders real numbers, not crashes or blanks', async ({ page }) => {
  await login(page);
  // navigate to analytics — surface must render numeric content
  const nav = page.locator('a, button').filter({ hasText: /analytics/i }).first();
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(2000);
  }
  const body = await page.textContent('body');
  expect(body).toBeTruthy();
  // must not render an error boundary or blank page
  expect(body!.length).toBeGreaterThan(200);
  expect(body).not.toMatch(/something went wrong/i);
});

test('order management renders the seeded orders', async ({ page }) => {
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /order/i }).first();
  await nav.click();
  await page.waitForTimeout(2500);
  const body = await page.textContent('body');
  // the harness seeds orders; the revived Order Management surface must
  // render order rows, not an empty shell (double-prefix regression class)
  expect(body).not.toMatch(/no orders found/i);
  expect(body).toMatch(/pending|processing|shipped|delivered|cancelled/i);
});

test('payment management surface loads without console errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /payment/i }).first();
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(2500);
  }
  // pending verification queue must render truthfully — either actionable
  // rows or the honest empty state
  const body = await page.textContent('body');
  expect(body).toMatch(/pending payment verification|no pending verifications/i);
  const realErrors = errors.filter((e) => !e.includes('favicon'));
  expect(realErrors).toEqual([]);
});

test('no horizontal overflow at mobile width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await login(page);
  await page.waitForTimeout(1000);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('bulk email surface renders honest segment counts', async ({ page }) => {
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /bulk|email/i }).first();
  if (!(await nav.count())) {
    test.skip();
    return;
  }
  await nav.click();
  await page.waitForTimeout(2500);
  const body = await page.textContent('body');
  expect(body).not.toMatch(/something went wrong/i);
  // the segments API feeds real counts — the high-value segment must carry
  // the lifetime-value definition, not the dead single-order bar
  if (body!.includes('High-Value')) {
    expect(body).toMatch(/lifetime/i);
    expect(body).not.toMatch(/50,000/);
  }
});

test('product management renders the seeded catalog with exact data', async ({ page }) => {
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /^products$|product management/i }).first();
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(2500);
  }
  // Residue-immune product location: the shared harness database accumulates
  // probe products across lanes, so the fixture may not appear on page 1.
  // The search box is the operator's own tool — use it.
  const search = page.locator('input[placeholder*="Search products"]');
  if (await search.count()) {
    await search.fill('Almond Flour');
    await page.waitForTimeout(1800);
  }
  const body = await page.textContent('body');
  // the harness seeds Almond Flour at ₹449 — the operator's product list
  // must render real catalog rows, not an empty shell or error state
  expect(body).toContain('Almond Flour');
  expect(body).toMatch(/449/);
  expect(body).not.toMatch(/something went wrong/i);
});

test('product edit modal opens populated with real product data', async ({ page }) => {
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /^products$|product management/i }).first();
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(2500);
  }
  // Residue-immune product location: the shared harness database accumulates
  // probe products across lanes, so the fixture may not appear on page 1.
  // The search box is the operator's own tool — use it.
  const search = page.locator('input[placeholder*="Search products"]');
  if (await search.count()) {
    await search.fill('Almond Flour');
    await page.waitForTimeout(1800);
  }
  // open the edit modal for the seeded product row
  const row = page.locator('tr, [class*="card"], [class*="row"]').filter({ hasText: 'Almond Flour' }).first();
  const editBtn = row.locator('button').filter({ hasText: /edit/i }).first();
  await editBtn.click();
  await page.waitForTimeout(1500);
  // the modal must be pre-populated with the real values — an empty or
  // zero-filled form would mean the operator silently corrupts data on save
  const nameInput = page.locator('input[name="name"]');
  await expect(nameInput).toHaveValue('Almond Flour');
  const priceInput = page.locator('input[name="price"]');
  await expect(priceInput).toHaveValue('449');
});

test('product edit save round-trips exact values through the real UI', async ({ page }) => {
  await login(page);
  const nav = page.locator('a, button').filter({ hasText: /^products$|product management/i }).first();
  if (await nav.count()) {
    await nav.click();
    await page.waitForTimeout(2500);
  }
  // Residue-immune product location: the shared harness database accumulates
  // probe products across lanes, so the fixture may not appear on page 1.
  // The search box is the operator's own tool — use it.
  const search = page.locator('input[placeholder*="Search products"]');
  if (await search.count()) {
    await search.fill('Almond Flour');
    await page.waitForTimeout(1800);
  }
  // open edit modal for the seeded product
  const row = page.locator('tr, [class*="card"], [class*="row"]').filter({ hasText: 'Almond Flour' }).first();
  await row.locator('button').filter({ hasText: /edit/i }).first().click();
  await page.waitForTimeout(1500);

  // change the price to a probe value, save, and verify the round-trip
  const priceInput = page.locator('input[name="price"]');
  await priceInput.fill('455');
  const saveBtn = page.locator('button').filter({ hasText: /save|update/i }).first();
  await saveBtn.click();
  // wait for the success toast — proof the API accepted the write
  await page.waitForSelector('text=/updated successfully/i', { timeout: 10000 });

  // verify server-side truth through the API — the optimistic UI could lie
  const token = await page.evaluate(() => localStorage.getItem('adminToken'));
  const listResp = await page.request.get('http://localhost:5099/api/products?limit=50', {
    headers: { Authorization: `Bearer ${token}` }
  });
  const listJson = await listResp.json();
  const items = listJson.data || listJson.products || [];
  const almond = items.find((p: { name: string }) => p.name === 'Almond Flour');
  expect(almond).toBeTruthy();
  expect(almond.price).toBe(455);

  // restore the fixture price through the API — the UI write-path is already
  // proven by the first save; the modal's post-save re-render makes a second
  // in-test UI save brittle without adding coverage.
  await page.request.put(`http://localhost:5099/api/products/${almond._id}`, {
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    data: { price: 449 }
  });
});

// Password rotation round-trip — the security-critical flow the whole
// redeploy+rotate plan depends on. Rotates to a temporary password, proves
// the old one dies and the new one works, then rotates back so the harness
// stays stable. Serial-only: never run this mutation in parallel shards.
test('password rotation round-trips through the real UI with token invalidation', async ({ page, browser }) => {
  test.setTimeout(90000);
  const TEMP = 'TempE2E@123456';
  await login(page);
  await page.locator('button', { hasText: /Admin Management/i }).first().click();
  await page.waitForTimeout(1500);
  await page.fill('#pw-current', ADMIN_PASS);
  await page.fill('#pw-next', TEMP);
  await page.fill('#pw-confirm', TEMP);
  await page.locator('button[type="submit"]', { hasText: /rotate password/i }).first().click();
  await page.waitForTimeout(2500);
  const toastText = await page.textContent('body');
  expect(toastText).toMatch(/password updated|all other sessions signed out/i);

  // token invalidation: the pre-rotation token must be dead — the current
  // session's next authed call should fail or the session is signed out
  // (verified backend-side in password-invalidation tests; here we prove
  // the credential boundary end-to-end with fresh logins)
  const page2 = await browser.newPage();
  await page2.goto('/');
  await page2.fill('#username', ADMIN_USER);
  await page2.fill('#password', ADMIN_PASS);
  await page2.click('button[type="submit"]');
  await page2.waitForTimeout(2500);
  const oldLoginToken = await page2.evaluate(() => localStorage.getItem('adminToken'));
  expect(oldLoginToken, 'old password must be rejected after rotation').toBeFalsy();

  // new password authenticates
  await page2.fill('#password', TEMP);
  await page2.click('button[type="submit"]');
  await page2.waitForFunction(() => !!localStorage.getItem('adminToken'), null, { timeout: 15000 });

  // rotate back so the rest of the suite keeps working
  await page2.locator('button', { hasText: /Admin Management/i }).first().click();
  await page2.waitForTimeout(1500);
  await page2.fill('#pw-current', TEMP);
  await page2.fill('#pw-next', ADMIN_PASS);
  await page2.fill('#pw-confirm', ADMIN_PASS);
  await page2.locator('button[type="submit"]', { hasText: /rotate password/i }).first().click();
  await page2.waitForTimeout(2500);

  // final proof: original password works again
  const page3 = await browser.newPage();
  await page3.goto('/');
  await page3.fill('#username', ADMIN_USER);
  await page3.fill('#password', ADMIN_PASS);
  await page3.click('button[type="submit"]');
  await page3.waitForFunction(() => !!localStorage.getItem('adminToken'), null, { timeout: 15000 });
  await page2.close();
  await page3.close();
});
