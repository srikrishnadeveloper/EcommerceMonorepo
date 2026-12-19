import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

// Regression pin for the dead Order Management surface (2026-12-19):
// authFetch prepends API_BASE_URL ('/api') itself, so passing
// `${getApiBase()}/...` double-prefixes to /api/api/... — every order
// operation 404'd in production while failing honestly (no fake data).
// This scan fails CI if the anti-pattern ever reappears in any tsx/ts file.
function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '__tests__') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(tsx?|jsx?)$/.test(entry)) yield full;
  }
}

describe('api path consistency', () => {
  it('no authFetch call double-prefixes the API base', () => {
    const srcRoot = join(__dirname, '..', '..');
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      const content = readFileSync(file, 'utf8');
      // direct: authFetch(`${getApiBase()}/...  or  authFetch(getApiBase() + ...
      if (/authFetch\(`\$\{getApiBase\(\)\}/.test(content) || /authFetch\(getApiBase\(\)\s*\+/.test(content)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('raw fetch (not authFetch) may use getApiBase — it needs the prefix', () => {
    // documentation pin: LoginPage/ExportReports use raw fetch correctly
    const login = readFileSync(join(__dirname, '..', '..', 'pages', 'LoginPage.tsx'), 'utf8');
    expect(login).toContain('fetch(`${getApiBase()}');
    expect(login).not.toContain('authFetch(`${getApiBase()}');
  });
});
