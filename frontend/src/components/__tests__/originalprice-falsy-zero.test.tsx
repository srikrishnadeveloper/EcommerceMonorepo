import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'fs';
import { join } from 'path';

// Pin for the falsy-zero render defect (2026-12-23): JSX of the form
// {product.originalPrice && product.price < product.originalPrice && (<span…>)}
// renders a bare "0" text node next to the price whenever originalPrice is
// exactly 0 — because 0 && x evaluates to 0 and React renders it. Any product
// whose compare-at price was never set (or set to 0) showed customers a stray
// zero on the money surface. The correct guard is a pure comparison, which is
// false for zero/undefined/null alike and never renders a bare value.

const componentsDir = join(__dirname, '..');
const pagesDir = join(__dirname, '..', '..', 'pages');

function tsxFiles(dir: string): string[] {
  try {
    return readdirSync(dir).filter((f) => f.endsWith('.tsx')).map((f) => join(dir, f));
  } catch {
    return [];
  }
}

describe('no falsy-zero originalPrice render pattern in JSX', () => {
  it('no tsx file guards originalPrice rendering with bare truthiness', () => {
    const offenders: string[] = [];
    for (const file of [...tsxFiles(componentsDir), ...tsxFiles(pagesDir)]) {
      const src = readFileSync(file, 'utf8');
      // the regression shape: truthiness-and-chain inside a JSX expression
      // position starting with a bare `{`.
      if (/\{\s*[A-Za-z.]*originalPrice\s*&&/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
