// Source pin: the CSP drift guard must stay wired into the build. Removing it
// re-opens the silent-blank-page failure mode — hand-edited index.html inline
// scripts drifting from the pinned sha256 hashes in vercel.json.
import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';

describe('csp hash drift guard', () => {
  it('guard script exists', () => {
    expect(existsSync('scripts/verify-csp-hashes.mjs')).toBe(true);
  });

  it('wired as postbuild so every vercel build verifies', () => {
    const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
    expect(pkg.scripts.postbuild).toContain('verify-csp-hashes');
  });

  it('guard recomputes hashes from dist and compares to vercel.json', () => {
    const src = readFileSync('scripts/verify-csp-hashes.mjs', 'utf8');
    expect(src).toContain('dist/index.html');
    expect(src).toContain('vercel.json');
    expect(src).toContain('createHash');
    expect(src).toContain('process.exit(1)');
  });
});
