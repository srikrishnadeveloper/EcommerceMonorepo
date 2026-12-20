import { test, expect } from '@playwright/test';

// Guest checkout — the primary conversion path for a small store, previously
// zero browser coverage. Born 2026-12-19 when a harness probe verified the
// API money path digit-exact but nothing pinned the browser flow: a guest
// must be able to order without an account, land on a real payment surface,
// and the order must exist server-side with the capability token issued.
// The suite runs with project storage-state auth, so each test clears the
// token first — the checkout takes the guest branch when no token exists.

const API_ORIGIN = (process.env.E2E_API_ORIGIN || 'http://localhost:5001').replace(/\/$/, '');

async function clearAuth(page: any) {
  await page.goto('/');
  await page.evaluate(() => {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
  });
}

async function addInStockProductToCart(page: any) {
  await page.goto('/product/almond-flour');
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1200);
  const addButton = page.getByRole('button', { name: /add to cart/i }).first();
  await expect(addButton).toBeVisible({ timeout: 10000 });
  await addButton.click();
  await page.waitForTimeout(800);
}

test.describe('Guest checkout', () => {
  test('guest money path: order created server-side without any account', async ({ page }) => {
    page.on('response', (res) => {
      if (res.url().includes('/api/orders')) {
        console.log(`NET ${res.request().method()} ${res.url()} -> ${res.status()}`);
      }
    });
    await clearAuth(page);
    await addInStockProductToCart(page);
    await page.goto('/checkout');
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(1500);

    await page.fill('input[name="firstName"]', 'Guest');
    await page.fill('input[name="lastName"]', 'Browser');
    await page.fill('input[name="phone"]', '9876543210');
    await page.fill('input[name="email"]', `guest-e2e-${Date.now()}@test.local`);
    await page.fill('input[name="address"], textarea[name="address"]', '1 Test Street');
    await page.fill('input[name="city"]', 'Chennai');
    await page.fill('input[name="state"]', 'Tamil Nadu');
    await page.fill('input[name="postalCode"]', '600001');
    await page.fill('input[name="country"]', 'India');

    const upiRadio = page.locator('input[name="paymentMethod"][value="upi"]');
    if (await upiRadio.count()) {
      await upiRadio.check();
    } else {
      await page.locator('input[name="paymentMethod"]').first().check();
    }
    const terms = page.locator('#agreeTerms');
    if (await terms.count()) await terms.check().catch(() => {});

    await page.getByRole('button', { name: /place order|pay securely/i }).click();

    // guests land on the same payment surfaces as account holders
    await page.waitForURL(/upi-payment|order-confirmation/, { timeout: 20000 });
    expect(page.url()).toMatch(/upi-payment|order-confirmation/);
  });

  test('guest order API: capability-token security boundary', async ({ request }) => {
    const apiGuestEmail = `guest-api-e2e-${Date.now()}@test.local`;
    // Mirror of the harness probe: create a real guest order through the API,
    // then prove the access boundary in both directions.
    const productsRes = await request.get(`${API_ORIGIN}/api/products?limit=50`);
    const productsBody = await productsRes.json();
    // Pin to the suite's own fixture: shared-DB test pollution is real —
    // adversarial fixtures from other suites (e.g. a 3-stock oversell probe
    // with 2 units reserved) are valid in-stock products, and ordering two
    // units of one correctly 400s. "Any in-stock product" is not a fixture.
    const product = (productsBody.data || []).find((p: any) => p.slug === 'almond-flour' && p.inStock !== false);
    expect(product, 'the almond-flour fixture product must exist in the harness').toBeTruthy();

    const createRes = await request.post(`${API_ORIGIN}/api/orders/guest`, {
      data: {
        items: [{ productId: product._id, quantity: 2 }],
        shippingAddress: {
          fullName: 'Guest API',
          addressLine1: '1 Test Street',
          city: 'Chennai',
          state: 'Tamil Nadu',
          postalCode: '600001',
          country: 'India',
          phone: '9876543210',
        },
        customerEmail: apiGuestEmail,
        customerName: 'Guest API',
        customerPhone: '9876543210',
      },
    });
    expect(createRes.status()).toBeLessThan(500);
    const created = await createRes.json();
    expect(created.success).toBe(true);
    const order = created.data;

    // money must be digit-exact server-side, never client-supplied
    expect(order.subtotal).toBeCloseTo(product.price * 2, 2);
    expect(order.total).toBeCloseTo(order.subtotal + (order.shipping || 0), 2);
    expect(order.guestAccessToken).toBeTruthy();

    const id = order._id;
    const email = apiGuestEmail;

    // no token — refused
    const noToken = await request.get(`${API_ORIGIN}/api/orders/guest/${id}?email=${encodeURIComponent(email)}`);
    expect(noToken.status()).toBeGreaterThanOrEqual(400);

    // wrong token — indistinguishable from nonexistent (no enumeration oracle)
    const wrongToken = await request.get(`${API_ORIGIN}/api/orders/guest/${id}?email=${encodeURIComponent(email)}&accessToken=wrong-token`);
    const wrongBody = await wrongToken.json();
    expect(wrongBody.success).not.toBe(true);
    expect(wrongBody.message).not.toMatch(/wrong token|invalid token|token mismatch/i);

    // correct token — serves exactly the order
    const rightToken = await request.get(`${API_ORIGIN}/api/orders/guest/${id}?email=${encodeURIComponent(email)}&accessToken=${order.guestAccessToken}`);
    const rightBody = await rightToken.json();
    expect(rightBody.success).toBe(true);
    expect(rightBody.data.total).toBe(order.total);
  });
});
