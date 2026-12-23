// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import React from 'react';
import ApiDegradationBanner from '../ApiDegradationBanner';
import { reportInfrastructureFailure, isApiDegraded } from '../../services/apiHealth';

// The honest-degradation banner is the most production-relevant surface in the
// storefront: while the backend is unreachable it is the ONLY thing telling
// real visitors the truth. Verified live in production 2026-12-23; this pin
// keeps the copy exact and the healthy state silent.
describe('ApiDegradationBanner honesty contract', () => {
  afterEach(() => cleanup());

  it('renders nothing while the API is healthy', () => {
    if (isApiDegraded()) return; // suite-order guard: a prior test may have degraded the shared service
    const { container } = render(<ApiDegradationBanner />);
    expect(container.firstChild).toBeNull();
  });

  it('an infrastructure failure surfaces the exact truth-telling copy with role=alert', async () => {
    render(<ApiDegradationBanner />);
    act(() => {
      // 503 shape — exactly what a suspended Render backend produces.
      reportInfrastructureFailure({ response: { status: 503 } });
    });
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain("We're having trouble reaching our store right now");
    expect(alert.textContent).toContain('ordering and sign-in may not work');
    expect(alert.textContent).toContain('back shortly');
  });

  it('non-infrastructure errors must never flip the banner (a wrong password is not an outage)', () => {
    const before = isApiDegraded();
    reportInfrastructureFailure({ response: { status: 401 } });
    reportInfrastructureFailure(new Error('Invalid credentials'));
    expect(isApiDegraded()).toBe(before);
  });
});
