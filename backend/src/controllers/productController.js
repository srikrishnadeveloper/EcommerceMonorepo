const Product = require('../models/Product');
const Category = require('../models/Category');
const escapeRegExp = require('../utils/escapeRegExp');
const mongoose = require('mongoose');

const parsePositivePage = (value) => Math.max(1, Number.parseInt(value, 10) || 1);
const parseBoundedLimit = (value, fallback = 10, max = 50) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));
const isStringValue = (value, maxLength = 1000) => value === undefined || (typeof value === 'string' && value.length <= maxLength);
const SAFE_PRODUCT_SORT_FIELDS = new Set(['createdAt', 'updatedAt', 'price', 'rating', 'reviews', 'name']);

const getActiveCategoryIds = async () => {
  const activeCategories = await Category.find({ status: 'active' }).select('_id');
  return activeCategories.map(cat => cat._id);
};

// Admin write APIs historically accepted exact category names, while public
// category resources expose slugs. Preserve exact-name precedence for backward
// compatibility, then fall back to slug so either public identifier is honest.
const findCategoryByNameOrSlug = async (category) => {
  const byName = await Category.findOne({ name: category });
  if (byName) return byName;
  return Category.findOne({ slug: category });
};

// @desc    Get all products with optional filtering and pagination
// @route   GET /api/products
// @access  Public
const getAllProducts = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 10,
      category,
      hotDeal,
      featured,
      bestseller,
      inStock,
      minPrice,
      maxPrice,
      minRating,
      maxRating,
      colors,
      sizes,
      tags,
      sort = 'createdAt',
      order = 'desc',
      search,
      admin = 'false' // Admin flag to include products from disabled categories
    } = req.query;

    if (!isStringValue(category, 100) || (category && !mongoose.Types.ObjectId.isValid(category)) ||
        !isStringValue(colors, 1000) || !isStringValue(sizes, 1000) ||
        !isStringValue(tags, 1000) || !isStringValue(search, 300) || typeof sort !== 'string' || typeof order !== 'string' ||
        (minPrice !== undefined && !Number.isFinite(Number(minPrice))) ||
        (maxPrice !== undefined && !Number.isFinite(Number(maxPrice))) ||
        (minRating !== undefined && !Number.isFinite(Number(minRating))) ||
        (maxRating !== undefined && !Number.isFinite(Number(maxRating)))) {
      return res.status(400).json({ success: false, message: 'Invalid product filter input' });
    }

    const pageNumber = parsePositivePage(page);
    const pageSize = parseBoundedLimit(limit, 10, 50);
    const adminView = admin === 'true' && !!req.admin;

    // Build filter query
    const filter = {};

    // For public access, only show products from active categories
    if (!adminView) {
      const activeCategories = await Category.find({ status: 'active' }).select('_id');
      const activeCategoryIds = activeCategories.map(cat => cat._id);
      filter.categoryId = { $in: activeCategoryIds };
    }

    if (category) {
      if (adminView) {
        filter.categoryId = category;
      } else {
        // Verify the category is active for public access
        const categoryDoc = await Category.findById(category);
        if (!categoryDoc || categoryDoc.status !== 'active') {
          return res.status(404).json({
            success: false,
            message: 'Category not found or not available'
          });
        }
        filter.categoryId = category;
      }
    }

    if (hotDeal === 'true') filter.hotDeal = true;
    if (featured === 'true') filter.featured = true;
    if (bestseller === 'true') filter.bestseller = true;
    if (inStock === 'true') filter.inStock = true;

    // Price range filter
    if (minPrice || maxPrice) {
      filter.price = {};
      if (minPrice) filter.price.$gte = parseFloat(minPrice);
      if (maxPrice) filter.price.$lte = parseFloat(maxPrice);
    }

    // Rating range filter
    if (minRating || maxRating) {
      filter.rating = {};
      if (minRating) filter.rating.$gte = parseFloat(minRating);
      if (maxRating) filter.rating.$lte = parseFloat(maxRating);
    }

    // Color filter (comma-separated)
    if (colors) {
      const colorArray = colors.split(',').map(c => c.trim().toLowerCase());
      filter['colors.name'] = { $in: colorArray.map(c => new RegExp(escapeRegExp(c), 'i')) };
    }

    // Size filter (comma-separated)
    if (sizes) {
      const sizeArray = sizes.split(',').map(s => s.trim());
      filter['sizes.name'] = { $in: sizeArray.map(size => new RegExp(`^${escapeRegExp(size)}$`, 'i')) };
    }

    // Tags filter (comma-separated)
    if (tags) {
      const tagArray = tags.split(',').map(t => t.trim().toLowerCase());
      filter.tags = { $in: tagArray.map(t => new RegExp(escapeRegExp(t), 'i')) };
    }

    // Text search, tokenized: shoppers type "roasted cashew" and expect it to
    // match "Cashew — Roasted" even though the words are neither contiguous
    // nor in order. Each whitespace-separated token must match at least one
    // field (AND across tokens, OR across fields); the full untokenized string
    // is also accepted as a contiguous phrase so exact-phrase intent keeps
    // working. Tokens are regex-escaped individually.
    if (search) {
      const fields = ['name', 'description', 'category', 'tags'];
      const tokens = search.trim().split(/\s+/).filter(Boolean).slice(0, 8);
      const perToken = tokens.map((token) => {
        const tokenRegex = new RegExp(escapeRegExp(token), 'i');
        return { $or: fields.map((field) => ({ [field]: tokenRegex })) };
      });
      const phraseRegex = new RegExp(escapeRegExp(search.trim()), 'i');
      filter.$and = filter.$and || [];
      filter.$and.push({
        $or: [
          { $and: perToken },
          ...fields.map((field) => ({ [field]: phraseRegex })),
        ],
      });
    }

    // Build sort object
    const sortObj = {};
    // Support multiple sort options
    switch (sort) {
      case 'price_asc':
        sortObj.price = 1;
        break;
      case 'price_desc':
        sortObj.price = -1;
        break;
      case 'rating':
        sortObj.rating = -1;
        sortObj.reviews = -1;
        break;
      case 'newest':
        sortObj.createdAt = -1;
        break;
      case 'name_asc':
        sortObj.name = 1;
        break;
      case 'name_desc':
        sortObj.name = -1;
        break;
      case 'popular':
        sortObj.reviews = -1;
        sortObj.rating = -1;
        break;
      default:
        sortObj[SAFE_PRODUCT_SORT_FIELDS.has(sort) ? sort : 'createdAt'] = order === 'desc' ? -1 : 1;
    }

    // Calculate pagination
    const skip = (pageNumber - 1) * pageSize;

    // Relevance ordering for active searches. Without this, matching products
    // come back in createdAt order — searching "almond" ranked a mixed-fruits
    // bundle (description match) above every almond-named product. Name hits
    // outrank category/tag hits, which outrank description-only hits; a
    // contiguous phrase hit in the name is the strongest signal. Scored in JS
    // because the catalog is small (hundreds at most) and MongoDB-version
    // independent — regex scoring in aggregation needs 4.4+ semantics we can't
    // guarantee on every deployment target. Cap the scoring scan so a
    // pathological match-everything query can't drag unbounded work into memory.
    const explicitNonRelevanceSort = req.query.sort && req.query.sort !== 'relevance';
    let products;
    let total;
    if (search && !explicitNonRelevanceSort) {
      const SCORE_SCAN_CAP = 500;
      const tokens = search.trim().split(/\s+/).filter(Boolean).slice(0, 8).map((t) => t.toLowerCase());
      const phrase = search.trim().toLowerCase();
      const candidates = await Product.find(filter).limit(SCORE_SCAN_CAP).lean();
      const scoreOf = (p) => {
        const name = (p.name || '').toLowerCase();
        const desc = (p.description || '').toLowerCase();
        const cat = (p.category || '').toLowerCase();
        const tags = (Array.isArray(p.tags) ? p.tags.join(' ') : '').toLowerCase();
        let score = 0;
        if (phrase && name.includes(phrase)) score += 10;
        for (const token of tokens) {
          if (name.includes(token)) score += 4;
          else if (cat.includes(token)) score += 2;
          else if (tags.includes(token)) score += 2;
          else if (desc.includes(token)) score += 1;
        }
        return score;
      };
      const scored = candidates
        .map((p) => ({ p, score: scoreOf(p) }))
        .sort((a, b) => b.score - a.score || String(a.p._id).localeCompare(String(b.p._id)));
      total = await Product.countDocuments(filter);
      products = scored.slice(skip, skip + pageSize).map((r) => r.p);
    } else {
      // Execute query with pagination
      products = await Product.find(filter)
        .sort(sortObj)
        .skip(skip)
        .limit(pageSize);

      // Get total count for pagination
      total = await Product.countDocuments(filter);
    }
    const totalPages = Math.ceil(total / pageSize);

    // Get price range for filters
    const priceStats = await Product.aggregate([
      { $match: !adminView ? { categoryId: { $in: filter.categoryId?.$in || [] } } : {} },
      {
        $group: {
          _id: null,
          minPrice: { $min: '$price' },
          maxPrice: { $max: '$price' }
        }
      }
    ]);

    // Admin view enriches each product with its pending back-in-stock signup
    // count — the demand signal is half the value of the feature and invisible
    // to the owner otherwise. One aggregation for the page, no per-doc queries.
    let enrichedProducts = products;
    if (adminView && products.length > 0) {
      const BackInStockSubscription = require('../models/BackInStockSubscription');
      const counts = await BackInStockSubscription.aggregate([
        { $match: { product: { $in: products.map((p) => p._id) }, notifiedAt: null } },
        { $group: { _id: '$product', count: { $sum: 1 } } },
      ]);
      const countMap = new Map(counts.map((c) => [c._id.toString(), c.count]));
      enrichedProducts = products.map((p) => {
        const obj = typeof p.toObject === 'function' ? p.toObject() : { ...p };
        obj.backInStockSignups = countMap.get(p._id.toString()) || 0;
        return obj;
      });
    }

    res.json({
      success: true,
      data: enrichedProducts,
      pagination: {
        currentPage: pageNumber,
        totalPages,
        totalProducts: total,
        hasNextPage: pageNumber < totalPages,
        hasPrevPage: pageNumber > 1
      },
      filters: {
        priceRange: priceStats[0] || { minPrice: 0, maxPrice: 1000 }
      }
    });
  } catch (error) {
    console.error('Error fetching products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching products'
    });
  }
};

