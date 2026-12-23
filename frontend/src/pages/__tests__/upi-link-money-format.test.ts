/**
 * Money-critical regression pins (2026-12-24): the UPI deep link amount must be
 * exactly 2 decimal places — NPCI caps precision and payment apps misparse or
 * reject raw float artifacts (404.10000000000002) which percentage-coupon
 * totals routinely produce. The link construction was triplicated verbatim
 * before centralization.
 */
import { describe, it, expect } from 'vitest';
import { buildUpiLink } from '../UPIPaymentPage';

describe('buildUpiLink money formatting', () => {
  it('formats float-artifact totals at exactly 2 decimals', () => {
    const link = buildUpiLink('merchant@upi', 'Store', 404.10000000000002, 'abcdef1234567890');
    expect(link).toContain('am=404.10');
    expect(link).not.toContain('404.10000000000002');
  });

  it('integer totals render with trailing zeros — spec-exact', () => {
    expect(buildUpiLink('merchant@upi', 'Store', 598, 'abcdef1234567890')).toContain('am=598.00');
  });

  it('rounds half-up at the paise boundary', () => {
    expect(buildUpiLink('merchant@upi', 'Store', 100.005, 'abcdef1234567890')).toContain('am=100.01');
  });

  it('transaction note carries the order suffix uppercase', () => {
    expect(buildUpiLink('merchant@upi', 'Store', 100, 'abcdef1234567890')).toContain('Order%20');
  });

  it('merchant names are encoded but the vpa is verbatim', () => {
    const link = buildUpiLink('merchant@upi', 'A & B Store', 100, 'abcdef1234567890');
    expect(link).toContain('pa=merchant@upi');
    expect(link).toContain('pn=A%20%26%20B%20Store');
  });
});
