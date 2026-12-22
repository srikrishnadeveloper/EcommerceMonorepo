import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// Source-level regression guards for the storefront resilience work: these
// failure modes regress silently (they only appear when the backend is down),
// so they are pinned by inspecting the component source.

const readSrc = (rel: string) => readFileSync(join(__dirname, '..', '..', rel), 'utf8');

describe('storefront resilience guards', () => {
  it('navbar never replaces navigation with an error diagnostic', () => {
    const src = readSrc('components/Navbar.tsx');
    expect(src).not.toContain('Error loading navigation');
    expect(src).not.toMatch(/if\s*\(\s*navError\s*\|\|\s*brandError\s*\)\s*return/);
  });

  it('navbar does not block on a loading strip', () => {
    const src = readSrc('components/Navbar.tsx');
    expect(src).not.toMatch(/navLoading\s*\|\|\s*brandLoading/);
    // fallback menu must still exist for the degraded path
    expect(src).toContain("name: \"Home\"");
    expect(src).toContain("link: \"/products\"");
  });

  it('footer never shows config error diagnostics to shoppers', () => {
    const src = readSrc('components/Footer.tsx');
    expect(src).not.toContain('Error loading footer data');
    expect(src).not.toContain('{configError}');
  });

  it('testimonials are never fabricated on backend failure', () => {
    const src = readSrc('components/TestimonialSection.tsx');
    const service = readSrc('services/siteConfigService.js');
    for (const fabricated of ['John Doe', 'Jane Smith', 'Mike Johnson', 'Great service and fast delivery!', 'Excellent quality products.', 'Highly recommended!']) {
      expect(src).not.toContain(fabricated);
      expect(service).not.toContain(fabricated);
    }
    expect(src).toContain('testimonials.length === 0');
  });

  it('service feature icons resolve case-insensitively', () => {
    const src = readSrc('components/ServiceFeaturesSection.tsx');
    expect(src).toContain('resolveIcon');
    expect(src).toContain('toLowerCase');
    expect(src).toContain("refresh:");
  });
});