// @desc    Get single product by ID
// @route   GET /api/products/:id
// @access  Public
const getProductById = async (req, res) => {
  try {
    const { admin = 'false' } = req.query;
    const adminView = admin === 'true' && !!req.admin;

    // Slug-or-id resolution: storefront links use SEO slugs, but existing
    // bookmarks, the admin panel, and the sitemap transition period all carry
    // raw ids — both must resolve forever.
    const idOrSlug = req.params.id;
    const product = /^[0-9a-fA-F]{24}$/.test(idOrSlug)
      ? await Product.findById(idOrSlug)
      : await Product.findOne({ slug: idOrSlug });

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // For public access, check if the product's category is active
    if (!adminView) {
      const category = await Category.findById(product.categoryId);
      if (!category || category.status !== 'active') {
        return res.status(404).json({
          success: false,
          message: 'Product not available'
        });
      }
    }

    res.json({
      success: true,
      data: product
    });
  } catch (error) {
    console.error('Error fetching product:', error);

    // Handle invalid ObjectId
    if (error.name === 'CastError') {
      return res.status(400).json({
        success: false,
        message: 'Invalid product ID'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Error fetching product'
    });
  }
};

// @desc    Get products by category
// @route   GET /api/products/category/:categoryId
// @access  Public
const getProductsByCategory = async (req, res) => {
  try {
    const { categoryId } = req.params;
    const { page = 1, limit = 10, sort = 'createdAt', order = 'desc' } = req.query;

    if (typeof sort !== 'string' || typeof order !== 'string') {
      return res.status(400).json({ success: false, message: 'Invalid product sort input' });
    }
    const pageNumber = parsePositivePage(page);
    const pageSize = parseBoundedLimit(limit, 10, 50);

    if (!mongoose.Types.ObjectId.isValid(categoryId)) {
      return res.status(400).json({ success: false, message: 'Invalid category ID' });
    }

    const category = await Category.findById(categoryId);
    if (!category || category.status !== 'active') {
      return res.status(404).json({
        success: false,
        message: 'Category not found or not available'
      });
    }

    // Build sort object
    const sortObj = {};
    sortObj[SAFE_PRODUCT_SORT_FIELDS.has(sort) ? sort : 'createdAt'] = order === 'desc' ? -1 : 1;

    // Calculate pagination
    const skip = (pageNumber - 1) * pageSize;

    // Find products by category
    const products = await Product.find({ categoryId, inStock: true })
      .sort(sortObj)
      .skip(skip)
      .limit(pageSize);

    // Get total count for pagination
    const total = await Product.countDocuments({ categoryId, inStock: true });
    const totalPages = Math.ceil(total / pageSize);

    res.json({
      success: true,
      data: products,
      pagination: {
        currentPage: pageNumber,
        totalPages,
        totalProducts: total,
        hasNextPage: pageNumber < totalPages,
        hasPrevPage: pageNumber > 1
      }
    });
  } catch (error) {
    console.error('Error fetching products by category:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching products by category'
    });
  }
};

