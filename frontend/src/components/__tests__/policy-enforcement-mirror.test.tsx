import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

// Cross-side honesty pin: the published refund policy promises customers a
// return window, and the backend enforces one. If either side changes alone,
// customers are promised something the system won't honor (or the system
// quietly offers more than the legal text says) — and every suite stays green.
// Same integration-wiring class as the pricing mirror.

const policySrc = readFileSync(join(__dirname, '..', '..', 'pages', 'PoliciesPage.tsx'), 'utf8');
const backendSrc = readFileSync(
  join(__dirname, '..', '..', '..', '..', 'backend', 'src', 'controllers', 'orderController.js'),
  'utf8'
);

describe('published return window matches enforced window', () => {
  it('the policy states the same window the backend enforces', () => {
    const policyMatch = policySrc.match(/within (\d+) days of delivery/);
    expect(policyMatch).not.toBeNull();
    const published = Number(policyMatch![1]);

    // every enforcement point must use the same window
    const enforcementDays = [...backendSrc.matchAll(/daysSinceDelivery > (\d+)/g)].map((m) => Number(m[1]));
    expect(enforcementDays.length).toBeGreaterThanOrEqual(2);
    for (const d of enforcementDays) {
      expect(d).toBe(published);
    }
  });

  it('the policy names the self-service path that actually exists', () => {
    expect(policySrc).toMatch(/return-request form on your order tracking page/);
  });
});
