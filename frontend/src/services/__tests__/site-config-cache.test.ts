import { beforeEach, describe, expect, it, vi } from 'vitest';
import siteConfigService from '../siteConfigService';

const jsonResponse = (payload: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  statusText: status === 200 ? 'OK' : 'Error',
  json: async () => payload,
});

const configPayload = {
  success: true,
  data: {
    branding: { siteName: 'NutriNuts' },
    homepage: { featuresSection: { title: 'Why shop with NutriNuts' } },
    productPages: { listing: { title: 'Premium Dry Fruits & Nuts' } },
  },
};

describe('siteConfigService consolidated cache', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    siteConfigService.clearCache();
  });

  it('collapses concurrent multi-section reads into one consolidated fetch', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(configPayload));
    vi.stubGlobal('fetch', fetchMock);

    const [branding, homepage, productPages] = await Promise.all([
      siteConfigService.getConfig('branding'),
      siteConfigService.getConfig('homepage'),
      siteConfigService.getConfig('productPages'),
    ]);

    expect(branding.siteName).toBe('NutriNuts');
    expect(homepage.featuresSection.title).toContain('Why shop');
    expect(productPages.listing.title).toContain('Premium Dry Fruits');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0]).endsWith('/api/siteconfig')).toBe(true);
  });

  it('reuses the short-lived cache across sequential section reads', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(configPayload));
    vi.stubGlobal('fetch', fetchMock);

    await siteConfigService.getConfig('branding');
    await siteConfigService.getConfig('homepage');
    await siteConfigService.getAllConfigs();

    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not retry or fan out a rate-limited public config read', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ success: false, message: 'rate limited' }, 429));
    vi.stubGlobal('fetch', fetchMock);

    await expect(Promise.all([
      siteConfigService.getConfig('branding'),
      siteConfigService.getConfig('homepage'),
    ])).rejects.toThrow('HTTP 429');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('explicit refresh bypasses the cached consolidated document', async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(configPayload));
    vi.stubGlobal('fetch', fetchMock);

    await siteConfigService.getConfig('branding');
    await siteConfigService.refreshConfig('branding');
    await siteConfigService.getConfig('branding');

    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
