// @vitest-environment jsdom
//
// Money-state honesty pin: a rejected UPI payment must render "Payment
// verification failed" with the owner's reason and a working resubmission
// form — never the perpetual "verification in progress" lie the banner
// produced when it keyed off UTR presence (which rejection never clears).
import React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../../services/orderService', () => ({
  default: {
    getOrderTracking: vi.fn(),
    getGuestOrderTracking: vi.fn(),
  },
}));
vi.mock('../../utils/guestOrder', () => ({
  getGuestOrderToken: vi.fn(() => null),
  storeGuestOrderToken: vi.fn(),
}));

import orderService from '../../services/orderService';
import OrderTracking from '../OrderTracking';

const mocked = vi.mocked(orderService);

function trackingPayload(overrides: Record<string, unknown> = {}) {
  return {
    success: true,
    data: {
      order: {
        _id: 'ord-pin-1',
        status: 'pending',
        total: 414.1,
        createdAt: '2026-12-20T10:00:00Z',
        items: [{ name: 'Almonds', quantity: 1, price: 399 }],
        shippingAddress: { fullName: 'T', addressLine1: '1', city: 'X', state: 'Y', postalCode: '600001' },
        paymentStatus: 'unpaid',
        paymentMethod: 'upi',
        paymentSubmitted: true,
        paymentVerificationStatus: 'failed',
        paymentFailureReason: 'UTR does not match bank records',
        ...overrides,
      },
      tracking: [
        { status: 'pending', title: 'Order Placed', description: 'x', completed: true },
      ],
    },
  };
}

function renderTracking() {
  return render(
    <MemoryRouter initialEntries={['/track/ord-pin-1']}>
      <Routes>
        <Route path="/track/:orderId" element={<OrderTracking />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('OrderTracking money-state honesty', () => {
  afterEach(() => { cleanup(); vi.clearAllMocks(); });

  it('renders failed verification with the owner reason, never in-progress copy', async () => {
    mocked.getOrderTracking.mockResolvedValue(trackingPayload() as never);
    renderTracking();
    await waitFor(() => expect(screen.queryByText('Payment verification failed')).toBeTruthy());
    expect(screen.queryByText(/UTR does not match bank records/)).toBeTruthy();
    expect(screen.queryByText(/verification in progress/)).toBeNull();
  });

  it('offers the resubmission form in the failed state', async () => {
    mocked.getOrderTracking.mockResolvedValue(trackingPayload() as never);
    renderTracking();
    await waitFor(() => expect(screen.queryByPlaceholderText(/UPI Transaction ID/i)).toBeTruthy());
  });

  it('offers the submission form for an unpaid order that never submitted a UTR — the original revenue leak', async () => {
    // Customers who paid and closed the tab had no way to submit their
    // reference: the tracking page told them to submit while offering no
    // input. Their orders sat unverifiable until auto-cancel.
    mocked.getOrderTracking.mockResolvedValue(
      trackingPayload({ paymentSubmitted: false, paymentVerificationStatus: null, paymentFailureReason: null }) as never
    );
    renderTracking();
    await waitFor(() => expect(screen.queryByPlaceholderText(/UPI Transaction ID/i)).toBeTruthy());
    expect(screen.queryByText(/verification in progress/)).toBeNull();
  });

  it('still shows in-progress for a genuinely pending verification', async () => {
    mocked.getOrderTracking.mockResolvedValue(
      trackingPayload({ paymentVerificationStatus: 'pending_verification', paymentFailureReason: null }) as never
    );
    renderTracking();
    await waitFor(() => expect(screen.queryByText(/verification in progress/)).toBeTruthy());
    expect(screen.queryByText('Payment verification failed')).toBeNull();
  });
});
