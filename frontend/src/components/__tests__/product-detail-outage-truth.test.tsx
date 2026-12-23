// @vitest-environment jsdom
//
// Outage-truth UX contract — the defect found during the 2026-12-22 Render
// suspension: while the backend was down, every valid product page declared
// "Product not found", telling shoppers the item no longer existed. These
// tests prove the page distinguishes a genuine 404 (product gone) from a
// fetch failure (backend unreachable), through the real rendered component.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

vi.mock('../../services/dataService', () => ({
  getProductById: vi.fn(),
  getRelatedProducts: vi.fn().mockResolvedValue([]),
  getSiteConfig: vi.fn().mockResolvedValue({}),
  calculateDiscountPercentage: vi.fn().mockReturnValue(0),
}));
vi.mock('../../services/cartService', () => ({
  default: {
    addToCart: vi.fn(),
    getCart: vi.fn().mockReturnValue([]),
    getCartIds: vi.fn().mockResolvedValue(new Set()),
    hasCartLine: vi.fn().mockResolvedValue(false),
  },
}));
vi.mock('../../services/wishlistService', () => ({
  default: {
    isInWishlist: vi.fn().mockReturnValue(false),
    toggleWishlist: vi.fn(),
    addToWishlist: vi.fn(),
    getWishlistIds: vi.fn().mockResolvedValue(new Set()),
  },
}));
vi.mock('../ProductReviews', () => ({ default: () => null }));

import { getProductById } from '../../services/dataService';
import ProductDetailPage from '../ProductDetailPage';

const mockedGet = vi.mocked(getProductById);

function renderAtProduct(id: string) {
  return render(
    <MemoryRouter initialEntries={[`/product/${id}`]}>
      <Routes>
        <Route path="/product/:id" element={<ProductDetailPage />} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ProductDetailPage outage truth', () => {
  beforeEach(() => {
    mockedGet.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('a backend failure shows the honest outage state, never "not found"', async () => {
    const err = new Error('API error: 503') as Error & { status: number };
    err.status = 503;
    mockedGet.mockRejectedValue(err);
    renderAtProduct('some-real-product-id');
    await waitFor(() => {
      expect(screen.getByText(/couldn't reach the store/i)).toBeTruthy();
    });
    expect(screen.queryByText(/product not found/i)).toBeNull();
    expect(screen.getByText(/retry/i)).toBeTruthy();
  });

  it('a genuine 404 (null product) shows "Product not found"', async () => {
    mockedGet.mockResolvedValue(null);
    renderAtProduct('definitely-deleted-product');
    await waitFor(() => {
      expect(screen.getByText(/product not found/i)).toBeTruthy();
    });
    expect(screen.queryByText(/couldn't reach the store/i)).toBeNull();
  });

  it('a successful load renders the product and never either error state', async () => {
    mockedGet.mockResolvedValue({
      _id: 'abc',
      id: 'abc',
      name: 'Truth Test Almonds',
      description: 'desc',
      price: 499,
      rating: 4.5,
      reviews: 10,
      images: [],
      inStock: true,
      slug: 'truth-test-almonds',
    } as never);
    renderAtProduct('abc');
    await waitFor(() => {
      expect(screen.getByText('Truth Test Almonds')).toBeTruthy();
    });
    expect(screen.queryByText(/product not found/i)).toBeNull();
    expect(screen.queryByText(/couldn't reach the store/i)).toBeNull();
  });

  it('a product missing the rating field renders instead of crashing', async () => {
    // Legacy documents predate the rating default — the ledger must degrade
    // to zero values, not take the whole page down with a TypeError.
    mockedGet.mockResolvedValue({
      _id: 'legacy',
      id: 'legacy',
      name: 'Legacy Ratingless Figs',
      description: 'desc',
      price: 299,
      images: [],
      inStock: true,
      slug: 'legacy-ratingless-figs',
    } as never);
    renderAtProduct('legacy');
    await waitFor(() => {
      expect(screen.getByText('Legacy Ratingless Figs')).toBeTruthy();
    });
    expect(screen.getByText(/0\.0 \/ 5/)).toBeTruthy();
  });
});