// @desc    Get hot deal products
// @route   GET /api/products/hotdeals
// @access  Public
const getHotDealProducts = async (req, res) => {
  try {
    const { limit = 8 } = req.query;
    const activeCategoryIds = await getActiveCategoryIds();

    const products = await Product.find({ hotDeal: true, inStock: true, categoryId: { $in: activeCategoryIds } })
      .sort({ createdAt: -1 })
      .limit(parseBoundedLimit(limit, 8, 20));

    res.json({
      success: true,
      data: products,
      count: products.length
    });
  } catch (error) {
    console.error('Error fetching hot deal products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching hot deal products'
    });
  }
};

// @desc    Get bestseller products
// @route   GET /api/products/bestsellers
// @access  Public
const getBestsellerProducts = async (req, res) => {
  try {
    const { limit = 8 } = req.query;
    const activeCategoryIds = await getActiveCategoryIds();

    const products = await Product.find({ bestseller: true, inStock: true, categoryId: { $in: activeCategoryIds } })
      .sort({ rating: -1, reviews: -1 })
      .limit(parseBoundedLimit(limit, 8, 20));

    res.json({
      success: true,
      data: products,
      count: products.length
    });
  } catch (error) {
    console.error('Error fetching bestseller products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching bestseller products'
    });
  }
};

