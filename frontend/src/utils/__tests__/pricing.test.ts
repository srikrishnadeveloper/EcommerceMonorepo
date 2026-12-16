import { describe, it, expect } from 'vitest';
import { computeOrderEstimate } from '../pricing';

describe('computeOrderEstimate', () => {
  it('charges flat shipping below the free-shipping threshold', () => {
    const est = computeOrderEstimate(30);
    expect(est.discountedSubtotal).toBe(30);
    expect(est.estimatedShipping).toBe(10);
    expect(est.estimatedTotal).toBe(40);
  });

  it('ships free above the threshold', () => {
    const est = computeOrderEstimate(100);
    expect(est.estimatedShipping).toBe(0);
    expect(est.estimatedTotal).toBe(100);
  });

  it('applies coupon discount before the shipping decision', () => {
    // 60 - 20 coupon = 40, which is below 50 → shipping applies
    const est = computeOrderEstimate(60, 20);
    expect(est.discountedSubtotal).toBe(40);
    expect(est.estimatedShipping).toBe(10);
    expect(est.estimatedTotal).toBe(50);
  });

  it('never goes negative when the coupon exceeds the subtotal', () => {
    const est = computeOrderEstimate(20, 999);
    expect(est.discountedSubtotal).toBe(0);
    expect(est.estimatedTotal).toBe(10); // shipping still charged
  });

  it('rounds to two decimals', () => {
    const est = computeOrderEstimate(10.005 * 3, 0);
    expect(est.discountedSubtotal).toBe(30.02);
  });

  it('treats non-finite input as zero', () => {
    const est = computeOrderEstimate(NaN, NaN);
    expect(est.discountedSubtotal).toBe(0);
    expect(est.estimatedTotal).toBe(10);
  });

  it('exactly at threshold still charges shipping', () => {
    // strictly greater-than comparison: 50.00 → shipping, 50.01 → free
    expect(computeOrderEstimate(50).estimatedShipping).toBe(10);
    expect(computeOrderEstimate(50.01).estimatedShipping).toBe(0);
  });
});
