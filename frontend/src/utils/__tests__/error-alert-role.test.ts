// Regression pin: money-path error boxes must use role="alert", not
// aria-live="polite". A live region that is conditionally INSERTED with
// content ({error && ...}) is not reliably announced by screen readers;
// role="alert" exists precisely to announce on insertion, and blocking
// form-validation errors are its canonical use case (WAI-ARIA APG).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const readSrc = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('money-path error announcements', () => {
  // The wider silent-error disease: error renders with NO announcement
  // semantics at all are invisible to screen readers. Every conditional
  // error box on auth/payment/order surfaces must carry role="alert"
  // (or role="status" for outcome panels).
  it('payment/auth/order error boxes all carry alert or status roles', () => {
    const pages = [
      '../../pages/UPIPaymentPage.tsx',
      '../../pages/LoginPage.jsx',
      '../../pages/SignupPage.jsx',
      '../../pages/ResetPasswordPage.tsx',
      '../../pages/OrderHistoryPage.tsx',
      '../../pages/WishlistPage.tsx',
    ];
    for (const page of pages) {
      const srcPage = readSrc(page);
      const errorDivs = srcPage.match(/<div[^>]*className="[^"]*red[^"]*"[^>]*>/g) || [];
      for (const tag of errorDivs) {
        if (!tag.includes('role=')) {
          throw new Error(`${page} has an unannounced red error box: ${tag.slice(0, 80)}`);
        }
      }
    }
  });

  it('checkout validation errors use role="alert"', () => {
    const src = readSrc('../../pages/CheckoutPage.tsx');
    expect(src).toContain('border-red-200 text-red-700 px-4 py-3 rounded" role="alert"');
    expect(src).not.toContain('border-red-200 text-red-700 px-4 py-3 rounded" aria-live');
  });

  it('cart errors use role="alert"', () => {
    const src = readSrc('../../pages/CartPage.jsx');
    expect(src).toContain('border-red-200 text-red-700 px-4 py-3 rounded" role="alert"');
    expect(src).not.toContain('border-red-200 text-red-700 px-4 py-3 rounded" aria-live');
  });
});
