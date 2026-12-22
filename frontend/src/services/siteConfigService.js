// Simplified site configuration service
// Prefer env override, fallback to /api for local development
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || '/api';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const RETRYABLE_STATUSES = new Set([502, 503, 504]);
const RETRY_DELAYS_MS = [2000, 5000, 10000, 15000, 20000];

// API request helper with error handling. Public config reads are GET-only and
// may arrive while the free backend is waking; retry transient gateway states,
// but never retry 429 because repeating a rate-limited request makes the storm worse.
const apiRequest = async (endpoint, options = {}) => {
  const attempts = RETRY_DELAYS_MS.length + 1;
  let lastError;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (attempt > 0) await sleep(RETRY_DELAYS_MS[attempt - 1]);
    const response = await fetch(`${API_BASE_URL}${endpoint}`, {
      headers: {
        'Content-Type': 'application/json',
        ...options.headers,
      },
      ...options,
    });

    if (!response.ok) {
      const message = `HTTP ${response.status}: ${response.statusText} at ${endpoint}`;
      lastError = new Error(message);
      if (RETRYABLE_STATUSES.has(response.status) && attempt < attempts - 1) continue;
      throw lastError;
    }

    return response.json();
  }
  throw lastError;
};

const CONFIG_CACHE_TTL_MS = 30_000;

const configMapFromResponse = (response) => {
  if (response && response.success && response.data) return response.data;
  if (response && !response.success) throw new Error(response.message || 'Invalid response format');
  return response;
};

const sectionFromResponse = (response, key) => {
  if (response && response.success && response.data) return response.data;
  if (response && response.success === false) throw new Error(response.message || `Invalid response for key: ${key}`);
  return response;
};

const sectionCaseInsensitive = (config, keyLower) => {
  if (!config || typeof config !== 'object') return undefined;
  if (config[keyLower] !== undefined) return config[keyLower];
  const actualKey = Object.keys(config).find((configKey) => configKey.toLowerCase() === keyLower);
  return actualKey ? config[actualKey] : undefined;
};

// Main site configuration service
class SiteConfigService {
  constructor() {
    this.allCache = { data: null, expiresAt: 0, promise: null };
    this.sectionCache = new Map();
  }

  // Get all site configurations. Public storefront configuration changes rarely,
  // while many independent sections mount together; share one low-frequency read.
  async getAllConfigs({ force = false } = {}) {
    const now = Date.now();
    if (!force && this.allCache.data && now < this.allCache.expiresAt) return this.allCache.data;
    if (!force && this.allCache.promise) return this.allCache.promise;

    const promise = apiRequest('/siteconfig')
      .then(configMapFromResponse)
      .then((data) => {
        this.allCache.data = data || {};
        this.allCache.expiresAt = Date.now() + CONFIG_CACHE_TTL_MS;
        return this.allCache.data;
      })
      .finally(() => {
        if (this.allCache.promise === promise) this.allCache.promise = null;
      });
    this.allCache.promise = promise;
    return promise;
  }

  async getSectionFallback(keyLower) {
    const cached = this.sectionCache.get(keyLower);
    const now = Date.now();
    if (cached?.data !== undefined && now < cached.expiresAt) return cached.data;
    if (cached?.promise) return cached.promise;

    const promise = apiRequest(`/siteconfig/${keyLower}`)
      .then((response) => sectionFromResponse(response, keyLower))
      .then((data) => {
        this.sectionCache.set(keyLower, { data, expiresAt: Date.now() + CONFIG_CACHE_TTL_MS, promise: null });
        return data;
      })
      .finally(() => {
        const current = this.sectionCache.get(keyLower);
        if (current?.promise === promise) this.sectionCache.delete(keyLower);
      });
    this.sectionCache.set(keyLower, { data: undefined, expiresAt: 0, promise });
    return promise;
  }

  // Get specific configuration by key. The consolidated public document is the
  // primary read path; per-key endpoints remain a fallback for omitted/defaulted sections.
  async getConfig(key) {
    const keyLower = String(key || '').toLowerCase();
    if (!keyLower) throw new Error('A site configuration key is required');
    if (keyLower === 'all') return this.getAllConfigs();

    const all = await this.getAllConfigs();
    const section = sectionCaseInsensitive(all, keyLower);
    if (section !== undefined) return section;
    // Only a successful consolidated read can prove a section is absent enough
    // to need the legacy/defaulted per-key endpoint. If the consolidated read
    // itself failed, fanning out into section requests would multiply the outage.
    return this.getSectionFallback(keyLower);
  }

