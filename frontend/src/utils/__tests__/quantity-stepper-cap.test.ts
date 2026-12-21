// Source pin: the quantity stepper must cap at tracked available stock when
// backorders are off. Uncapped, stepping past availability dead-ends in a
// disabled buy button — the user only learns the limit after hitting it.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

describe('quantity stepper stock cap', () => {
  const src = readFileSync('src/components/ProductDetailPage.tsx', 'utf8');

  it('caps the stepper when inventory is tracked and backorder is off', () => {
    expect(src).toContain('selectedAvailableQuantity !== null');
    expect(src).toContain('allowBackorder !== true');
    expect(src).toContain('Math.min(cap, Math.max(1, quantity + change))');
  });

  it('keeps untracked and backorder-allowed products uncapped', () => {
    expect(src).toContain('Number.POSITIVE_INFINITY');
  });
});
