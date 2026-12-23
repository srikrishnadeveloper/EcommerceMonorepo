const User = require('../models/User');
const Product = require('../models/Product');
const { isObjectIdString } = require('../utils/inputValidation');

// @desc    Get user wishlist
// @route   GET /api/wishlist
// @access  Private
const getWishlist = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).populate('wishlist');

    // Drop entries whose product no longer exists — populate yields null for
    // deleted products and the raw array was serving them, rendering broken
    // ghost cards on the customer wishlist (the cart already filters exactly
    // this way; the wishlist did not — verified 2026-12-23).
    const items = (user.wishlist || []).filter((product) => product);

    res.status(200).json({
      success: true,
      data: items,
      count: items.length
    });
  } catch (error) {
    console.error('Get wishlist error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Add product to wishlist (idempotent)
// @route   POST /api/wishlist/:productId
// @access  Private
const addToWishlist = async (req, res) => {
  try {
    const { productId } = req.params;
    if (!isObjectIdString(productId)) {
      return res.status(400).json({ success: false, message: 'A valid product ID is required' });
    }

    // Verify product exists
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // modifiedCount cannot detect a no-op $addToSet here: the User schema has
    // timestamps: true, so mongoose injects $set:{updatedAt} into EVERY update
    // and modifiedCount is always >= 1 — the "already in wishlist" branch was
    // dead code before this fix. Membership is checked explicitly instead; the
    // write itself stays atomic via $addToSet (a lost race only affects the
    // message wording on a single-user resource, never the storage shape).
    const before = await User.findById(req.user.id).select('wishlist').lean();
    const alreadyPresent = (before?.wishlist || []).some((id) => id.toString() === productId);

    // Atomically add to wishlist if not present
    await User.updateOne(
      { _id: req.user.id },
      { $addToSet: { wishlist: productId } }
    );

    // Return populated wishlist
    const updatedUser = await User.findById(req.user.id).populate('wishlist');

    const added = !alreadyPresent;
    return res.status(200).json({
      success: true,
      message: added ? 'Product added to wishlist' : 'Product already in wishlist',
      data: updatedUser.wishlist,
      count: updatedUser.wishlist.length
    });
  } catch (error) {
    console.error('Add to wishlist error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Remove product from wishlist
// @route   DELETE /api/wishlist/:productId
// @access  Private
const removeFromWishlist = async (req, res) => {
  try {
    const { productId } = req.params;
    if (!isObjectIdString(productId)) {
      return res.status(400).json({ success: false, message: 'A valid product ID is required' });
    }

    // Remove from wishlist
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $pull: { wishlist: productId } },
      { new: true }
    ).populate('wishlist');

    res.status(200).json({
      success: true,
      message: 'Product removed from wishlist',
      data: user.wishlist,
      count: user.wishlist.length
    });
  } catch (error) {
    console.error('Remove from wishlist error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Clear wishlist
// @route   DELETE /api/wishlist
// @access  Private
const clearWishlist = async (req, res) => {
  try {
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { wishlist: [] },
      { new: true }
    );

    res.status(200).json({
      success: true,
      message: 'Wishlist cleared',
      data: [],
      count: 0
    });
  } catch (error) {
    console.error('Clear wishlist error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

module.exports = {
  getWishlist,
  addToWishlist,
  removeFromWishlist,
  clearWishlist
};

