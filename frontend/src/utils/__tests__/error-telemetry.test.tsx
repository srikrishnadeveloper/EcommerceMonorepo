// @vitest-environment jsdom
//
// Telemetry trust contract: reports actually fire with the right shape, a
// crash loop cannot flood the intake (session dedupe + cap), and telemetry
// never throws even when the network is broken — it observes the app, it
// must never harm it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, cleanup } from '@testing-library/react';
import React from 'react';

const fetchMock = vi.fn().mockResolvedValue({ ok: true });
vi.stubGlobal('fetch', fetchMock);

// Import after the fetch stub so the module under test sees it.
import { reportClientError } from '../errorTelemetry';
import ErrorBoundary from '../../components/ErrorBoundary';

describe('error telemetry', () => {
  beforeEach(() => {
    fetchMock.mockClear();
    // Fresh module state per test: the dedupe set and cap are module-level.
    vi.resetModules();
  });

  afterEach(() => {
    cleanup();
  });

  it('posts a shaped crash report to the intake endpoint', async () => {
    const { reportClientError: report } = await import('../errorTelemetry');
    report({ message: 'boom happened', stack: 'at x', componentStack: 'at Y' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/client-errors');
    expect(init.method).toBe('POST');
    const body = JSON.parse(init.body);
    expect(body.message).toBe('boom happened');
    expect(body.stack).toBe('at x');
    expect(body.url).toContain('http');
  });

  it('dedupes the same crash within a session', async () => {
    const { reportClientError: report } = await import('../errorTelemetry');
    report({ message: 'same crash' });
    report({ message: 'same crash' });
    report({ message: 'same crash' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    report({ message: 'different crash' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('never throws when the network fails', async () => {
    fetchMock.mockRejectedValueOnce(new Error('backend down'));
    const { reportClientError: report } = await import('../errorTelemetry');
    expect(() => report({ message: 'during outage' })).not.toThrow();
  });
});

describe('ErrorBoundary crash reporting', () => {
  beforeEach(() => {
    fetchMock.mockClear();
    vi.resetModules();
    // Boundary catches log through console.error — silence the noise, keep the behavior.
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  function Bomb(): React.ReactElement {
    throw new Error('test crash bomb');
  }

  it('a crashing child renders the fallback and reports the crash', async () => {
    render(
      <ErrorBoundary>
        <Bomb />
      </ErrorBoundary>
    );
    await waitFor(() => {
      expect(screen.getByText(/something went wrong/i)).toBeTruthy();
    });
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalled();
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.message).toContain('test crash bomb');
  });
});

// Keep the direct import used so tree-shaking assumptions stay honest.
void reportClientError;
void ErrorBoundary;