// @desc    Get featured products
// @route   GET /api/products/featured
// @access  Public
const getFeaturedProducts = async (req, res) => {
  try {
    const { limit = 8 } = req.query;
    const activeCategoryIds = await getActiveCategoryIds();

    const products = await Product.find({ featured: true, inStock: true, categoryId: { $in: activeCategoryIds } })
      .sort({ rating: -1, reviews: -1 })
      .limit(parseBoundedLimit(limit, 8, 20));

    res.json({
      success: true,
      data: products,
      count: products.length
    });
  } catch (error) {
    console.error('Error fetching featured products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching featured products'
    });
  }
};

// @desc    Search products
// @route   GET /api/products/search
// @access  Public
const searchProducts = async (req, res) => {
  try {
    const { q, page = 1, limit = 10 } = req.query;

    if (typeof q !== 'string' || q.trim().length === 0 || q.length > 300) {
      return res.status(400).json({
        success: false,
        message: 'A valid search query is required'
      });
    }

    const pageNumber = parsePositivePage(page);
    const pageSize = parseBoundedLimit(limit, 10, 50);

    // Calculate pagination
    const skip = (pageNumber - 1) * pageSize;

    // Get active categories for filtering
    const activeCategories = await Category.find({ status: 'active' }).select('_id');
    const activeCategoryIds = activeCategories.map(cat => cat._id);

    // Use regex for flexible partial matching
    const searchRegex = new RegExp(escapeRegExp(q), 'i');
    const searchFilter = {
      $or: [
        { name: searchRegex },
        { description: searchRegex },
        { category: searchRegex },
        { tags: searchRegex }
      ],
      categoryId: { $in: activeCategoryIds }
    };

    // Search products using regex (more flexible than $text)
    const products = await Product.find(searchFilter)
      .sort({ hotDeal: -1, bestseller: -1, rating: -1 })
      .skip(skip)
      .limit(pageSize);

    // Get total count for pagination
    const total = await Product.countDocuments(searchFilter);
    const totalPages = Math.ceil(total / pageSize);

    res.json({
      success: true,
      data: products,
      pagination: {
        currentPage: pageNumber,
        totalPages,
        totalProducts: total,
        hasNextPage: pageNumber < totalPages,
        hasPrevPage: pageNumber > 1
      },
      searchQuery: q
    });
  } catch (error) {
    console.error('Error searching products:', error);
    res.status(500).json({
      success: false,
      message: 'Error searching products'
    });
  }
};

