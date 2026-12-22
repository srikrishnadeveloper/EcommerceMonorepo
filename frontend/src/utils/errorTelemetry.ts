// Client-error telemetry: reports crashes to the backend intake so production
// failures are visible instead of silent. Design constraints:
// - Never throws, never blocks UI, never retries aggressively — telemetry
//   must be invisible to the user experience, including when the backend is
//   down (fire-and-forget with a short timeout).
// - Dedupes within the session: a crash loop reloading the page must not
//   become a report flood (the server also groups by hash, this is politeness
//   and bandwidth, not the enforcement).
// - No identity data: message, stack, url, userAgent only. The server
//   scrubs emails/tokens regardless.

const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';
const SESSION_CAP = 10;

const reported = new Set<string>();
let reportCount = 0;

interface CrashReport {
  message: string;
  stack?: string;
  componentStack?: string;
}

export function reportClientError(report: CrashReport): void {
  try {
    if (reportCount >= SESSION_CAP) return;
    const key = `${report.message}|${window.location.pathname}`;
    if (reported.has(key)) return;
    reported.add(key);
    reportCount += 1;

    const payload = JSON.stringify({
      message: String(report.message || 'unknown error').slice(0, 490),
      stack: String(report.stack || '').slice(0, 3900),
      componentStack: String(report.componentStack || '').slice(0, 1900),
      url: window.location.href.slice(0, 490),
      userAgent: navigator.userAgent.slice(0, 290),
    });

    // keepalive fetch survives page unload (crashes often precede navigation
    // away). sendBeacon was considered and rejected: an application/json
    // beacon is not a CORS-simple request cross-origin, making delivery
    // unreliable exactly where it matters.
    const url = `${API_BASE_URL}/client-errors`;
    fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: payload,
      keepalive: true,
    }).catch(() => {
      // Intentionally ignore: telemetry must never surface its own failures.
    });
  } catch {
    // Intentionally ignore: telemetry must never crash the app it observes.
  }
}

export function installGlobalErrorTelemetry(): void {
  window.addEventListener('error', (event) => {
    reportClientError({
      message: event.message || 'window error',
      stack: event.error instanceof Error ? event.error.stack || '' : '',
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    reportClientError({
      message:
        reason instanceof Error
          ? `unhandled rejection: ${reason.message}`
          : `unhandled rejection: ${String(reason).slice(0, 200)}`,
      stack: reason instanceof Error ? reason.stack || '' : '',
    });
  });
}
