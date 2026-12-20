import { defineConfig } from '@playwright/test';

// Browser-level gate for the admin hub — the client's daily tool. The API
// surface is pinned by backend tests; these specs catch UI-wiring defects
// (wrong field names, broken buttons, dead surfaces) that API tests cannot
// see. Runs in the deploy workflow's e2e job against the seeded harness.
export default defineConfig({
  testDir: './e2e',
  timeout: 45_000,
  // The harness uses one mutable admin account and the password-rotation spec
  // intentionally invalidates sessions. Parallel workers make independent
  // specs flaky even when every product behavior is correct.
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: process.env.ADMIN_E2E_BASE_URL || 'http://localhost:8091',
    headless: true,
  },
  reporter: process.env.CI ? [['github'], ['list']] : [['list']],
});
