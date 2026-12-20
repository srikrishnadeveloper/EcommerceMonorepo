import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// WCAG contrast regression pin. The spec ledger's label brown (#806042) passes
// on cream (5.4:1) but failed at 2.4:1 inside the dark green spec panel —
// axe-proven in production on the product money path. The fix reuses the
// design system's own dark-context gold (#d8bd82, 7.5:1). Pin both the scoped
// override and the shared rule's continued existence for light contexts.

const css = readFileSync(join(__dirname, '..', '..', 'index.css'), 'utf8');

const luminance = (hex: string): number => {
  const chans = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const f = (c: number) => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  return 0.2126 * f(chans[0]) + 0.7152 * f(chans[1]) + 0.0722 * f(chans[2]);
};

const ratio = (fg: string, bg: string): number => {
  const [l1, l2] = [luminance(fg), luminance(bg)].sort((a, b) => b - a);
  return (l1 + 0.05) / (l2 + 0.05);
};

describe('ledger label contrast', () => {
  it('the dark spec ledger overrides label color to a passing gold', () => {
    expect(css).toMatch(/\.nn-spec-ledger span \{[^}]*color: #d8bd82/);
    expect(ratio('#d8bd82', '#173326')).toBeGreaterThanOrEqual(4.5);
  });

  it('the shared brown is retained — it passes on the light purchase ledger', () => {
    expect(css).toMatch(/\.nn-purchase-ledger span,\s*\n\.nn-spec-ledger span \{[^}]*color: #806042/);
    expect(ratio('#806042', '#fffcf6')).toBeGreaterThanOrEqual(4.5);
  });

  it('the failing combination never returns: no bare #806042 text on #173326', () => {
    // If someone removes the override, the shared rule alone drives 2.4:1.
    expect(ratio('#806042', '#173326')).toBeLessThan(4.5); // documents why the override exists
    expect(css).toMatch(/\.nn-spec-ledger span \{[^}]*color: #d8bd82/);
  });
});
