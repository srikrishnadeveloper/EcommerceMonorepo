// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

vi.mock('../../hooks/useSiteConfig', () => ({
  useAnnouncementBar: vi.fn(),
}));
import { useAnnouncementBar } from '../../hooks/useSiteConfig';
import AnnouncementBar from '../AnnouncementBar';

const mockHook = useAnnouncementBar as any;

// jsdom has no matchMedia; browsers always do.
if (!window.matchMedia) {
  (window as any).matchMedia = (q: string) => ({
    matches: false, media: q, addEventListener: () => {}, removeEventListener: () => {},
    addListener: () => {}, removeListener: () => {}, onchange: null, dispatchEvent: () => false,
  });
}

describe('AnnouncementBar owner-intent semantics', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => cleanup());

  it('owner-cleared EMPTY array hides the bar — defaults must not resurrect', async () => {
    mockHook.mockReturnValue({
      data: { enabled: true, announcements: [], backgroundColor: '#000', textColor: '#fff' },
      loading: false, error: null,
    });
    const { container } = render(<AnnouncementBar />);
    await waitFor(() => {
      expect(screen.queryByText(/Free shipping on orders over/i)).toBeNull();
    });
    expect(container.querySelector('[class*="bg-"]')?.textContent || '').not.toMatch(/Freshly packed/);
  });

  it('missing announcements key falls back to defaults', async () => {
    mockHook.mockReturnValue({
      data: { enabled: true, backgroundColor: '#000', textColor: '#fff' },
      loading: false, error: null,
    });
    render(<AnnouncementBar />);
    await waitFor(() => {
      expect(screen.queryAllByText(/Free shipping on orders over ₹500/i).length).toBeGreaterThan(0);
    });
  });

  it('owner-provided announcements render owner content only', async () => {
    mockHook.mockReturnValue({
      data: { enabled: true, announcements: ['Owner custom message'], backgroundColor: '#000', textColor: '#fff' },
      loading: false, error: null,
    });
    render(<AnnouncementBar />);
    await waitFor(() => {
      expect(screen.queryAllByText(/Owner custom message/).length).toBeGreaterThan(0);
    });
    expect(screen.queryByText(/Freshly packed almonds/i)).toBeNull();
  });
});
