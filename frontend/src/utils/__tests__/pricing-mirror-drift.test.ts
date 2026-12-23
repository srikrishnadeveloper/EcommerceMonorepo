import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Cross-side drift pin: the storefront estimates shipping client-side for
// display, the server charges it for real. Both hardcode the same constants
// in different files — if either side is edited alone, every suite stays
// green while customers see a different shipping estimate than what they are
// actually charged. This is the integration-wiring dead-since-launch class:
// two ends that each test green while the connecting contract is broken.

const frontendSrc = readFileSync(join(__dirname, '..', 'pricing.ts'), 'utf8');
const backendSrc = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'utils', 'orderPricing.js'),
  'utf8'
);

const consts = (src: string, name: string) => {
  const m = src.match(new RegExp(`${name}\\s*=\\s*(\\d+)`));
  return m ? Number(m[1]) : null;
};

describe('frontend/backend pricing mirror cannot drift', () => {
  it('free-shipping thresholds match exactly', () => {
    const fe = consts(frontendSrc, 'FREE_SHIPPING_THRESHOLD');
    const be = consts(backendSrc, 'FREE_SHIPPING_THRESHOLD');
    expect(fe).not.toBeNull();
    expect(be).not.toBeNull();
    expect(fe).toBe(be);
  });

  it('flat shipping fees match exactly', () => {
    const fe = consts(frontendSrc, 'FLAT_SHIPPING_FEE');
    const be = consts(backendSrc, 'FLAT_SHIPPING_FEE');
    expect(fe).not.toBeNull();
    expect(be).not.toBeNull();
    expect(fe).toBe(be);
  });

  it('the threshold comparison direction matches (> threshold ships free)', () => {
    expect(frontendSrc).toMatch(/>\s*FREE_SHIPPING_THRESHOLD\s*\?\s*0/);
    expect(backendSrc).toMatch(/>\s*FREE_SHIPPING_THRESHOLD\s*\?\s*0/);
  });
});
