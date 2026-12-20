import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Static guards for programmatic form labeling — a <label> without htmlFor
// (or an input without id/aria-label) is decorative: screen readers announce
// nothing and clicking the label does not focus the field. The checkout and
// account money-path forms carried exactly this defect.
const read = (rel: string) => readFileSync(join(__dirname, '..', '..', rel), 'utf8');

describe('form labeling invariants', () => {
  it('checkout inputs carry ids their labels reference via htmlFor', () => {
    const src = read('pages/CheckoutPage.tsx');
    for (const field of ['firstName', 'lastName', 'phone', 'email', 'address', 'city', 'state', 'postalCode', 'country', 'orderNotes']) {
      expect(src).toContain(`id="checkout-${field}"`);
      expect(src).toContain(`htmlFor="checkout-${field}"`);
    }
  });

  it('placeholder-only inputs carry aria-labels — placeholders are not accessible names', () => {
    const contact = read('components/ContactUs.tsx');
    expect(contact).toMatch(/<input[^>]*aria-label="Name"/);
    expect(contact).toMatch(/<input[^>]*aria-label="Email"/);
    const listing = read('components/ProductListingPage.tsx');
    expect(listing).toContain('aria-label="Minimum price"');
    expect(listing).toContain('aria-label="Maximum price"');
  });

  it('account forms pair labels and inputs', () => {
    const src = read('components/AccountPage.tsx');
    expect(src).toContain('id="addr-fullName"');
    expect(src).toContain('htmlFor="addr-fullName"');
    expect(src).toContain('id="acct-firstName"');
    expect(src).toContain('htmlFor="acct-firstName"');
  });

  it('selects pair labels too — the saved-address picker was decorative-labeled', () => {
    const src = read('pages/CheckoutPage.tsx');
    const ids = [...src.matchAll(/<select id="(f-[^"]+)"/g)].map((m) => m[1]);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) {
      expect(src).toContain(`htmlFor="${id}"`);
    }
  });

  it('validation errors announce — silent red text leaves screen-reader users unaware of failure', () => {
    const src = read('components/AccountPage.tsx');
    const errorRenders = [...src.matchAll(/\{addressErrors\.[a-zA-Z]+ && <p /g)];
    expect(errorRenders.length).toBeGreaterThan(0);
    const alerts = [...src.matchAll(/\{addressErrors\.[a-zA-Z]+ && <p role="alert"/g)];
    expect(alerts.length).toBe(errorRenders.length);
  });
});

describe('auto-updating content must be stoppable (WCAG 2.2.2)', () => {
  it('auto-scrolling carousels pause on hover/focus and honor reduced motion', () => {
    const hotDeals = read('components/HotDealsSection.tsx');
    const bar = read('components/AnnouncementBar.tsx');
    for (const s of [hotDeals, bar]) {
      expect(s).toContain('prefers-reduced-motion');
    }
    expect(hotDeals).toContain('onMouseEnter={() => setIsPaused(true)}');
    expect(hotDeals).toContain('onFocusCapture');
  });
});

describe('icon-only controls must be programmatically named — title is not an accessible name', () => {
  it('color swatch buttons carry aria-labels and pressed state', () => {
    const src = read('components/ProductDetailPage.tsx');
    expect(src).toContain('aria-label={`Select color ${color.name}`}');
    expect(src).toContain('aria-pressed={selectedColor === color.name}');
  });

  it('icon-only social links carry aria-labels', () => {
    const src = read('components/ContactUs.tsx');
    expect(src).toContain('aria-label={`NutriNuts on ${platform.charAt(0).toUpperCase() + platform.slice(1)}`}');
  });
});

