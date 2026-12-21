import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

describe('build identity guard', () => {
  it('excludes only vite config evaluation temporaries, never arbitrary timestamp-named source dirt', () => {
    const config = readFileSync(join(__dirname, '..', '..', '..', 'vite.config.ts'), 'utf8');
    expect(config).toContain('vite\\.config\\.[cm]?[jt]s\\.timestamp-');
    expect(config).not.toContain(".includes('.timestamp-')");
    expect(config).toContain('if (process.env.VERCEL) return sha');
  });
});
