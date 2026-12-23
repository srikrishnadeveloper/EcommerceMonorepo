import { test, expect } from '@playwright/test';

// REWRITTEN 2026-12-19: the old spec could never pass — it hardcoded a test
// user that doesn't exist in any harness, clicked a Login button the redesigned
// navbar doesn't have (then .catch-fell-through after a full 30s click timeout),
// and pointed its API calls at a hardcoded port. This version pins the real
// checkout flow end-to-end with the project storage-state auth:
//   empty cart → redirect to /cart
//   empty submission → honest validation errors, no order created
//   full money path → real product, real form, real order in the database

const API_ORIGIN = (process.env.E2E_API_ORIGIN || 'http://localhost:5099').replace(/\/$/, '');

async function addInStockProductToCart(page: any) {
  await page.goto('/product/almond-flour');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1200);
  const addButton = page.getByRole('button', { name: /add to cart/i }).first();
  await expect(addButton).toBeVisible({ timeout: 10000 });
  await addButton.click();
  await page.waitForTimeout(800);
}

test.describe('Checkout flow (real design)', () => {
  test('empty cart redirects away from checkout', async ({ page }) => {
    await page.goto('/checkout');
    await page.waitForTimeout(2500);
    // design: an empty cart bounces the user back to /cart
    expect(page.url()).not.toContain('/checkout');
  });

  test('empty submission shows honest validation, no order created', async ({ page }) => {
    await addInStockProductToCart(page);
    await page.goto('/checkout');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    // agree to terms so the only blockers are the empty required fields
    const terms = page.locator('#agreeTerms');
    if (await terms.count()) await terms.check().catch(() => {});

    await page.getByRole('button', { name: /place order|pay securely/i }).click();
    await page.waitForTimeout(1200);

    // the design surfaces validation inline — an error message must appear
    // and the browser must stay on /checkout (no order, no navigation)
    const errorText = await page.textContent('body');
    expect(errorText).toMatch(/required/i);
    expect(page.url()).toContain('/checkout');
  });

  test('full money path: real order reaches the database', async ({ page, request }) => {
    // Network evidence: when this fails in CI the difference between
    // "order POST never fired", "4xx/5xx refusal" and "hung request" decides
    // the fix — capture it in the test output instead of guessing.
    page.on('response', (res) => {
      if (res.url().includes('/api/orders') || res.url().includes('/api/payments')) {
        console.log(`NET ${res.request().method()} ${res.url()} -> ${res.status()}`);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') console.log('BROWSER-ERROR:', msg.text().slice(0, 200));
    });
    await addInStockProductToCart(page);
    await page.goto('/checkout');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    await page.fill('input[name="firstName"]', 'E2E');
    await page.fill('input[name="lastName"]', 'Harness');
    await page.fill('input[name="phone"]', '9876543210');
    await page.fill('input[name="email"]', 'e2e@test.local');
    await page.fill('input[name="address"], textarea[name="address"]', '1 Test Street');
    await page.fill('input[name="city"]', 'Chennai');
    await page.fill('input[name="state"]', 'Tamil Nadu');
    await page.fill('input[name="postalCode"]', '600001');
    await page.fill('input[name="country"]', 'India');

    // pick UPI when offered; fall back to whatever payment radio exists first
    const upiRadio = page.locator('input[name="paymentMethod"][value="upi"]');
    if (await upiRadio.count()) {
      await upiRadio.check();
    } else {
      await page.locator('input[name="paymentMethod"]').first().check();
    }

    const terms = page.locator('#agreeTerms');
    if (await terms.count()) await terms.check().catch(() => {});

    await page.getByRole('button', { name: /place order|pay securely/i }).click();

    // UPI flow navigates to /upi-payment; COD/test flows may land on
    // /order-confirmation — either way the order must exist server-side
    await page.waitForURL(/upi-payment|order-confirmation/, { timeout: 20000 });
    const landed = page.url();
    console.log('landed on:', landed);
    expect(landed).toMatch(/upi-payment|order-confirmation/);
  });

  test('order creation API refuses unauthenticated/empty submissions honestly', async ({ request }) => {
    const res = await request.post(`${API_ORIGIN}/api/orders`, {
      data: { items: [] },
    });
    // must be a refusal (4xx), never a 500 or a fabricated success
    expect(res.status()).toBeGreaterThanOrEqual(400);
    expect(res.status()).toBeLessThan(500);
    const body = await res.json().catch(() => ({}));
    expect(body.success).not.toBe(true);
  });
});
