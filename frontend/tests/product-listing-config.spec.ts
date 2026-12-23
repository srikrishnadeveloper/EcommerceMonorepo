import { test, expect } from '@playwright/test';

// REWRITTEN 2026-12-19: the old spec hardcoded localhost:5001 (connection
// refused in any harness on another port), pinned exact database content
// that was never seeded, and PUT /api/siteconfig/all with no admin token —
// the endpoint requires protectAdmin, so the mutation test could never pass.
//
// This version is self-contained: it seeds a known productPages config via
// the real admin API in beforeAll, then pins the full chain — API serves it,
// the shop page renders it, and an admin update propagates to the frontend.

const API_ORIGIN = (process.env.E2E_API_ORIGIN || 'http://localhost:5099').replace(/\/$/, '');
const ADMIN_USERNAME = process.env.E2E_ADMIN_USERNAME || 'uitest-admin';
const ADMIN_PASSWORD = process.env.E2E_ADMIN_PASSWORD || 'UiTest@12345';

const SEED_TITLE = 'Premium Dry Fruits & Nuts';
const SEED_DESCRIPTION = 'Discover our handpicked selection of the finest almonds, cashews, walnuts, pistachios, and exotic dried fruits - sourced directly from trusted farmers worldwide';

async function adminToken(request: any): Promise<string> {
  const res = await request.post(`${API_ORIGIN}/api/admin-auth/login`, {
    data: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD },
  });
  expect(res.ok(), 'admin login must succeed for config seeding').toBeTruthy();
  const body = await res.json();
  return body.token;
}

async function seedConfig(request: any, token: string, title: string, description: string) {
  const getRes = await request.get(`${API_ORIGIN}/api/siteconfig/all`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  expect(getRes.ok()).toBeTruthy();
  const current = await getRes.json();
  const updated = {
    ...current.data,
    productPages: { listing: { title, description } },
  };
  const putRes = await request.put(`${API_ORIGIN}/api/siteconfig/all`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { config: updated },
  });
  expect(putRes.ok(), 'config PUT must succeed with admin token').toBeTruthy();
}

test.describe('Product Listing Page - Dynamic Content', () => {
  test.beforeAll(async ({ request }) => {
    const token = await adminToken(request);
    await seedConfig(request, token, SEED_TITLE, SEED_DESCRIPTION);
  });

  test.afterAll(async ({ request }) => {
    // restore canonical content so other suites and manual checks see the real titles
    try {
      const token = await adminToken(request);
      await seedConfig(request, token, SEED_TITLE, SEED_DESCRIPTION);
    } catch { /* best-effort restore */ }
  });

  test('siteconfig API serves the seeded productPages config', async ({ request }) => {
    const response = await request.get(`${API_ORIGIN}/api/siteconfig`);
    expect(response.ok()).toBeTruthy();
    const data = await response.json();
    expect(data.data).toHaveProperty('productPages');
    expect(data.data.productPages.listing.title).toBe(SEED_TITLE);
  });

  test('shop page renders title and description from siteconfig', async ({ page }) => {
    await page.goto('/shop');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    const titleText = await page.locator('h1').first().textContent();
    console.log('Page Title:', titleText);
    expect(titleText).not.toBe('Latest Electronics');
    expect(titleText).toContain('Premium');

    const descriptionLocator = page.locator('p.text-gray-600');
    await expect(descriptionLocator.first()).toBeVisible();
    const descriptionText = await descriptionLocator.first().textContent();
    expect(descriptionText).not.toContain('cutting-edge technology');
    expect(descriptionText?.toLowerCase()).toContain('handpicked');
  });

  test('admin config update propagates to the frontend', async ({ page, request }) => {
    const token = await adminToken(request);
    const newTitle = 'Test Title ' + Date.now();
    await seedConfig(request, token, newTitle, 'Test Description for automated testing');

    await page.goto('/shop');
    await page.waitForLoadState('networkidle');
    await page.reload();
    await page.waitForLoadState('networkidle');

    await expect(page.locator('h1').first()).toContainText(newTitle, { timeout: 10000 });

    // restore for the next test/suite
    await seedConfig(request, token, SEED_TITLE, SEED_DESCRIPTION);
  });
});
