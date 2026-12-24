const SiteConfig = require('../models/SiteConfig');

const SENSITIVE_CONFIG_KEY = /(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|refresh[_-]?token|access[_-]?token)/i;
const SENSITIVE_VALUE_PATTERNS = [
  /eyJ[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, // JWTs
  /AIza[0-9A-Za-z_-]{35}/g, // Google API keys
  /(?:ghp|github_pat)_[A-Za-z0-9_]{20,}/g, // GitHub tokens
  /ntn_[A-Za-z0-9]{20,}/g, // Notion integration tokens
  /sk-[A-Za-z0-9_-]{20,}/g, // OpenAI-style secret keys
  /xox[baprs]-[A-Za-z0-9-]{10,}/g, // Slack tokens
];

const redactSensitiveStrings = (value) => {
  let redacted = value;
  for (const pattern of SENSITIVE_VALUE_PATTERNS) {
    redacted = redacted.replace(pattern, '[REDACTED_SECRET]');
  }
  return redacted;
};

// Site configuration powers the public storefront, but the schema is arbitrary
// JSON. Fail closed for credential-shaped keys/values while leaving ordinary
// branding/navigation/content intact for anonymous readers.
const sanitizePublicConfig = (value) => {
  if (Array.isArray(value)) return value.map(sanitizePublicConfig);
  if (value && typeof value === 'object') {
    const sanitized = {};
    for (const [key, child] of Object.entries(value)) {
      if (SENSITIVE_CONFIG_KEY.test(key)) continue;
      sanitized[key] = sanitizePublicConfig(child);
    }
    return sanitized;
  }
  if (typeof value === 'string') return redactSensitiveStrings(value);
  return value;
};

const LEGACY_KEY_CANDIDATES = {
  announcementbar: ['announcementbar', 'announcementBar'],
  productpages: ['productpages', 'productPages']
};

const legacyKeyCandidates = (keyLower) => LEGACY_KEY_CANDIDATES[keyLower] || [keyLower];

const sectionCaseInsensitive = (config, keyLower) => {
  if (!config || typeof config !== 'object') return undefined;
  if (config[keyLower] !== undefined) return config[keyLower];
  const actualKey = Object.keys(config).find((configKey) => configKey.toLowerCase() === keyLower);
  return actualKey ? config[actualKey] : undefined;
};

// Minimal safe defaults for known sections to keep UI functional
const DEFAULT_SECTIONS = {
  all: {},
  branding: {
    siteName: 'NutriNuts',
    logoUrl: '/images/nutrinuts-logo.svg',
    faviconUrl: '/images/nutrinuts-logo.svg',
    logo: {
      url: '/images/nutrinuts-logo.svg',
      light: '/images/nutrinuts-logo.svg',
      dark: '/images/nutrinuts-logo.svg',
      alt: 'NutriNuts logo'
    }
  },
  announcementbar: {
    enabled: true,
    text: 'Free shipping on orders over ₹500',
    announcements: [
      'Free shipping on orders over ₹500',
      'Freshly packed almonds, cashews, dates and pistachios',
      'Easy returns on eligible dry-fruit orders'
    ],
    backgroundColor: '#173326',
    textColor: '#f8f0e3'
  },
  homepage: {
    heroEnabled: true,
    featuredProducts: [],
    featuredCollections: {
      title: 'Featured Collections',
      enabled: true,
      collections: [
        {
          id: 'collection-cashews',
          title: 'Premium Cashews',
          subtitle: 'Creamy whole kernels',
          description: 'Carefully graded cashews for snacking, cooking and gifting.',
          image: '/images/cashew-1.webp',
          buttonText: 'Shop cashews',
          buttonLink: '/products',
          gradient: 'from-black/60 to-black/20'
        },
        {
          id: 'collection-almonds',
          title: 'California Almonds',
          subtitle: 'Crunchy everyday nutrition',
          description: 'Vitamin-rich almonds packed fresh for breakfast bowls and mindful snacks.',
          image: '/images/almond-1.webp',
          buttonText: 'Shop almonds',
          buttonLink: '/products',
          gradient: 'from-black/60 to-black/20'
        }
      ]
    }
  },
  navigation: {
    mainMenu: [
      { name: 'Home', link: '/' },
      { name: 'Shop', link: '/shop' },
      { name: 'Contact', link: '/contact' }
    ],
    footerNav: []
  },
  productpages: {
    listing: {
      title: 'Premium Dry Fruits & Nuts',
      description: 'Discover our finest selection of premium dry fruits, nuts, and healthy snacks at unbeatable prices'
    }
  },
  hero: {
    slides: [
      {
        id: 'hero-premium-nuts',
        heading: 'Premium nuts, honestly sourced',
        subheading: 'Handpicked almonds, cashews, pistachios and dates packed fresh for everyday nutrition.',
        button: 'Shop the collection',
        buttonLink: '/products',
        image: '/images/hero-1.webp',
        textColor: '#241812'
      },
      {
        id: 'hero-dates-energy',
        heading: 'Naturally sweet energy',
        subheading: 'Medjool and Ajwa dates with no added sugar — a cleaner pantry staple for busy days.',
        button: 'Explore dates',
        buttonLink: '/products',
        image: '/images/hero-5.webp',
        textColor: '#241812'
      },
      {
        id: 'hero-mixed-bowls',
        heading: 'Build a better snack bowl',
        subheading: 'Roasted, glazed and mixed dry-fruit blends for mindful snacking at home or work.',
        button: 'Browse snacks',
        buttonLink: '/products',
        image: '/images/hero-4.webp',
        textColor: '#241812'
      }
    ]
  }
};

// @desc    Get all site configuration or specific config by key
// @route   GET /api/siteconfig
// @route   GET /api/siteconfig/:key
// @access  Public
const getSiteConfig = async (req, res) => {
  try {
    const { key } = req.params;

    // Prefer consolidated document under key 'all' if available
    const consolidated = await SiteConfig.findOne({ key: 'all', isActive: true });

    if (key) {
      const keyLower = key.toLowerCase();
      if (consolidated) {
        // Special case: if key is 'all', return the entire config
        if (keyLower === 'all') {
          return res.status(200).json({ success: true, data: req.admin ? consolidated.config : sanitizePublicConfig(consolidated.config), version: consolidated.version, lastUpdated: consolidated.updatedAt });
        }

        const section = sectionCaseInsensitive(consolidated.config, keyLower);
        if (section === undefined) {
          // Return minimal defaults for known sections instead of 404
          const defaults = DEFAULT_SECTIONS[keyLower];
          if (defaults) {
            return res.status(200).json({ success: true, data: defaults, version: consolidated.version, lastUpdated: consolidated.updatedAt });
          }
          return res.status(404).json({ success: false, message: `Site configuration '${key}' not found` });
        }
        return res.status(200).json({ success: true, data: req.admin ? section : sanitizePublicConfig(section), version: consolidated.version, lastUpdated: consolidated.updatedAt });
      }

      // Legacy per-key documents fallback. Older seed scripts wrote a few
      // camelCase keys, while newer writes are canonical lowercase keys.
      const config = await SiteConfig.findOne({ key: { $in: legacyKeyCandidates(keyLower) }, isActive: true });
      if (!config) {
        // Return minimal defaults for known sections instead of 404 (no version info)
        const defaults = DEFAULT_SECTIONS[keyLower];
        if (defaults) {
          return res.status(200).json({ success: true, data: defaults });
        }
        return res.status(404).json({ success: false, message: `Site configuration '${key}' not found` });
      }
      return res.status(200).json({ success: true, data: req.admin ? config.config : sanitizePublicConfig(config.config), version: config.version, lastUpdated: config.updatedAt });
    }

    if (consolidated) {
      return res.status(200).json({ success: true, data: req.admin ? consolidated.config : sanitizePublicConfig(consolidated.config), version: consolidated.version, lastUpdated: consolidated.updatedAt });
    }

    // Build map from multiple docs (legacy mode)
    const configs = await SiteConfig.find({ isActive: true }).select('key config version updatedAt').sort({ key: 1 });
    const configMap = {};
    configs.forEach((c) => {
      configMap[c.key] = req.admin ? c.config : sanitizePublicConfig(c.config);
    });
    return res.status(200).json({ success: true, data: configMap, count: configs.length });
  } catch (error) {
    console.error('Error fetching site configuration:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Create or update site configuration
// @route   POST /api/siteconfig
// @route   PUT /api/siteconfig/:key
// @access  Private (Admin only)
const upsertSiteConfig = async (req, res) => {
  try {
    const { key } = req.params;
    const { config, version } = req.body;
    
    if (!key || !config) {
      return res.status(400).json({ success: false, message: 'Key and config data are required' });
    }
    
    const configKey = key.toLowerCase();
    // Allow 'all' consolidated key and legacy keys

    // Write-time validation: a malformed config shape must never silently
    // enter the store — historically /validate was a manual-only tool while
    // upsert accepted anything, so wrong-key or mistyped writes corrupted
    // storefront rendering invisibly. Per-key writes are validated in their
    // section wrapper (the validator's consolidated shape); unknown sections
    // produce no errors by construction, so validation is strict exactly
    // where semantics exist and permissive elsewhere.
    const validationSubject = configKey === 'all' ? config : { [configKey]: config };
    const { errors: shapeErrors } = validateConfigPayload(validationSubject);
    if (shapeErrors.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Configuration rejected: ${shapeErrors.join('; ')}`,
        errors: shapeErrors
      });
    }

    const updatedConfig = await SiteConfig.findOneAndUpdate(
      { key: configKey },
      { key: configKey, config, version: version || 1, isActive: true },
      { new: true, upsert: true, runValidators: true }
    );
    
    res.status(200).json({
      success: true,
      data: { key: updatedConfig.key, config: updatedConfig.config, version: updatedConfig.version, lastUpdated: updatedConfig.updatedAt },
      message: 'Site configuration updated successfully'
    });
  } catch (error) {
    console.error('Error updating site configuration:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Delete site configuration
// @route   DELETE /api/siteconfig/:key
// @access  Private (Admin only)
const deleteSiteConfig = async (req, res) => {
  try {
    const { key } = req.params;

    if (!key) {
      return res.status(400).json({
        success: false,
        message: 'Configuration key is required'
      });
    }

    // Soft delete by setting isActive to false
    const config = await SiteConfig.findOneAndUpdate(
      { key: key.toLowerCase() },
      { isActive: false },
      { new: true }
    );

    if (!config) {
      return res.status(404).json({
        success: false,
        message: `Site configuration '${key}' not found`
      });
    }

    res.status(200).json({
      success: true,
      message: 'Site configuration deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting site configuration:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Create backup of current site configuration
// @route   POST /api/siteconfig/backup
// @access  Private (Admin only)
const createBackup = async (req, res) => {
  try {
    const currentConfig = await SiteConfig.findOne({ key: 'all', isActive: true });

    if (!currentConfig) {
      return res.status(404).json({
        success: false,
        message: 'No active site configuration found to backup'
      });
    }

    // Create backup with timestamp
    const backupKey = `backup_${Date.now()}`;
    const backup = new SiteConfig({
      key: backupKey,
      config: currentConfig.config,
      version: currentConfig.version,
      isActive: false // Backups are inactive by default
    });

    await backup.save();

    res.status(201).json({
      success: true,
      data: {
        backupKey,
        timestamp: backup.createdAt,
        version: backup.version
      },
      message: 'Backup created successfully'
    });
  } catch (error) {
    console.error('Error creating backup:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get all backups
// @route   GET /api/siteconfig/backups
// @access  Private (Admin only)
const getBackups = async (req, res) => {
  try {
    const backups = await SiteConfig.find({
      key: { $regex: /^backup_/ },
      isActive: false
    })
    .select('key version createdAt updatedAt')
    .sort({ createdAt: -1 });

    const formattedBackups = backups.map(backup => ({
      id: backup._id,
      key: backup.key,
      timestamp: backup.createdAt,
      version: backup.version,
      date: backup.createdAt.toISOString().split('T')[0],
      time: backup.createdAt.toTimeString().split(' ')[0]
    }));

    res.status(200).json({
      success: true,
      data: formattedBackups,
      count: formattedBackups.length
    });
  } catch (error) {
    console.error('Error fetching backups:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Restore from backup
// @route   POST /api/siteconfig/restore/:backupKey
// @access  Private (Admin only)
const restoreFromBackup = async (req, res) => {
  try {
    const { backupKey } = req.params;

    // Find the backup
    const backup = await SiteConfig.findOne({ key: backupKey, isActive: false });

    if (!backup) {
      return res.status(404).json({
        success: false,
        message: 'Backup not found'
      });
    }

    // Create backup of current config before restoring
    await createBackupInternal();

    // Update the main config with backup data
    const restoredConfig = await SiteConfig.findOneAndUpdate(
      { key: 'all' },
      {
        config: backup.config,
        version: backup.version + 1,
        isActive: true
      },
      { new: true, upsert: true }
    );

    res.status(200).json({
      success: true,
      data: {
        config: restoredConfig.config,
        version: restoredConfig.version,
        restoredFrom: backupKey,
        timestamp: restoredConfig.updatedAt
      },
      message: 'Configuration restored successfully'
    });
  } catch (error) {
    console.error('Error restoring from backup:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Internal function to create backup
const createBackupInternal = async () => {
  const currentConfig = await SiteConfig.findOne({ key: 'all', isActive: true });
  if (currentConfig) {
    const backupKey = `backup_${Date.now()}`;
    const backup = new SiteConfig({
      key: backupKey,
      config: currentConfig.config,
      version: currentConfig.version,
      isActive: false
    });
    await backup.save();
    return backup;
  }
  return null;
};

// Pure validation core shared by the manual validate endpoint AND the upsert
// write path. Extracted 2026-12-23: the validator historically ran only when an
// operator manually invoked /validate — the write path accepted arbitrary
// shapes, so a malformed write (wrong key names, mistyped values) silently
// entered the config and broke storefront rendering. Returns { errors, warnings }.
const validateConfigPayload = (config) => {
  const errors = [];
  const warnings = [];

  // Validate branding section
  if (config.branding) {
    if (config.branding.colors) {
      const colorFields = ['primary', 'secondary', 'accent', 'neutral'];
      colorFields.forEach(field => {
        if (config.branding.colors[field] && !isValidHexColor(config.branding.colors[field])) {
          errors.push(`Invalid hex color for branding.colors.${field}: ${config.branding.colors[field]}`);
        }
      });
    }

    if (config.branding.logo) {
      if (!config.branding.logo.light || !config.branding.logo.dark) {
        warnings.push('Both light and dark logo variants should be provided');
      }
    }
  }

  // Validate navigation section
  if (config.navigation) {
    if (config.navigation.mainMenu && Array.isArray(config.navigation.mainMenu)) {
      config.navigation.mainMenu.forEach((item, index) => {
        if (!item.name || !item.link) {
          errors.push(`Navigation menu item ${index + 1} must have both name and link`);
        }
      });
    }
  }

  // Validate hero section
  if (config.hero && config.hero.slides) {
    if (!Array.isArray(config.hero.slides) || config.hero.slides.length === 0) {
      warnings.push('Hero section should have at least one slide');
    } else {
      config.hero.slides.forEach((slide, index) => {
        if (!slide.heading || !slide.subheading || !slide.image) {
          errors.push(`Hero slide ${index + 1} must have heading, subheading, and image`);
        }
      });
    }
  }

  // Validate announcement bar
  if (config.announcementbar) {
    if (config.announcementbar.backgroundColor && !isValidHexColor(config.announcementbar.backgroundColor)) {
      errors.push(`Invalid hex color for announcement bar background: ${config.announcementbar.backgroundColor}`);
    }
    if (config.announcementbar.textColor && !isValidHexColor(config.announcementbar.textColor)) {
      errors.push(`Invalid hex color for announcement bar text: ${config.announcementbar.textColor}`);
    }
  }


  return { errors, warnings };
};

// @desc    Validate site configuration data
// @route   POST /api/siteconfig/validate
// @access  Private (Admin only)
const validateSiteConfig = async (req, res) => {
  try {
    const { config } = req.body;

    if (!config) {
      return res.status(400).json({
        success: false,
        message: 'Configuration data is required'
      });
    }

    const { errors, warnings } = validateConfigPayload(config);

    const isValid = errors.length === 0;

    res.status(200).json({
      success: true,
      data: {
        isValid,
        errors,
        warnings,
        errorCount: errors.length,
        warningCount: warnings.length
      },
      message: isValid ? 'Configuration is valid' : 'Configuration has validation errors'
    });
  } catch (error) {
    console.error('Error validating site configuration:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Helper function to validate hex colors
const isValidHexColor = (color) => {
  return /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/.test(color);
};

// @desc    Get configuration history/versions
// @route   GET /api/siteconfig/history
// @access  Private (Admin only)
const getConfigHistory = async (req, res) => {
  try {
    const { limit = 10 } = req.query;

    const history = await SiteConfig.find({
      $or: [
        { key: 'all' },
        { key: { $regex: /^backup_/ } }
      ]
    })
    .select('key version createdAt updatedAt isActive')
    .sort({ updatedAt: -1 })
    .limit(parseInt(limit));

    const formattedHistory = history.map(item => ({
      id: item._id,
      key: item.key,
      version: item.version,
      type: item.key === 'all' ? 'current' : 'backup',
      isActive: item.isActive,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      timestamp: item.updatedAt.toISOString()
    }));

    res.status(200).json({
      success: true,
      data: formattedHistory,
      count: formattedHistory.length
    });
  } catch (error) {
    console.error('Error fetching configuration history:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

module.exports = {
  getSiteConfig,
  upsertSiteConfig,
  deleteSiteConfig,
  createBackup,
  getBackups,
  restoreFromBackup,
  validateSiteConfig,
  getConfigHistory
};
