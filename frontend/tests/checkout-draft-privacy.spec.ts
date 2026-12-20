import { test, expect } from '@playwright/test';

// Browser privacy pin for the money path: session continuity is not user
// continuity. The cart is deliberately browser-local in this product, so a
// synthetic cart is enough to exercise the real checkout component; no order
// or payment mutation happens here.
const syntheticCart = [{
  productId: 'draft-privacy-product',
  name: 'Draft privacy almonds',
  price: 100,
  quantity: 1,
  images: [],
  selectedColor: '',
  selectedSize: '',
}];

function unsignedFutureToken() {
  const b64 = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');
  return `${b64({ alg: 'none' })}.${b64({ exp: 4102444800, id: 'user-a' })}.sig`;
}

test('checkout draft is owner-scoped, schema-validated and erased on sign-out', async ({ page }) => {
  const sensitiveAddress = '17 Sensitive Shared Device Lane';
  await page.addInitScript(({ cart }) => {
    window.localStorage.setItem('guestCart', JSON.stringify(cart));
    // Keep protected address fetches inactive while the draft logic is exercised;
    // a fake token is installed only for the explicit logout path below.
    if (!window.localStorage.getItem('draft-privacy-token-for-logout')) window.localStorage.removeItem('token');
    if (!window.localStorage.getItem('draft-privacy-user-overridden')) {
      window.localStorage.setItem('user', JSON.stringify({ _id: 'user-a', name: 'Asha A', email: 'a@example.test' }));
    }
  }, { cart: syntheticCart });

  await page.goto('/checkout');
  const address = page.locator('input[name="address"], textarea[name="address"]');
  await expect(address).toBeVisible({ timeout: 10000 });
  await address.fill(sensitiveAddress);
  await page.locator('input[name="city"]').fill('Chennai');
  await page.locator('input[name="phone"]').fill('9999999999');
  await page.locator('input[name="postalCode"]').fill('600001');
  await expect.poll(async () => page.evaluate(() => window.sessionStorage.getItem('checkout-draft:user:user-a'))).toBeTruthy();
  expect(await page.evaluate(() => window.sessionStorage.getItem('checkout-draft'))).toBeNull();

  await page.reload();
  await expect(address).toHaveValue(sensitiveAddress);
  await page.reload();
  await expect(address).toHaveValue(sensitiveAddress);

  await page.evaluate(() => {
    window.sessionStorage.clear();
    window.sessionStorage.setItem('checkout-draft:user:user-a', JSON.stringify({
      version: 1,
      billingDetails: {
        firstName: 'Asha', lastName: 'A', country: 'India', city: 'Chennai', state: 'TN',
        postalCode: '600001', address: '17 Sensitive Shared Device Lane', phone: '9999999999',
        email: 'a@example.test', orderNotes: ''
      }
    }));
    window.sessionStorage.setItem('checkout-draft', JSON.stringify({ billingDetails: { address: 'legacy sensitive address' } }));
    window.localStorage.setItem('draft-privacy-user-overridden', '1');
    window.localStorage.setItem('user', JSON.stringify({ _id: 'user-b', name: 'Bala B', email: 'b@example.test' }));
  });
  await page.reload();
  await expect(address).not.toHaveValue(sensitiveAddress);
  await expect(address).not.toHaveValue('legacy sensitive address');
  await expect(page.locator('input[name="email"]')).toHaveValue('b@example.test');
  expect(await page.evaluate(() => window.sessionStorage.getItem('checkout-draft'))).toBeNull();

  await page.evaluate(() => {
    window.sessionStorage.setItem('checkout-draft:user:user-b', JSON.stringify({
      version: 1,
      billingDetails: { address: { nested: true }, phone: 123, city: 'Chennai' }
    }));
  });
  await page.reload();
  await expect(address).not.toHaveValue('[object Object]');
  await expect(page.locator('input[name="phone"]')).not.toHaveValue('123');

  await page.evaluate(() => {
    window.sessionStorage.setItem('checkout-draft:user:user-a', JSON.stringify({ version: 1, billingDetails: { address: 'A draft' } }));
    window.sessionStorage.setItem('checkout-draft:user:user-b', JSON.stringify({ version: 1, billingDetails: { address: 'B draft' } }));
    window.sessionStorage.setItem('checkout-draft:guest', JSON.stringify({ version: 1, billingDetails: { address: 'guest draft' } }));
  });
  await page.evaluate((token) => {
    window.localStorage.setItem('draft-privacy-token-for-logout', '1');
    window.localStorage.setItem('token', token);
  }, unsignedFutureToken());
  await page.goto('/logout');
  await page.getByRole('button', { name: /^log out$/i }).first().click();
  await page.getByRole('button', { name: /^logout$/i }).last().click();
  await expect.poll(async () => page.evaluate(() => Object.keys(window.sessionStorage)
    .filter((key) => key === 'checkout-draft' || key.startsWith('checkout-draft:')).length)).toBe(0);
});
