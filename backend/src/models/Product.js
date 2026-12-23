const mongoose = require('mongoose');
const { Schema } = mongoose;

// Product Schema definition based on products.json structure
const productSchema = new Schema({
  // Basic product information
  name: {
    type: String,
    required: true,
    trim: true
  },
  slug: {
    type: String,
    trim: true,
    lowercase: true,
    index: true
  },
  price: {
    type: Number,
    required: true,
    min: 0
  },
  originalPrice: {
    type: Number,
    min: 0
  },
  description: {
    type: String,
    required: true
  },
  
  // Category information
  category: {
    type: String,
    required: true
  },
  categoryId: {
    type: Schema.Types.ObjectId,
    ref: 'Category',
    required: true
  },
  
  // Images - array of file paths for product images (default/gallery images)
  images: [{
    type: String,
    required: true
  }],
  
  // Color options with images (for color-specific product images like Amazon/Flipkart)
  colors: [{
    name: {
      type: String,
      required: true
    },
    value: {
      type: String,
      required: true
    },
    images: [{
      type: String
    }] // Array of image URLs for this color variant
  }],
  
  // Size options with prices
  sizes: [{
    name: {
      type: String,
      required: true
    },
    price: {
      type: Number,
      default: 0
    }
  }],
  
  // Inventory and ratings
  inStock: {
    type: Boolean,
    default: true
  },
  stockQuantity: {
    type: Number,
    min: 0,
    default: 0
  },
  reservedQuantity: {
    type: Number,
    min: 0,
    default: 0
  },
  lowStockThreshold: {
    type: Number,
    min: 0,
    default: 5
  },
  lowStockAlertedAt: {
    type: Date,
    required: false
  },
  // Variant-level low-stock alert state: variant ids the merchant has already
  // been emailed about for the current low crossing. Product-level
  // lowStockAlertedAt cannot express per-variant crossings — a variant product
  // whose base counter never moves would alert once ever (or never).
  lowStockAlertedVariants: {
    type: [String],
    default: []
  },
  trackInventory: {
    type: Boolean,
    default: true
  },
  allowBackorder: {
    type: Boolean,
    default: false
  },
  rating: {
    type: Number,
    min: 0,
    max: 5,
    default: 0
  },
  reviews: {
    type: Number,
    min: 0,
    default: 0
  },
  
  // Technical specifications
  specifications: {
    type: Schema.Types.Mixed,
    default: {}
  },
  
  // Product Variants - for size/color combinations with separate stock
  variants: [{
    sku: {
      type: String,
      trim: true
    },
    size: {
      type: String,
      trim: true
    },
    color: {
      name: {
        type: String,
        trim: true
      },
      value: {
        type: String,
        trim: true
      }
    },
    price: {
      type: Number,
      min: 0
    },
    originalPrice: {
      type: Number,
      min: 0
    },
    stockQuantity: {
      type: Number,
      min: 0,
      default: 0
    },
    reservedQuantity: {
      type: Number,
      min: 0,
      default: 0
    },
    inStock: {
      type: Boolean,
      default: true
    },
    images: [{
      type: String
    }],
    isActive: {
      type: Boolean,
      default: true
    }
  }],
  
  // Whether to use variant-based inventory or single product inventory
  hasVariants: {
    type: Boolean,
    default: false
  },
  
  // Searchable tags used by filtering, text search, and the admin catalog UI
  tags: {
    type: [String],
    default: [],
    validate: {
      validator: (tags) => Array.isArray(tags) && tags.length <= 20 && tags.every((tag) => typeof tag === 'string' && tag.length <= 50),
      message: 'Products support at most 20 tags of 50 characters each'
    }
  },

  // Marketing flags
  bestseller: {
    type: Boolean,
    default: false
  },
  hotDeal: {
    type: Boolean,
    default: false
  },
  featured: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true // Adds createdAt and updatedAt fields
});

