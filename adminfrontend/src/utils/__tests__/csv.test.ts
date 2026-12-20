import { describe, it, expect } from 'vitest';
import { escapeCsvCell } from '../csv';

describe('escapeCsvCell', () => {
  it('neutralizes formula-leading cells — customer data executes in Excel otherwise', () => {
    for (const evil of ['=HYPERLINK("https://evil.example","click")', '+1+1', '@SUM(A1)', '\t=1', '-2+3+cmd|\'/c calc\'!A1']) {
      const out = escapeCsvCell(evil);
      const inner = out.startsWith('"') ? out.slice(1) : out;
      expect(inner.startsWith("'")).toBe(true);
    }
  });

  it('doubles embedded quotes per RFC 4180 — naive wrapping corrupted such values', () => {
    expect(escapeCsvCell('she said "hi"')).toBe('"she said ""hi"""');
  });

  it('quotes comma-containing values', () => {
    expect(escapeCsvCell('line1, line2')).toBe('"line1, line2"');
  });

  it('passes plain values through unquoted', () => {
    expect(escapeCsvCell('plain')).toBe('plain');
    expect(escapeCsvCell(42)).toBe('42');
  });
});
