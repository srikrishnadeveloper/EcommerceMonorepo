import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Pin for the COD decoupling fix (2026-12-22): cash-on-delivery was rendered
// inside the manual-UPI branch, so activating Razorpay would have silently
// removed COD — and with misconfigured keys customers would have had zero
// ways to pay. COD must render outside the payment-mode conditional.

const src = readFileSync(join(__dirname, '..', '..', 'pages', 'CheckoutPage.tsx'), 'utf8');

describe('COD is independent of the online payment rail', () => {
  it('the COD radio is not inside the razorpay-only branch', () => {
    // Structural proof: the COD label must appear AFTER the closing of the
    // mode ternary — i.e. the ternary covers only the online rail options.
    const ternaryStart = src.indexOf("paymentMode === 'razorpay' ? (");
    expect(ternaryStart).toBeGreaterThan(-1);
    const codValue = src.indexOf('value="cod"', ternaryStart);
    expect(codValue).toBeGreaterThan(-1);
    // find where the ternary closes before the cod label: the manual-UPI
    // else-branch closes with `)}` followed by the cod label at a shallower
    // nesting. Cheap lexical proof: between the upi radio and the cod radio
    // there must be a ternary-close `)}`.
    const upiRadio = src.indexOf('value="upi"', ternaryStart);
    const between = src.slice(upiRadio, codValue);
    expect(between).toContain(')}');
  });

  it('no paymentMode gate can wrap the COD radio', () => {
    // the regression shape: COD inside either mode branch. Assert no
    // conditional on paymentMode encloses the cod value directly.
    const codIdx = src.indexOf('value="cod"');
    const preceding = src.slice(Math.max(0, codIdx - 400), codIdx);
    expect(preceding).not.toMatch(/paymentMode === 'manual-upi'\s*\?/);
    expect(preceding).not.toMatch(/paymentMode !== 'razorpay'\s*\?/);
  });
});
