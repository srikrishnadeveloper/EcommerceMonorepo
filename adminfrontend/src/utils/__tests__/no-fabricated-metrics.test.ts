import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'fs';
import { join } from 'path';

// Anti-fabrication pin (2026-12-19): OrderAnalytics rendered a hardcoded
// "+8.2%" growth indicator with a green up-arrow — completely fabricated
// business intelligence on the client's operational dashboard. Real growth
// is now computed server-side (revenueGrowthPct, null without a baseline).
function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry === 'dist' || entry === '__tests__') continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) yield* walk(full);
    else if (/\.(tsx?|jsx?)$/.test(entry)) yield full;
  }
}

describe('no fabricated metrics', () => {
  it('no hardcoded growth percentages in analytics pages', () => {
    const srcRoot = join(__dirname, '..', '..');
    const offenders: string[] = [];
    for (const file of walk(srcRoot)) {
      if (!/Analytics|Dashboard|Insight/.test(file)) continue;
      const content = readFileSync(file, 'utf8');
      // literal +/-N.N% jsx text adjacent to "period" language = fabricated growth
      if (/[+-]\d+\.\d%/.test(content) && !/revenueGrowthPct/.test(content)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('OrderAnalytics derives growth from the API, never a literal', () => {
    const content = readFileSync(join(__dirname, '..', '..', 'pages', 'OrderAnalytics.tsx'), 'utf8');
    expect(content).not.toContain('+8.2%');
    expect(content).toContain('revenueGrowthPct');
  });
});
