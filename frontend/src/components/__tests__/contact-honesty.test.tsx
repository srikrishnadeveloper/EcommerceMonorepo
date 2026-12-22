// @vitest-environment jsdom
//
// Contact-page honesty contract: unconfigured contact details must render
// NOTHING, never fabricated template defaults. The previous fallbacks were
// untouched EComposer placeholders — a New York address and an EComposer
// mailbox on an Indian dry-fruits store — and a customer writing to them
// would reach nothing.
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/dataService', () => ({
  getSiteConfig: vi.fn(),
}));

import { getSiteConfig } from '../../services/dataService';
import ContactUs from '../ContactUs';

const mockedConfig = vi.mocked(getSiteConfig);

function renderContact() {
  return render(
    <MemoryRouter>
      <ContactUs />
    </MemoryRouter>
  );
}

describe('ContactUs honesty', () => {
  beforeEach(() => {
    mockedConfig.mockReset();
  });

  afterEach(() => {
    cleanup();
  });

  it('no configured details renders no fabricated address, phone, email or hours', async () => {
    mockedConfig.mockResolvedValue({});
    renderContact();
    await waitFor(() => {
      expect(screen.queryByText(/get in touch/i)).toBeTruthy();
    });
    // The template defaults must never appear…
    expect(screen.queryByText(/mott st/i)).toBeNull();
    expect(screen.queryByText(/ecomposer/i)).toBeNull();
    expect(screen.queryByText(/934-2400/)).toBeNull();
    // …and neither must the headings for the unconfigured blocks.
    expect(screen.queryByText(/^address$/i)).toBeNull();
    expect(screen.queryByText(/^phone$/i)).toBeNull();
    expect(screen.queryByText(/^email$/i)).toBeNull();
  });

  it('configured details render exactly as configured', async () => {
    mockedConfig.mockResolvedValue({
      contactUs: {
        address: '42 Test Lane, Chennai',
        phone: '+91 98765 43210',
        email: 'support@nutrinuts.example',
        businessHours: 'Mon–Sat 10am to 8pm',
      },
    });
    renderContact();
    await waitFor(() => {
      expect(screen.getByText('42 Test Lane, Chennai')).toBeTruthy();
    });
    expect(screen.getByText('+91 98765 43210')).toBeTruthy();
    expect(screen.getByText('support@nutrinuts.example')).toBeTruthy();
    expect(screen.getByText(/Mon–Sat 10am/)).toBeTruthy();
  });

  it('partial configuration renders only the configured blocks', async () => {
    mockedConfig.mockResolvedValue({
      contactUs: { email: 'only-email@nutrinuts.example' },
    });
    renderContact();
    await waitFor(() => {
      expect(screen.getByText('only-email@nutrinuts.example')).toBeTruthy();
    });
    expect(screen.queryByText(/^address$/i)).toBeNull();
    expect(screen.queryByText(/^phone$/i)).toBeNull();
  });
});
