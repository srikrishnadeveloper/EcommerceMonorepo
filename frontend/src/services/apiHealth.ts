// Global API-degradation detection. When the backend is down (suspended,
// unreachable, or returning non-JSON HTML error pages), customers must be
// TOLD — verified 2026-12-23 in production: a Render-suspended backend left
// the storefront spinning forever with zero honest communication anywhere,
// misleading login errors, and a raw JSON-parse crash at checkout.
//
// Design: a lightweight probe of /health with no retry and a short timeout,
// plus passive observation — any surface can report an infrastructure
// failure, and enough of them flip the global state. When degraded, a banner
// tells the truth; recovery is probed quietly in the background.

type Listener = (degraded: boolean) => void;

let degraded = false;
let listeners: Listener[] = [];
let probeTimer: ReturnType<typeof setInterval> | null = null;

const API_BASE_URL: string = (import.meta as any).env?.VITE_API_BASE_URL || '/api';

export const isApiDegraded = () => degraded;

export const onApiHealthChange = (listener: Listener): (() => void) => {
  listeners.push(listener);
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
};

const notify = () => {
  for (const l of listeners) l(degraded);
  try {
    window.dispatchEvent(new CustomEvent('api:health', { detail: { degraded } }));
  } catch {
    // non-browser contexts
  }
};

const setDegraded = (next: boolean) => {
  if (degraded === next) return;
  degraded = next;
  notify();
};

// An error is infrastructure-class when no JSON API response ever arrived:
// network failure, non-JSON (HTML error page), or 502/503/504. These must
// never be presented to customers as credential/input failures.
export const isInfrastructureError = (error: any): boolean => {
  if (!error) return false;
  const status = error?.status ?? error?.response?.status;
  if (status && [502, 503, 504].includes(status)) return true;
  // fetch network failure — no response at all
  if (error instanceof TypeError && /fetch|network|failed/i.test(String(error.message))) return true;
  // axios network failure: no response object
  if (error?.isAxiosError && !error?.response) return true;
  if (error?.code === 'ERR_NETWORK' || error?.code === 'ECONNABORTED') return true;
  // JSON parse failures on what should be an API response — the signature of
  // an HTML error page (Render suspension, proxy failure) reaching .json()
  if (/Unexpected token|not valid JSON|JSON\.parse/i.test(String(error?.message || ''))) return true;
  // axios 503/502 with HTML payload arrive as response with string data
  if (typeof error?.response?.data === 'string' && /^\s*</.test(error.response.data)) return true;
  return false;
};

export const probeApiHealth = async (): Promise<boolean> => {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const res = await fetch(`${API_BASE_URL}/health`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timeout);
    if (!res.ok) {
      setDegraded(true);
      return false;
    }
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('json')) {
      setDegraded(true);
      return false;
    }
    setDegraded(false);
    return true;
  } catch {
    setDegraded(true);
    return false;
  }
};

export const startApiHealthMonitoring = () => {
  if (probeTimer) return;
  probeApiHealth();
  probeTimer = setInterval(probeApiHealth, degraded ? 30000 : 120000);
};

// Surfaces report infrastructure failures they encounter — one failure is
// enough to flip the banner on (a uniform outage shows up everywhere at
// once, and the probe re-verifies cheaply in the background).
export const reportInfrastructureFailure = (error: any) => {
  if (isInfrastructureError(error)) {
    setDegraded(true);
    probeApiHealth();
  }
};
