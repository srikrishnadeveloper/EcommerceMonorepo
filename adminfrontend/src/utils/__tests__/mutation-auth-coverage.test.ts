import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

// Regression pin for the order-status release-blocker (2026-12-22): the
// status transition called the admin API with a bare fetch() and no auth
// header, so every mutation silently 401'd — the single most important
// daily action in the console was dead while everything looked normal.
// This scan fails CI if any mutation-method bare fetch reappears against
// admin/api paths; mutations must go through authFetch.

function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '__tests__') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(tsx?|jsx?)$/.test(entry)) yield full;
  }
}

const srcRoot = join(__dirname, '..', '..');

describe('mutation auth coverage', () => {
  it('no bare fetch() issues mutation methods against admin/api paths', () => {
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      const src = readFileSync(file, 'utf8');
      // bare fetch( not preceded by auth — crude but effective lexical scan:
      // find fetch( occurrences, exclude lines already using authFetch.
      const lines = src.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        if (!/(^|[^a-zA-Z])fetch\(/.test(line)) continue;
        if (/authFetch/.test(line)) continue;
        // look ahead a few lines for a mutation method
        const window = lines.slice(i, i + 6).join('\n');
        if (/method:\s*['"`](POST|PATCH|PUT|DELETE)['"`]/i.test(window) && /(\/admin|\/api|admin\/)/.test(window)) {
          // Login is the one legitimate unauthenticated mutation — no token
          // exists yet to attach.
          if (/admin-auth\/login/.test(window)) continue;
          offenders.push(`${file.replace(srcRoot, 'src')}:${i + 1}`);
        }
      }
    }
    expect(offenders, `bare-fetch mutations found:\n${offenders.join('\n')}`).toEqual([]);
  });

  it('order management mutations route through authFetch', () => {
    const src = readFileSync(join(srcRoot, 'pages', 'OrderManagement.tsx'), 'utf8');
    const mutations = src.match(/authFetch\(`?\/admin\/orders/g) || [];
    expect(mutations.length).toBeGreaterThanOrEqual(3);
    expect(src).not.toMatch(/fetch\(`?\/admin\/orders/);
  });
});