// @desc    Get product statistics
// @route   GET /api/products/stats
// @access  Public
const getProductStats = async (req, res) => {
  try {
    const totalProducts = await Product.countDocuments();
    const hotDealProducts = await Product.countDocuments({ hotDeal: true });
    const bestsellerProducts = await Product.countDocuments({ bestseller: true });
    const inStockProducts = await Product.countDocuments({ inStock: true });

    // Low/out-of-stock counts with variant awareness: the admin analytics
    // read lowStockCount/outOfStockCount, which this endpoint never emitted —
    // the console showed zero low-stock products forever, the same silent-zero
    // class as the dead customer analytics. A variant product counts as low
    // when ANY active variant is at/below its threshold, because that is the
    // constraint customers actually hit; base-only for non-variant products.
    const { computeInventoryHealth } = require('../utils/inventoryHealth');
    const { lowStockCount, outOfStockCount } = await computeInventoryHealth(Product);

    res.json({
      success: true,
      data: {
        totalProducts,
        hotDealProducts,
        bestsellerProducts,
        inStockProducts,
        lowStockCount,
        outOfStockCount
      }
    });
  } catch (error) {
    console.error('Error fetching product stats:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching product statistics'
    });
  }
};

// @desc    Get related products for a specific product
// @route   GET /api/products/:id/related
// @access  Public
const getRelatedProducts = async (req, res) => {
  try {
    const { id } = req.params;
    const { limit = 4 } = req.query;

    // Get the current product to find its category
    const currentProduct = await Product.findById(id);
    
    if (!currentProduct) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    const currentCategory = await Category.findById(currentProduct.categoryId);
    if (!currentCategory || currentCategory.status !== 'active') {
      return res.status(404).json({
        success: false,
        message: 'Product not available'
      });
    }

    // Find related products from the same category, excluding the current product
    const relatedProducts = await Product.find({
      categoryId: currentProduct.categoryId,
      _id: { $ne: id } // Exclude current product
    })
    .limit(parseBoundedLimit(limit, 4, 12))
    .sort({ hotDeal: -1, bestseller: -1, createdAt: -1 }); // Prioritize hot deal and bestseller products

    res.json({
      success: true,
      data: relatedProducts
    });
  } catch (error) {
    console.error('Error fetching related products:', error);
    res.status(500).json({
      success: false,
      message: 'Error fetching related products'
    });
  }
};

// @desc    Create a new product
// @route   POST /api/products
// @access  Private (Admin only)
const createProduct = async (req, res) => {
  try {
    const { categoryId, category, ...productData } = req.body;
    // Same fabrication guard as update: ratings derive from reviews only.
    delete productData.rating;
    delete productData.reviews;
    delete productData.numReviews;

    // Validate category exists and is active
    if (categoryId) {
      const categoryExists = await Category.findById(categoryId);
      if (!categoryExists) {
        return res.status(400).json({
          success: false,
          message: 'Invalid category ID'
        });
      }

      // Update category name to match the category document
      productData.category = categoryExists.name;
      productData.categoryId = categoryId;
    } else if (category) {
      // If only a category identifier is provided, accept exact name first
      // and public slug second; store the canonical name either way.
      const categoryDoc = await findCategoryByNameOrSlug(category);
      if (!categoryDoc) {
        return res.status(400).json({
          success: false,
          message: 'Category not found. Please create the category first.'
        });
      }

      productData.category = categoryDoc.name;
      productData.categoryId = categoryDoc._id;
    } else {
      return res.status(400).json({
        success: false,
        message: 'Category is required'
      });
    }

    const product = new Product(productData);
    const savedProduct = await product.save();

    // Update category product count
    await Category.findByIdAndUpdate(
      productData.categoryId,
      { $inc: { productCount: 1 } }
    );

    res.status(201).json({
      success: true,
      data: savedProduct,
      message: 'Product created successfully'
    });
  } catch (error) {
    console.error('Error creating product:', error);
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors || {}).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation Error',
        errors: messages
      });
    }
    res.status(500).json({
      success: false,
      message: 'Error creating product'
    });
  }
};

