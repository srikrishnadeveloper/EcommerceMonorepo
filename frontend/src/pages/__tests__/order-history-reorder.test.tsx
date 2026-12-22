// @vitest-environment jsdom
import React from 'react';
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import OrderHistoryPage from '../OrderHistoryPage';
import orderService from '../../services/orderService';

const navigateMock = vi.fn();

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual<typeof import('react-router-dom')>('react-router-dom');
  return { ...actual, useNavigate: () => navigateMock };
});

vi.mock('../../services/orderService', () => ({
  default: {
    getMyOrders: vi.fn(),
    reorderFromOrder: vi.fn(),
  },
}));

// Regression pin: the order confirmation page is navigation-state driven — it
// bounces to /products unless `order` rides in router state. Reorder must
// therefore navigate with the new order in state, not a bare query param.
describe('OrderHistoryPage reorder navigation contract', () => {
  afterEach(cleanup);

  it('navigates to order confirmation with the new order in location state', async () => {
    localStorage.setItem('token', 't');
    localStorage.setItem('user', JSON.stringify({ email: 'buyer@test.local' }));
    const delivered = {
      _id: 'orig1', status: 'delivered', total: 100, createdAt: new Date().toISOString(),
      items: [{ name: 'Almonds', quantity: 1, price: 100 }],
    };
    vi.mocked(orderService.getMyOrders).mockResolvedValue({ data: [delivered] } as any);
    const newOrder = { _id: 'new9', status: 'pending', total: 100, items: delivered.items };
    vi.mocked(orderService.reorderFromOrder).mockResolvedValue({ data: newOrder } as any);

    render(
      <MemoryRouter>
        <OrderHistoryPage />
      </MemoryRouter>
    );

    const button = await screen.findByRole('button', { name: /reorder/i });
    fireEvent.click(button);

    await waitFor(() => expect(navigateMock).toHaveBeenCalled());
    const [path, options] = navigateMock.mock.calls[0] as any;
    expect(path).toBe('/order-confirmation?orderId=new9');
    expect(options?.state?.order?._id).toBe('new9');
    expect(options?.state?.email).toBe('buyer@test.local');
    localStorage.clear();
  });
});
