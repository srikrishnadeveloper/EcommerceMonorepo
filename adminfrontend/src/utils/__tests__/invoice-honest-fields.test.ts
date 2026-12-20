import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Phantom-field regression pins (2026-12-20): InvoicePrintView read
// paymentMethod / discountAmount / shippingCost — none of which exist in the
// Order schema (paymentInfo.method, discount, shipping). Every printed invoice
// showed '—' for payment and a subtotal that jumped straight to total with no
// reconciliation for the customer. The admin console's analytics recent-orders
// customer column read customerName — also never in the schema — rendering
// 'Unknown' on every row.

const invoice = readFileSync(join(__dirname, '..', '..', 'components', 'InvoicePrintView.tsx'), 'utf8');
const analytics = readFileSync(join(__dirname, '..', '..', 'pages', 'Analytics.tsx'), 'utf8');

describe('invoice and analytics read real schema fields, never phantoms', () => {
  it('invoice payment method comes from paymentInfo.method with honest rail labels', () => {
    expect(invoice).toMatch(/paymentInfo\?\.method/);
    expect(invoice).not.toMatch(/order\.paymentMethod\b/);
    expect(invoice).toContain('manual_upi');
  });

  it('invoice discount and shipping read the real schema fields', () => {
    expect(invoice).toMatch(/order\.discount\b/);
    expect(invoice).toMatch(/order\.shipping\b/);
    expect(invoice).not.toContain('discountAmount');
    expect(invoice).not.toContain('shippingCost');
  });

  it('analytics customer column derives from recipient, account, or guest email', () => {
    expect(analytics).toContain('shippingAddress?.fullName');
    expect(analytics).toContain('user?.name');
    expect(analytics).toContain('guestEmail');
    // the bare phantom read — no fallback chain — must never regress
    expect(analytics).not.toMatch(/customer:\s*order\.customerName\s*\|\|/);
  });
});