// @desc    Update a product
// @route   PUT /api/products/:id
// @access  Private (Admin only)
const updateProduct = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID' });
    }
    const existingProduct = await Product.findById(req.params.id);
    if (!existingProduct) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    const { categoryId, category, ...updateData } = req.body;
    // Rating and review-count are computed exclusively by the review
    // lifecycle hooks — accepting them through the API lets anyone with admin
    // access fabricate social proof the storefront displays as organic
    // (verified live 2026-12-23: free-text editable in the product form).
    delete updateData.rating;
    delete updateData.reviews;
    delete updateData.numReviews;
    const oldCategoryId = existingProduct.categoryId || null;

    // Handle category updates
    if (categoryId) {
      const categoryExists = await Category.findById(categoryId);
      if (!categoryExists) {
        return res.status(400).json({
          success: false,
          message: 'Invalid category ID'
        });
      }

      updateData.category = categoryExists.name;
      updateData.categoryId = categoryId;
    } else if (category) {
      const categoryDoc = await findCategoryByNameOrSlug(category);
      if (!categoryDoc) {
        return res.status(400).json({
          success: false,
          message: 'Category not found. Please create the category first.'
        });
      }

      updateData.category = categoryDoc.name;
      updateData.categoryId = categoryDoc._id;
    }

    // Reservation preservation: variant writes describe desired stock levels,
    // never reservation state — a wholesale replace would wipe the reservedQuantity
    // of units held by UPI-pending orders (oversell). Carry forward the server's
    // per-variant reservation truth regardless of what the client sends.
    if (Array.isArray(updateData.variants)) {
      const colorName = (c) => ((c && c.name) || (typeof c === 'string' ? c : '') || '').trim().toLowerCase();
      const vKey = (v) => `${(v.size || '').trim().toLowerCase()}|${colorName(v.color)}`;
      const priorByKey = new Map((existingProduct.variants || []).map((v) => [vKey(v), v]));
      updateData.variants = updateData.variants.map((v) => {
        const prior = priorByKey.get(vKey(v));
        const carried = { ...v };
        carried.reservedQuantity = prior ? Number(prior.reservedQuantity || 0) : 0;
        if (prior && prior.sku && !carried.sku) carried.sku = prior.sku;
        // Preserve the subdocument identity itself: in-flight UPI-pending orders
        // reference variants by _id — regenerating ids on every edit would orphan
        // their reservations (stock locked forever or never consumed at fulfillment).
        if (prior && prior._id && !carried._id) carried._id = prior._id;
        return carried;
      });
    }

    // Mirror the model's pre-save derivation — findByIdAndUpdate bypasses
    // save hooks, so the boolean projection must be derived here or zeroing
    // stock through the edit form leaves the product falsely listed.
    if (updateData.stockQuantity !== undefined || updateData.variants !== undefined
        || updateData.trackInventory !== undefined) {
      // Derivation must mirror the model hook's full semantics (variant-aware,
      // untracked-inventory-aware) against the MERGED document state — the
      // update payload alone rarely carries every input.
      const merged = { ...existingProduct.toObject(), ...updateData };
      if (merged.trackInventory === false) {
        updateData.inStock = true;
      } else if (merged.hasVariants && Array.isArray(merged.variants) && merged.variants.length > 0) {
        updateData.inStock = merged.variants.some((v) => v && v.inStock !== false &&
          Math.max(0, Number(v.stockQuantity || 0) - Number(v.reservedQuantity || 0)) > 0);
      } else {
        updateData.inStock = Math.max(0, Number(merged.stockQuantity || 0) - Number(merged.reservedQuantity || 0)) > 0;
      }
    }

    const product = await Product.findByIdAndUpdate(
      req.params.id,
      updateData,
      { new: true, runValidators: true }
    );

    // Admin restock is the primary path that makes a sold-out product
    // available again — fire pending restock signups when available stock
    // moved from zero to positive. Fire-and-forget: notification must never
    // fail the product update itself.
    // Fire when availability transitioned false→true on ANY inventory-carrying
    // update. The previous gate keyed on top-level stockQuantity being present
    // in the payload — but variant products are restocked by editing the
    // variants array, so admin variant restocks never even evaluated the
    // trigger and their subscribers were never notified.
    if (product && (updateData.stockQuantity !== undefined || Array.isArray(updateData.variants))) {
      const derive = require('../models/Product').deriveInStock;
      const wasAvailable = existingProduct.inStock && typeof derive === 'function'
        ? derive(existingProduct)
        : false;
      const isAvailable = product.inStock && typeof derive === 'function'
        ? derive(product)
        : false;
      if (!wasAvailable && isAvailable) {
        const { notifyBackInStock } = require('../utils/backInStock');
        notifyBackInStock(product).catch(() => {});
      }
    }

    // Price decrease triggers wishlist price-drop alerts — wishlist
    // membership is the opt-in. Fire-and-forget like the restock trigger.
    // Price-drop detection must compare the price shoppers actually pay. For
    // variant products that is the cheapest variant — the top-level price is
    // a display fallback. The previous trigger compared top-level price only,
    // so dropping every variant's price through the admin editor (the normal
    // way variant products get cheaper) never notified a single wisher.
    const minSellablePrice = (doc) => {
      if (!doc) return Infinity;
      const variantPrices = Array.isArray(doc.variants) && doc.variants.length
        ? doc.variants.map((v) => Number(v?.price)).filter((n) => Number.isFinite(n) && n >= 0)
        : [];
      if (doc.hasVariants && variantPrices.length) return Math.min(...variantPrices);
      const top = Number(doc.price);
      return Number.isFinite(top) ? top : Infinity;
    };
    const oldMinPrice = minSellablePrice(existingProduct);
    const newMinPrice = minSellablePrice(product);
    if (product && (updateData.price !== undefined || Array.isArray(updateData.variants)) && newMinPrice < oldMinPrice) {
      const { notifyPriceDrop } = require('../utils/priceDropAlerts');
      notifyPriceDrop(product, oldMinPrice, newMinPrice).catch(() => {});
    }

    // Update category product counts if category changed
    const oldCategoryIdStr = oldCategoryId ? oldCategoryId.toString() : null;
    const newCategoryIdStr = updateData.categoryId ? updateData.categoryId.toString() : null;

    if (newCategoryIdStr && oldCategoryIdStr !== newCategoryIdStr) {
      // Decrease count for old category (if present)
      if (oldCategoryIdStr) {
        await Category.findByIdAndUpdate(
          oldCategoryIdStr,
          { $inc: { productCount: -1 } }
        );
      }

      // Increase count for new category
      await Category.findByIdAndUpdate(
        newCategoryIdStr,
        { $inc: { productCount: 1 } }
      );
    }

    res.json({
      success: true,
      data: product,
      message: 'Product updated successfully'
    });
  } catch (error) {
    console.error('Error updating product:', error);
    if (error.name === 'ValidationError') {
      const messages = Object.values(error.errors || {}).map(err => err.message);
      return res.status(400).json({
        success: false,
        message: 'Validation Error',
        errors: messages
      });
    }
    res.status(500).json({
      success: false,
      message: 'Error updating product'
    });
  }
};