// Add indexes for better query performance
productSchema.index({ name: 'text', description: 'text', category: 'text', tags: 'text' }); // Text search
productSchema.index({ categoryId: 1 }); // Category filtering
productSchema.index({ price: 1 }); // Price sorting
productSchema.index({ rating: -1 }); // Rating sorting
productSchema.index({ bestseller: 1 }); // Bestseller filtering
productSchema.index({ hotDeal: 1 }); // Hot Deal filtering
productSchema.index({ featured: 1 }); // Featured filtering
productSchema.index({ inStock: 1 }); // Stock filtering

// SEO-friendly URL slugs. Generated once at creation and deliberately NOT
// regenerated on rename — a slug is a URL contract: renaming must never
// break links that search engines or customers already hold. Collisions
// (two products with the same name) get a short uniqueness suffix.
function slugifyProductName(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

// Shared between the pre-save hook and the slug backfill — the backfill writes
// with updateOne (no validation round-trip), so they must use one generator
// or their outputs drift apart.
async function generateUniqueProductSlug(Model, id, name) {
  const base = slugifyProductName(name) || 'product';
  let candidate = base;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    const clash = await Model.findOne({ slug: candidate, _id: { $ne: id } }).lean();
    if (!clash) return candidate;
    candidate = `${base}-${Math.random().toString(36).slice(2, 7)}`;
  }
  return `${base}-${id.toString().slice(-6)}`;
}

// inStock is a derived projection of real sellability, not an independent
// truth — the admin UI exposes no manual inStock toggle, and category /
// hot-deal / bestseller listings plus the order-time purchase gate all read
// this boolean. The derivation mirrors the purchase gate's own semantics
// (utils/inventory.js): untracked-inventory products are always sellable
// (their stockQuantity is meaningless), variant products derive from
// variant-level stock (their top-level quantity is meaningless — CI verified
// a blanket top-level derivation makes fully-stocked variant products
// unpurchasable), and only simple tracked products derive from top-level
// stock. Restocks flip back true so re-added inventory is never invisible.
function deriveInStock(doc) {
  if (doc.trackInventory === false) return true;
  if (doc.hasVariants && Array.isArray(doc.variants) && doc.variants.length > 0) {
    return doc.variants.some((v) => v && v.inStock !== false &&
      Math.max(0, Number(v.stockQuantity || 0) - Number(v.reservedQuantity || 0)) > 0);
  }
  // Reserved units are not sellable: a product with stock 5 and 5 reserved
  // has zero purchasable units, and the purchase gate (which subtracts
  // reserved everywhere) would refuse it. The derivation must mirror the
  // gate exactly or listings promise availability checkout can't honor.
  return Math.max(0, Number(doc.stockQuantity || 0) - Number(doc.reservedQuantity || 0)) > 0;
}

productSchema.pre('save', async function() {
  if (this.slug || !this.name) return;
  this.slug = await generateUniqueProductSlug(this.constructor, this._id, this.name);
});

// inStock is a derived projection of stockQuantity, not an independent
// truth: the admin UI exposes no manual inStock toggle, and category /
// hot-deal / bestseller listings plus the order-time purchase gate all read
// this boolean. When the two desync (verified 2026-12-23: zeroing stock
// through the edit form left inStock=true), zero-stock products keep
// surfacing in storefront listings — an availability lie on the money path.
// Restocks must flip it back true so inventory the owner re-added is not
// invisible. Variant-level inStock is untouched — variants carry their own
// per-option stock semantics.
productSchema.pre('save', function() {
  this.inStock = deriveInStock(this);
});

// Exported so inventory-adjacent services (restock notifications, admin
// triggers) evaluate availability with the exact same semantics as the
// purchase gate instead of re-implementing (badly) a variant-blind copy.
productSchema.statics.deriveInStock = deriveInStock;

productSchema.statics.generateUniqueProductSlug = function(id, name) {
  return generateUniqueProductSlug(this, id, name);
};

// Virtual for calculating discount percentage
productSchema.virtual('discountPercentage').get(function() {
  if (this.originalPrice && this.originalPrice > this.price) {
    return Math.round(((this.originalPrice - this.price) / this.originalPrice) * 100);
  }
  return 0;
});

