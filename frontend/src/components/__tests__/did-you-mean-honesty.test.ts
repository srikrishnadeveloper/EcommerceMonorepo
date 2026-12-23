// Did-you-mean honesty pin: suggestions must fire for genuine typos of real
// product names and stay silent for gibberish. The pre-fix heuristic sorted
// by name-LENGTH proximity, so pure gibberish "zzqxkvjj" suggested unrelated
// products — noise dressed as correction. The gate: score must beat the
// query-length-scaled threshold (most query chars matched in order) or hit
// the contains-quality floor of 60.
import { describe, it, expect } from 'vitest';
import { fuzzyMatch } from '../SearchSidebar';

function passesGate(productName: string, query: string): boolean {
  const threshold = Math.max(8, query.length * 1.5);
  const score = fuzzyMatch(productName, query);
  return score >= threshold || score >= 60;
}

describe('did-you-mean gate behavior', () => {
  it('fires for a close typo of the real product name', () => {
    expect(passesGate('Almond Butter Cups', 'almond buter')).toBe(true);
  });

  it('fires for a prefix-ish real query', () => {
    expect(passesGate('Almond Butter Cups', 'almond butter')).toBe(true);
  });

  it('stays silent for pure gibberish', () => {
    expect(passesGate('Almond Butter Cups', 'zzqxkvjj')).toBe(false);
    expect(passesGate('Almond Butter Cups', 'xyzzy foobar')).toBe(false);
  });

  it('stays silent for unrelated real words', () => {
    expect(passesGate('Almond Butter Cups', 'refrigerator warranty')).toBe(false);
  });

  it('typo scores meaningfully higher than gibberish', () => {
    const typo = fuzzyMatch('Almond Butter Cups', 'almond buter');
    const gibberish = fuzzyMatch('Almond Butter Cups', 'zzqxkvjj');
    expect(typo).toBeGreaterThan(gibberish * 2);
  });
});