// @desc    Delete a product
// @route   DELETE /api/products/:id
// @access  Private (Admin only)
const deleteProduct = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID' });
    }
    const product = await Product.findById(req.params.id);

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    const categoryId = product.categoryId;

    // Delete the product
    await Product.findByIdAndDelete(req.params.id);

    // Update category product count
    if (categoryId) {
      await Category.findByIdAndUpdate(
        categoryId,
        { $inc: { productCount: -1 } }
      );
    }

    res.json({
      success: true,
      message: 'Product deleted successfully'
    });
  } catch (error) {
    console.error('Error deleting product:', error);
    res.status(500).json({
      success: false,
      message: 'Error deleting product'
    });
  }
};

// @desc    Update product status (featured, bestseller, inStock)
// @route   PATCH /api/products/:id/status
// @access  Private (Admin only)
const updateProductStatus = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid product ID' });
    }

    const { hotDeal, bestseller, featured, inStock } = req.body;
    const updateFields = {};

    if (hotDeal !== undefined) updateFields.hotDeal = hotDeal;
    if (bestseller !== undefined) updateFields.bestseller = bestseller;
    if (featured !== undefined) updateFields.featured = featured;
    if (inStock !== undefined) updateFields.inStock = inStock;

    const product = await Product.findByIdAndUpdate(
      req.params.id,
      updateFields,
      { new: true }
    );

    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    res.json({
      success: true,
      data: product,
      message: 'Product status updated successfully'
    });
  } catch (error) {
    console.error('Error updating product status:', error);
    res.status(500).json({
      success: false,
      message: 'Error updating product status'
    });
  }
};

module.exports = {
  getAllProducts,
  getProductById,
  getProductsByCategory,
  getHotDealProducts,
  getBestsellerProducts,
  getFeaturedProducts,
  searchProducts,
  getProductStats,
  getRelatedProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  updateProductStatus,
  _findCategoryByNameOrSlug: findCategoryByNameOrSlug
};