// Virtual for checking if product is on sale
productSchema.virtual('onSale').get(function() {
  return this.originalPrice && this.originalPrice > this.price;
});

// Ensure virtual fields are serialized
productSchema.set('toJSON', { virtuals: true });

// Static method to find products by category
productSchema.statics.findByCategory = function(categoryId) {
  return this.find({ categoryId, inStock: true });
};

// Static method to find hot deal products
productSchema.statics.findHotDeals = function() {
  return this.find({ hotDeal: true, inStock: true });
};

// Static method to find bestsellers
productSchema.statics.findBestsellers = function() {
  return this.find({ bestseller: true, inStock: true });
};

// Static method to search products
productSchema.statics.searchProducts = function(query) {
  return this.find({ 
    $text: { $search: query },
    inStock: true 
  });
};

// Instance method to format price
productSchema.methods.getFormattedPrice = function() {
  return `₹${this.price.toFixed(2)}`;
};

// Instance method to get primary image
productSchema.methods.getPrimaryImage = function() {
  return this.images && this.images.length > 0 ? this.images[0] : null;
};

// Instance method to check available quantity
productSchema.methods.getAvailableQuantity = function() {
  if (!this.trackInventory) return 999; // Unlimited if not tracking
  return Math.max(0, this.stockQuantity - this.reservedQuantity);
};

// Instance method to check if product is low stock
productSchema.methods.isLowStock = function() {
  if (!this.trackInventory) return false;
  return this.getAvailableQuantity() <= this.lowStockThreshold;
};

