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
});