  // Normalize homepage to prevent undefined access in UI components
  ensureHomepageDefaults(section) {
    const homepage = section && typeof section === 'object' ? { ...section } : {};

    // Hot Deals Section defaults
    homepage.hotDealsSection = homepage.hotDealsSection || {};
    homepage.hotDealsSection.enabled = homepage.hotDealsSection.enabled !== false; // default true
    homepage.hotDealsSection.title = homepage.hotDealsSection.title || '';
    homepage.hotDealsSection.subtitle = homepage.hotDealsSection.subtitle || '';
    homepage.hotDealsSection.productIds = Array.isArray(homepage.hotDealsSection.productIds)
      ? homepage.hotDealsSection.productIds
      : [];

    // Testimonials Section defaults
    homepage.testimonialSection = homepage.testimonialSection || {};
    homepage.testimonialSection.title = homepage.testimonialSection.title || 'Customer Testimonials';
    homepage.testimonialSection.navigationLabels = homepage.testimonialSection.navigationLabels || {};
    homepage.testimonialSection.navigationLabels.previous = homepage.testimonialSection.navigationLabels.previous || 'Previous';
    homepage.testimonialSection.navigationLabels.next = homepage.testimonialSection.navigationLabels.next || 'Next';
    homepage.testimonialSection.testimonials = Array.isArray(homepage.testimonialSection.testimonials)
      ? homepage.testimonialSection.testimonials.map(t => ({
          name: t?.name || "Anonymous",
          role: t?.role || "Customer",
          text: t?.text || "",
          rating: t?.rating || 5
        }))
      : [];

    // Featured Collections defaults
    homepage.featuredCollections = homepage.featuredCollections || {};
    homepage.featuredCollections.title = homepage.featuredCollections.title || 'Featured Collections';
    homepage.featuredCollections.enabled = homepage.featuredCollections.enabled !== false; // default true
    const list = Array.isArray(homepage.featuredCollections.collections)
      ? homepage.featuredCollections.collections
      : [];
    // Guarantee at least two items for proper display (mobile carousel + desktop grid)
    if (list.length === 0) {
      homepage.featuredCollections.collections = [
        {
          id: 'default-1',
          title: 'Premium Dry Fruits',
          subtitle: 'Fresh & Natural',
          description: 'Explore our range of premium dry fruits and nuts',
          image: '/images/almond-1.webp',
          buttonText: 'Shop Now',
          buttonLink: '/products',
          gradient: 'from-amber-500 to-orange-600',
        },
        {
          id: 'default-2',
          title: 'Gift Combos',
          subtitle: 'Curated For You',
          description: 'Handpicked combos for every occasion',
          image: '/images/cashew-1.webp',
          buttonText: 'Explore',
          buttonLink: '/products',
          gradient: 'from-emerald-500 to-teal-600',
        },
      ];
    } else {
      homepage.featuredCollections.collections = list.map((c) => ({
        id: c?.id ?? Math.random().toString(36).slice(2),
        title: c?.title ?? '',
        subtitle: c?.subtitle ?? '',
        description: c?.description ?? '',
        image: c?.image ?? '/images/placeholder.svg',
        buttonText: c?.buttonText ?? 'Shop Now',
        buttonLink: c?.buttonLink ?? '#',
        gradient: c?.gradient ?? 'from-gray-500 to-gray-700',
      }));
    }
    return homepage;
  }

  // Specific config getters
  getBranding = () => this.getConfig('branding');
  getNavigation = () => this.getConfig('navigation');
  getHomepage = async () => {
    const raw = await this.getConfig('homepage');
    return this.ensureHomepageDefaults(raw);
  };
  getFooter = () => this.getConfig('footer');
  getAnnouncementBar = () => this.getConfig('announcementbar');
  getHero = () => this.getConfig('hero');
  getSEO = () => this.getConfig('seo');
  getCompany = () => this.getConfig('company');

  clearCache(key) {
    if (!key || String(key).toLowerCase() === 'all') {
      this.allCache.data = null;
      this.allCache.expiresAt = 0;
      this.sectionCache.clear();
      return;
    }
    this.sectionCache.delete(String(key).toLowerCase());
    // Most sections are projections of the consolidated document, so invalidate
    // that projection source too without dropping an already-running shared read.
    this.allCache.expiresAt = 0;
  }

  async refreshConfig(key) {
    this.clearCache(key);
    await this.getAllConfigs({ force: true });
  }

  async refreshAll() {
    this.clearCache();
    await this.getAllConfigs({ force: true });
  }

  // Fetch multiple config keys through the same consolidated cached read.
  async getMultipleConfigs(keys = []) {
    if (!Array.isArray(keys) || keys.length === 0) {
      const all = await this.getAllConfigs();
      return all || {};
    }

    const result = {};
    await Promise.all(keys.map(async (k) => {
      const key = String(k).toLowerCase();
      try {
        result[key] = await this.getConfig(key);
      } catch {
        result[key] = null;
      }
    }));
    return result;
  }

  async healthCheck() {
    return { status: 'unknown' };
  }
}

// Create and export a singleton instance
const siteConfigService = new SiteConfigService();
export default siteConfigService;
