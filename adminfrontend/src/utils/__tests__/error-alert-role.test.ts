// Regression pin: admin error banners must carry role="alert" — conditional
// error renders without announcement semantics are invisible to screen
// readers (the silent-error disease class).
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const readSrc = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

describe('admin error announcements', () => {
  it('error banners carry role="alert"', () => {
    const files = [
      '../../pages/CategoryManagement.tsx',
      '../../pages/Analytics.tsx',
      '../../components/SiteConfigPanel.tsx',
      '../../components/modals/ProductModal.tsx',
      '../../components/modals/ImageSelectorModal.tsx',
      '../../components/siteconfig/JsonTab.tsx',
    ];
    for (const f of files) {
      const src = readSrc(f);
      const errorDivs: string[] = src.match(/<div[^>]*className="[^"]*(?:red|destructive)[^"]*"[^>]*>/g) || [];
      const unannounced = errorDivs.filter((tag) => !tag.includes('role=') && !tag.includes('aria-live'));
      expect(unannounced, `${f}: ${unannounced[0] ?? ''}`).toHaveLength(0);
    }
  });
});
