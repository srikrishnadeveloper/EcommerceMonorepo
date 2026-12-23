const mongoose = require('mongoose');
const User = require('../models/User');
const Product = require('../models/Product');
const { parseOrderQuantity, maxOrderItemQuantity, resolveItemUnitPrice, shippingForSubtotal } = require('../utils/orderPricing');
const { isObjectIdString } = require('../utils/inputValidation');

const cartItemUnitPrice = (item) => resolveItemUnitPrice(item.product, item.selectedSize, item.selectedColor);

// Get user cart
const getCart = async (req, res) => {
  try {
    const user = await User.findById(req.user.id)
      .populate({ path: 'cart.product', options: { lean: true } })
      .lean();
    
    // Handle case where user or cart doesn't exist
    if (!user || !user.cart || !Array.isArray(user.cart)) {
      return res.status(200).json({
        success: true,
        data: {
          items: [],
          subtotal: 0,
          totalItems: 0,
          shipping: 0,
          total: 0
        }
      });
    }
    
    let subtotal = 0;
    let totalItems = 0;
    
    const cartItems = user.cart
      .filter(item => item.product) // Filter out items with deleted products
      .map(item => {
        const itemTotal = cartItemUnitPrice(item) * item.quantity;
        subtotal += itemTotal;
        totalItems += item.quantity;
        
        return {
          _id: item._id,
          product: item.product,
          quantity: item.quantity,
          selectedColor: item.selectedColor || '',
          selectedSize: item.selectedSize || '',
          itemTotal: itemTotal
        };
      });

    res.status(200).json({
      success: true,
      data: {
        items: cartItems,
        subtotal: subtotal,
        totalItems: totalItems,
        shipping: shippingForSubtotal(subtotal),
        total: subtotal + shippingForSubtotal(subtotal)
      }
    });
  } catch (error) {
    console.error('Get cart error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Add product to cart
const addToCart = async (req, res) => {
  try {
    const { productId } = req.params;
    const quantity = parseOrderQuantity(req.body?.quantity ?? 1);
    const selectedColor = req.body?.selectedColor ?? '';
    const selectedSize = req.body?.selectedSize ?? '';

    if (!isObjectIdString(productId) || !quantity) {
      return res.status(400).json({
        success: false,
        message: 'A valid product and quantity are required'
      });
    }
    if (typeof selectedColor !== 'string' || selectedColor.length > 100 || typeof selectedSize !== 'string' || selectedSize.length > 100) {
      return res.status(400).json({
        success: false,
        message: 'Invalid variant selection'
      });
    }

    // Validate product exists and is in stock; lean for speed
    const product = await Product.findById(productId).select('price inStock hasVariants variants').lean();
    if (!product || !product.inStock) {
      return res.status(400).json({
        success: false,
        message: 'Product not available'
      });
    }

    // A variant product's purchasable unit is the variant, never the bare
    // product: unsized lines corrupt fulfillment (what size do you ship?)
    // and can price-arbitrage the base price when variants cost more.
    // Fabricated size strings are rejected for the same reason — the cart
    // must only ever hold options the catalog actually sells.
    const activeVariants = product.hasVariants && Array.isArray(product.variants)
      ? product.variants.filter(v => v && v.isActive !== false)
      : [];
    if (activeVariants.length > 0) {
      if (!selectedSize) {
        return res.status(400).json({
          success: false,
          message: 'Please choose a size — this product is sold in multiple options'
        });
      }
      if (!activeVariants.some(v => v.size === selectedSize)) {
        return res.status(400).json({
          success: false,
          message: 'That size is not available for this product'
        });
      }
    }

    // Increment-or-insert in one atomic aggregation pipeline. A separate
    // increment-then-push sequence can duplicate rows when two concurrent
    // requests both observe that the variant is absent.
    const productObjectId = new mongoose.Types.ObjectId(productId);
    const variantMatch = {
      $and: [
        { $eq: ['$$item.product', productObjectId] },
        { $eq: [{ $ifNull: ['$$item.selectedColor', ''] }, selectedColor] },
        { $eq: [{ $ifNull: ['$$item.selectedSize', ''] }, selectedSize] },
      ],
    };
    await User.updateOne(
      { _id: req.user.id },
      [
        {
          $set: {
            cartUpdatedAt: '$$NOW',
            cart: {
              $cond: [
                {
                  $gt: [
                    {
                      $size: {
                        $filter: {
                          input: { $ifNull: ['$cart', []] },
                          as: 'item',
                          cond: variantMatch,
                        },
                      },
                    },
                    0,
                  ],
                },
                {
                  $map: {
                    input: { $ifNull: ['$cart', []] },
                    as: 'item',
                    in: {
                      $cond: [
                        variantMatch,
                        {
                          $mergeObjects: [
                            '$$item',
                            { quantity: { $min: [maxOrderItemQuantity(), { $add: [{ $ifNull: ['$$item.quantity', 0] }, quantity] }] } },
                          ],
                        },
                        '$$item',
                      ],
                    },
                  },
                },
                {
                  $concatArrays: [
                    { $ifNull: ['$cart', []] },
                    [{ product: productObjectId, quantity, selectedColor, selectedSize }],
                  ],
                },
              ],
            },
          },
        },
      ],
      { updatePipeline: true }
    );

    // Re-fetch populated cart to compute totals and return consistent shape
    const updatedUser = await User.findById(req.user.id)
      .populate({ path: 'cart.product', options: { lean: true } })
      .lean();

    let subtotal = 0;
    let totalItems = 0;

    const cartItems = updatedUser.cart
      .filter(item => item.product) // Filter out items with deleted products
      .map((item) => {
        const itemTotal = cartItemUnitPrice(item) * item.quantity;
        subtotal += itemTotal;
        totalItems += item.quantity;
        return {
          _id: item._id,
          product: item.product,
          quantity: item.quantity,
          selectedColor: item.selectedColor || '',
          selectedSize: item.selectedSize || '',
          itemTotal
        };
      });

    res.status(200).json({
      success: true,
      message: 'Product added to cart',
      data: {
        items: cartItems,
        subtotal,
        totalItems,
        shipping: shippingForSubtotal(subtotal),
        total: subtotal + shippingForSubtotal(subtotal)
      }
    });
  } catch (error) {
    console.error('Add to cart error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Update cart item quantity (atomic)
const updateCartItem = async (req, res) => {
  try {
    const { itemId } = req.params;
    const quantity = parseOrderQuantity(req.body?.quantity);

    if (!quantity || !isObjectIdString(itemId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid cart item and quantity are required'
      });
    }

    const itemObjectId = new mongoose.Types.ObjectId(itemId);
    // The item-existence check MUST live in the document filter: modifiedCount
    // cannot detect a no-op array-element write because the User schema's
    // timestamps:true makes mongoose inject $set:{updatedAt} into every update,
    // so modifiedCount is always >= 1 even when no array element matched —
    // the 404 branch was dead code and the API lied "updated" for ghost items
    // (verified empirically 2026-12-19). With the element in the filter,
    // matchedCount === 0 means exactly "item not in cart".
    const updateRes = await User.updateOne(
      { _id: req.user.id, 'cart._id': itemObjectId },
      { $set: { 'cart.$[elem].quantity': quantity, cartUpdatedAt: new Date() } },
      { arrayFilters: [{ 'elem._id': itemObjectId }] }
    );

    if (updateRes.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Cart item not found'
      });
    }

    const updatedUser = await User.findById(req.user.id)
      .populate({ path: 'cart.product', options: { lean: true } })
      .lean();

    let subtotal = 0;
    let totalItems = 0;

    const cartItems = updatedUser.cart
      .filter(item => item.product) // Filter out items with deleted products
      .map((item) => {
        const itemTotal = cartItemUnitPrice(item) * item.quantity;
        subtotal += itemTotal;
        totalItems += item.quantity;
        return {
          _id: item._id,
          product: item.product,
          quantity: item.quantity,
          selectedColor: item.selectedColor || '',
          selectedSize: item.selectedSize || '',
          itemTotal
        };
      });

    res.status(200).json({
      success: true,
      message: 'Cart item updated',
      data: {
        items: cartItems,
        subtotal,
        totalItems,
        shipping: shippingForSubtotal(subtotal),
        total: subtotal + shippingForSubtotal(subtotal)
      }
    });
  } catch (error) {
    console.error('Update cart item error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Remove item from cart (atomic)
const removeFromCart = async (req, res) => {
  try {
    const { itemId } = req.params;
    if (!isObjectIdString(itemId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid cart item is required'
      });
    }
    const itemObjectId = new mongoose.Types.ObjectId(itemId);

    const pullRes = await User.updateOne(
      { _id: req.user.id, 'cart._id': itemObjectId },
      { $pull: { cart: { _id: itemObjectId } }, $set: { cartUpdatedAt: new Date() } }
    );

    if (pullRes.matchedCount === 0) {
      return res.status(404).json({
        success: false,
        message: 'Cart item not found'
      });
    }

    const updatedUser = await User.findById(req.user.id)
      .populate({ path: 'cart.product', options: { lean: true } })
      .lean();

    let subtotal = 0;
    let totalItems = 0;

    const cartItems = updatedUser.cart
      .filter(item => item.product) // Filter out items with deleted products
      .map((item) => {
        const itemTotal = cartItemUnitPrice(item) * item.quantity;
        subtotal += itemTotal;
        totalItems += item.quantity;
        return {
          _id: item._id,
          product: item.product,
          quantity: item.quantity,
          selectedColor: item.selectedColor || '',
          selectedSize: item.selectedSize || '',
          itemTotal
        };
      });

    res.status(200).json({
      success: true,
      message: 'Item removed from cart',
      data: {
        items: cartItems,
        subtotal,
        totalItems,
        shipping: shippingForSubtotal(subtotal),
        total: subtotal + shippingForSubtotal(subtotal)
      }
    });
  } catch (error) {
    console.error('Remove from cart error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Clear cart (atomic)
const clearCart = async (req, res) => {
  try {
    await User.updateOne(
      { _id: req.user.id },
      { $set: { cart: [], cartUpdatedAt: new Date() } }
    );

    res.status(200).json({
      success: true,
      message: 'Cart cleared',
      data: {
        items: [],
        subtotal: 0,
        totalItems: 0,
        shipping: 0,
        total: 0
      }
    });
  } catch (error) {
    console.error('Clear cart error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

module.exports = {
  getCart,
  addToCart,
  updateCartItem,
  removeFromCart,
  clearCart
};