// Instance method to reserve inventory using one atomic conditional write.
// The availability predicate is evaluated by MongoDB in the same operation as
// the increment, so concurrent checkouts cannot both reserve the final unit.
productSchema.methods.reserveInventory = async function(quantity) {
  if (!this.trackInventory) return true;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const updated = await this.constructor.findOneAndUpdate({
    _id: this._id,
    trackInventory: true,
    $or: [
      { allowBackorder: true },
      {
        $expr: {
          $gte: [
            { $subtract: [{ $ifNull: ['$stockQuantity', 0] }, { $ifNull: ['$reservedQuantity', 0] }] },
            quantity,
          ],
        },
      },
    ],
  }, [
    {
      $set: {
        reservedQuantity: { $add: [{ $ifNull: ['$reservedQuantity', 0] }, quantity] },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            { $gt: [{ $subtract: [{ $ifNull: ['$stockQuantity', 0] }, '$reservedQuantity'] }, 0] },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) {
    const available = this.getAvailableQuantity();
    throw new Error(`Insufficient inventory. Available: ${available}, Requested: ${quantity}`);
  }

  this.stockQuantity = updated.stockQuantity;
  this.reservedQuantity = updated.reservedQuantity;
  this.inStock = updated.inStock;
  return true;
};

// Instance method to release reserved inventory atomically
productSchema.methods.releaseInventory = async function(quantity) {
  if (!this.trackInventory) return true;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id }, [
    {
      $set: {
        reservedQuantity: {
          $max: [0, { $subtract: [{ $ifNull: ['$reservedQuantity', 0] }, quantity] }],
        },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            { $gt: [{ $subtract: [{ $ifNull: ['$stockQuantity', 0] }, '$reservedQuantity'] }, 0] },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  this.stockQuantity = updated.stockQuantity;
  this.reservedQuantity = updated.reservedQuantity;
  this.inStock = updated.inStock;
  return true;
};

// Instance method to update stock after order fulfillment atomically
productSchema.methods.updateStock = async function(quantity) {
  if (!this.trackInventory) return true;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id }, [
    {
      $set: {
        stockQuantity: { $max: [0, { $subtract: [{ $ifNull: ['$stockQuantity', 0] }, quantity] }] },
        reservedQuantity: { $max: [0, { $subtract: [{ $ifNull: ['$reservedQuantity', 0] }, quantity] }] },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            { $gt: [{ $subtract: ['$stockQuantity', '$reservedQuantity'] }, 0] },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  this.stockQuantity = updated.stockQuantity;
  this.reservedQuantity = updated.reservedQuantity;
  this.inStock = updated.inStock;
  return true;
};

// Instance method to restock inventory atomically
productSchema.methods.restock = async function(quantity) {
  if (!this.trackInventory) return true;
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id }, [
    {
      $set: {
        stockQuantity: { $add: [{ $ifNull: ['$stockQuantity', 0] }, quantity] },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            { $gt: [{ $subtract: ['$stockQuantity', { $ifNull: ['$reservedQuantity', 0] }] }, 0] },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  this.stockQuantity = updated.stockQuantity;
  this.reservedQuantity = updated.reservedQuantity;
  this.inStock = updated.inStock;
  return true;
};

// Instance method to restock variant inventory atomically — approved returns
// put units back into sellable stock (consumed at fulfillment) without
// touching reservations.
productSchema.methods.restockVariantInventory = async function(variantId, quantity) {
  if (!this.hasVariants) return this.restock(quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const variantObjectId = typeof variantId === 'string' ? new mongoose.Types.ObjectId(variantId) : variantId;
  const variant = this.variants.id(variantObjectId);
  if (!variant) throw new Error('Variant not found');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id, hasVariants: true }, [
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      stockQuantity: { $add: [{ $ifNull: ['$$variant.stockQuantity', 0] }, quantity] },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  return true;
};

// Instance method to find variant by size and color
productSchema.methods.findVariant = function(size, colorName) {
  if (!this.hasVariants || !this.variants || this.variants.length === 0) {
    return null;
  }
  
  return this.variants.find(v => {
    const sizeMatch = !size || v.size === size;
    const colorMatch = !colorName || (v.color && v.color.name === colorName);
    return sizeMatch && colorMatch && v.isActive;
  });
};

// Instance method to get variant available quantity
productSchema.methods.getVariantAvailableQuantity = function(variantId) {
  if (!this.hasVariants || !this.variants) return 0;
  
  const variant = this.variants.id(variantId);
  if (!variant) return 0;
  
  return Math.max(0, variant.stockQuantity - variant.reservedQuantity);
};

// Instance method to reserve variant inventory atomically
productSchema.methods.reserveVariantInventory = async function(variantId, quantity) {
  if (!this.hasVariants) return this.reserveInventory(quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const variantObjectId = typeof variantId === 'string' ? new mongoose.Types.ObjectId(variantId) : variantId;
  const variant = this.variants.id(variantObjectId);
  if (!variant) throw new Error('Variant not found');

  const updated = await this.constructor.findOneAndUpdate({
    _id: this._id,
    hasVariants: true,
    $expr: {
      $gt: [
        {
          $size: {
            $filter: {
              input: '$variants',
              as: 'variant',
              cond: {
                $and: [
                  { $eq: ['$$variant._id', variantObjectId] },
                  { $eq: ['$$variant.isActive', true] },
                  { $eq: ['$$variant.inStock', true] },
                  {
                    $gte: [
                      { $subtract: [{ $ifNull: ['$$variant.stockQuantity', 0] }, { $ifNull: ['$$variant.reservedQuantity', 0] }] },
                      quantity,
                    ],
                  },
                ],
              },
            },
          },
        },
        0,
      ],
    },
  }, [
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      reservedQuantity: { $add: [{ $ifNull: ['$$variant.reservedQuantity', 0] }, quantity] },
                      inStock: {
                        $gt: [
                          {
                            $subtract: [
                              { $ifNull: ['$$variant.stockQuantity', 0] },
                              { $add: [{ $ifNull: ['$$variant.reservedQuantity', 0] }, quantity] },
                            ],
                          },
                          0,
                        ],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: '$variants',
                      as: 'variant',
                      cond: {
                        $and: [
                          { $eq: ['$$variant.isActive', true] },
                          { $eq: ['$$variant.inStock', true] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) {
    const available = variant.stockQuantity - variant.reservedQuantity;
    throw new Error(`Insufficient variant inventory. Available: ${available}, Requested: ${quantity}`);
  }

  const updatedVariant = updated.variants.id(variantObjectId);
  if (updatedVariant) {
    variant.stockQuantity = updatedVariant.stockQuantity;
    variant.reservedQuantity = updatedVariant.reservedQuantity;
    variant.inStock = updatedVariant.inStock;
  }
  this.inStock = updated.inStock;
  return true;
};

// Instance method to release reserved variant inventory atomically
productSchema.methods.releaseVariantInventory = async function(variantId, quantity) {
  if (!this.hasVariants) return this.releaseInventory(quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const variantObjectId = typeof variantId === 'string' ? new mongoose.Types.ObjectId(variantId) : variantId;
  const variant = this.variants.id(variantObjectId);
  if (!variant) throw new Error('Variant not found');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id, hasVariants: true }, [
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      reservedQuantity: {
                        $max: [0, { $subtract: [{ $ifNull: ['$$variant.reservedQuantity', 0] }, quantity] }],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      inStock: {
                        $gt: [
                          { $subtract: [{ $ifNull: ['$$variant.stockQuantity', 0] }, { $ifNull: ['$$variant.reservedQuantity', 0] }] },
                          0,
                        ],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: '$variants',
                      as: 'variant',
                      cond: {
                        $and: [
                          { $eq: ['$$variant.isActive', true] },
                          { $eq: ['$$variant.inStock', true] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  const updatedVariant = updated.variants.id(variantObjectId);
  if (updatedVariant) {
    variant.reservedQuantity = updatedVariant.reservedQuantity;
    variant.inStock = updatedVariant.inStock;
  }
  this.inStock = updated.inStock;
  return true;
};

// Instance method to update variant stock after order fulfillment atomically
productSchema.methods.updateVariantStock = async function(variantId, quantity) {
  if (!this.hasVariants) return this.updateStock(quantity);
  if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be a positive integer');

  const variantObjectId = typeof variantId === 'string' ? new mongoose.Types.ObjectId(variantId) : variantId;
  const variant = this.variants.id(variantObjectId);
  if (!variant) throw new Error('Variant not found');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id, hasVariants: true }, [
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      stockQuantity: {
                        $max: [0, { $subtract: [{ $ifNull: ['$$variant.stockQuantity', 0] }, quantity] }],
                      },
                      reservedQuantity: {
                        $max: [0, { $subtract: [{ $ifNull: ['$$variant.reservedQuantity', 0] }, quantity] }],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      inStock: {
                        $gt: [
                          { $subtract: [{ $ifNull: ['$$variant.stockQuantity', 0] }, { $ifNull: ['$$variant.reservedQuantity', 0] }] },
                          0,
                        ],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: '$variants',
                      as: 'variant',
                      cond: {
                        $and: [
                          { $eq: ['$$variant.isActive', true] },
                          { $eq: ['$$variant.inStock', true] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  const updatedVariant = updated.variants.id(variantObjectId);
  if (updatedVariant) {
    variant.stockQuantity = updatedVariant.stockQuantity;
    variant.reservedQuantity = updatedVariant.reservedQuantity;
    variant.inStock = updatedVariant.inStock;
  }
  this.inStock = updated.inStock;
  return true;
};


// Restore stock that was consumed for fulfillment when a later item in the
// same order fails. Unlike restock(), this also restores the reservation in
// the same atomic write, avoiding a temporary window of oversellable stock.
productSchema.methods.restoreConsumedInventory = async function(stockRestoreQuantity, reservationRestoreQuantity = stockRestoreQuantity) {
  if (!this.trackInventory) return true;
  if (!Number.isInteger(stockRestoreQuantity) || stockRestoreQuantity < 0 || !Number.isInteger(reservationRestoreQuantity) || reservationRestoreQuantity < 0 || (stockRestoreQuantity === 0 && reservationRestoreQuantity === 0)) throw new Error('Restore quantities must be non-negative integers');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id }, [
    {
      $set: {
        stockQuantity: { $add: [{ $ifNull: ['$stockQuantity', 0] }, stockRestoreQuantity] },
        reservedQuantity: { $add: [{ $ifNull: ['$reservedQuantity', 0] }, reservationRestoreQuantity] },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            { $gt: [{ $subtract: ['$stockQuantity', '$reservedQuantity'] }, 0] },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  this.stockQuantity = updated.stockQuantity;
  this.reservedQuantity = updated.reservedQuantity;
  this.inStock = updated.inStock;
  return true;
};

productSchema.methods.restoreConsumedVariantInventory = async function(variantId, stockRestoreQuantity, reservationRestoreQuantity = stockRestoreQuantity) {
  if (!this.hasVariants) return this.restoreConsumedInventory(stockRestoreQuantity, reservationRestoreQuantity);
  if (!Number.isInteger(stockRestoreQuantity) || stockRestoreQuantity < 0 || !Number.isInteger(reservationRestoreQuantity) || reservationRestoreQuantity < 0 || (stockRestoreQuantity === 0 && reservationRestoreQuantity === 0)) throw new Error('Restore quantities must be non-negative integers');

  const variantObjectId = typeof variantId === 'string' ? new mongoose.Types.ObjectId(variantId) : variantId;
  const variant = this.variants.id(variantObjectId);
  if (!variant) throw new Error('Variant not found');

  const updated = await this.constructor.findOneAndUpdate({ _id: this._id, hasVariants: true }, [
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      stockQuantity: { $add: [{ $ifNull: ['$$variant.stockQuantity', 0] }, stockRestoreQuantity] },
                      reservedQuantity: { $add: [{ $ifNull: ['$$variant.reservedQuantity', 0] }, reservationRestoreQuantity] },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        variants: {
          $map: {
            input: '$variants',
            as: 'variant',
            in: {
              $cond: [
                { $eq: ['$$variant._id', variantObjectId] },
                {
                  $mergeObjects: [
                    '$$variant',
                    {
                      inStock: {
                        $gt: [
                          { $subtract: [{ $ifNull: ['$$variant.stockQuantity', 0] }, { $ifNull: ['$$variant.reservedQuantity', 0] }] },
                          0,
                        ],
                      },
                    },
                  ],
                },
                '$$variant',
              ],
            },
          },
        },
      },
    },
    {
      $set: {
        inStock: {
          $or: [
            '$allowBackorder',
            {
              $gt: [
                {
                  $size: {
                    $filter: {
                      input: '$variants',
                      as: 'variant',
                      cond: {
                        $and: [
                          { $eq: ['$$variant.isActive', true] },
                          { $eq: ['$$variant.inStock', true] },
                        ],
                      },
                    },
                  },
                },
                0,
              ],
            },
          ],
        },
      },
    },
  ], { returnDocument: 'after', updatePipeline: true });

  if (!updated) throw new Error('Product not found');
  const updatedVariant = updated.variants.id(variantObjectId);
  if (updatedVariant) {
    variant.stockQuantity = updatedVariant.stockQuantity;
    variant.reservedQuantity = updatedVariant.reservedQuantity;
    variant.inStock = updatedVariant.inStock;
  }
  this.inStock = updated.inStock;
  return true;
};

// Static method to get all variant combinations for a product
productSchema.statics.getVariantOptions = async function(productId) {
  const product = await this.findById(productId);
  if (!product || !product.hasVariants) return null;
  
  const sizes = [...new Set(product.variants.filter(v => v.size).map(v => v.size))];
  const colors = [...new Set(product.variants.filter(v => v.color && v.color.name).map(v => JSON.stringify(v.color)))].map(c => JSON.parse(c));
  
  return { sizes, colors, variants: product.variants };
};

const Product = mongoose.model('Product', productSchema);

module.exports = Product;
