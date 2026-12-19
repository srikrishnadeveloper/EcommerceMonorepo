const Review = require('../models/Review');
const Product = require('../models/Product');
const Order = require('../models/Order');
const mongoose = require('mongoose');
const { notifyOwner } = require('../utils/ownerNotify');
const { escapeHtml } = require('../utils/htmlEscape');

const validRating = (value) => Number.isInteger(value) && value >= 1 && value <= 5;
const validReviewText = (value, maxLength, required = false) => {
  if (value === undefined || value === null || value === '') return !required;
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength;
};
const validReviewImages = (value) => value === undefined || (Array.isArray(value) && value.length <= 5 && value.every(image => typeof image === 'string' && image.length <= 500));
const parsePositivePage = (value) => Math.max(1, Number.parseInt(value, 10) || 1);
const parseBoundedLimit = (value, fallback = 10, max = 50) => Math.min(max, Math.max(1, Number.parseInt(value, 10) || fallback));

// @desc    Get all reviews for a product
// @route   GET /api/reviews/product/:productId
// @access  Public
const getProductReviews = async (req, res) => {
  try {
    const { productId } = req.params;
    const { page = 1, limit = 10, sort = 'recent', rating } = req.query;

    // Slug-or-id resolution — mirrors the product controller: storefront
    // product pages live at slug URLs, so the reviews endpoint receives the
    // slug, not the ObjectId. Without this every product page's reviews
    // section silently failed with 400 (found in end-to-end storefront
    // verification 2026-12-19).
    let resolvedProductId = productId;
    if (!mongoose.Types.ObjectId.isValid(productId)) {
      const bySlug = await Product.findOne({ slug: productId }).select('_id').lean();
      if (!bySlug) {
        return res.status(400).json({
          success: false,
          message: 'Invalid product ID'
        });
      }
      resolvedProductId = bySlug._id.toString();
    }

    if (rating !== undefined && !/^[1-5]$/.test(String(rating))) {
      return res.status(400).json({ success: false, message: 'Invalid rating filter' });
    }
    const pageNumber = parsePositivePage(page);
    const pageSize = parseBoundedLimit(limit, 10, 50);

    const filter = { product: resolvedProductId, status: 'approved' };
    if (rating) filter.rating = Number.parseInt(rating, 10);

    let sortOptions = {};
    switch (sort) {
      case 'helpful':
        sortOptions = { 'helpful.count': -1 };
        break;
      case 'highest':
        sortOptions = { rating: -1, createdAt: -1 };
        break;
      case 'lowest':
        sortOptions = { rating: 1, createdAt: -1 };
        break;
      default:
        sortOptions = { createdAt: -1 };
    }

    const skip = (pageNumber - 1) * pageSize;

    const reviews = await Review.find(filter)
      .populate('user', 'name')
      .sort(sortOptions)
      .skip(skip)
      .limit(pageSize)
      .lean();

    const totalReviews = await Review.countDocuments(filter);

    // Calculate rating distribution
    const ratingDistribution = await Review.aggregate([
      { $match: { product: new mongoose.Types.ObjectId(resolvedProductId), status: 'approved' } },
      { $group: { _id: '$rating', count: { $sum: 1 } } },
      { $sort: { _id: -1 } }
    ]);

    const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
    ratingDistribution.forEach(r => {
      distribution[r._id] = r.count;
    });

    res.status(200).json({
      success: true,
      data: {
        reviews,
        pagination: {
          currentPage: pageNumber,
          totalPages: Math.ceil(totalReviews / pageSize),
          totalReviews,
          hasNext: pageNumber * pageSize < totalReviews
        },
        ratingDistribution: distribution
      }
    });
  } catch (error) {
    console.error('Get product reviews error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Create a review
// @route   POST /api/reviews
// @access  Private
const createReview = async (req, res) => {
  try {
    const { productId: rawProductId, rating, title, comment, orderId, images } = req.body;

    // Slug-or-id resolution — the review form lives on slug-URL product pages
    // and submits the page's slug as productId (verified 2026-12-19: without
    // this, review submission was impossible on every product page).
    let productId = rawProductId;
    if (typeof rawProductId === 'string' && !mongoose.Types.ObjectId.isValid(rawProductId)) {
      const bySlug = await Product.findOne({ slug: rawProductId }).select('_id').lean();
      if (bySlug) productId = bySlug._id;
    }

    if (!mongoose.Types.ObjectId.isValid(productId) || !validRating(rating) ||
        !validReviewText(comment, 1000, true) || !validReviewText(title, 100) ||
        !validReviewImages(images) || (orderId !== undefined && orderId !== null && orderId !== '' && !mongoose.Types.ObjectId.isValid(orderId))) {
      return res.status(400).json({
        success: false,
        message: 'Invalid review input'
      });
    }

    // Check if product exists
    const product = await Product.findById(productId);
    if (!product) {
      return res.status(404).json({
        success: false,
        message: 'Product not found'
      });
    }

    // Check if user already reviewed this product
    const existingReview = await Review.findOne({
      product: productId,
      user: req.user.id
    });

    if (existingReview) {
      return res.status(400).json({
        success: false,
        message: 'You have already reviewed this product'
      });
    }

    // Check if it's a verified purchase
    let isVerifiedPurchase = false;
    let verifiedOrderId = null;

    if (orderId) {
      const order = await Order.findOne({
        _id: orderId,
        user: req.user.id,
        status: 'delivered',
        'items.product': productId
      });
      if (order) {
        isVerifiedPurchase = true;
        verifiedOrderId = order._id;
      }
    } else {
      // Check if user has any delivered order with this product
      const order = await Order.findOne({
        user: req.user.id,
        status: 'delivered',
        'items.product': productId
      });
      if (order) {
        isVerifiedPurchase = true;
        verifiedOrderId = order._id;
      }
    }

    // Anti-abuse: only verified purchases publish instantly. Unverified
    // reviews route to the admin moderation queue as pending — otherwise any
    // signed-up account can post arbitrary public content on every product,
    // and the moderation queue only ever sees post-publication cleanup.
    const review = await Review.create({
      product: productId,
      user: req.user.id,
      rating,
      title,
      comment,
      images: images || [],
      isVerifiedPurchase,
      orderId: verifiedOrderId,
      status: isVerifiedPurchase ? 'approved' : 'pending'
    });

    await review.populate('user', 'name');

    if (!isVerifiedPurchase) {
      const reviewerName = review.user?.name || 'A customer';
      notifyOwner({
        subject: `Review awaiting moderation — ${rating}/5 on a product`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">Review needs your approval</h2>
            <p style="color: #666; font-size: 14px;">${escapeHtml(reviewerName)} left a ${rating}/5 review that is hidden until you approve it in the admin panel.</p>
            ${title ? `<p style="font-size: 14px;"><strong>${escapeHtml(String(title).slice(0, 200))}</strong></p>` : ''}
            <div style="background: #f8f8f8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 14px; color: #333; white-space: pre-wrap;">${escapeHtml(String(comment || '').slice(0, 800))}</div>
            <p style="color: #888; font-size: 13px;">Approve or reject it in the admin panel under Reviews.</p>
          </div>
        `,
        message: `Review awaiting moderation (${rating}/5)`
      });
    }

    res.status(201).json({
      success: true,
      data: review,
      message: isVerifiedPurchase
        ? 'Review submitted successfully'
        : 'Review submitted — it will appear once our team approves it'
    });
  } catch (error) {
    console.error('Create review error:', error);
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'You have already reviewed this product'
      });
    }
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Update a review
// @route   PUT /api/reviews/:id
// @access  Private
const updateReview = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID' });
    }

    const { id } = req.params;
    const { rating, title, comment, images } = req.body;

    if ((rating !== undefined && !validRating(rating)) || !validReviewText(title, 100) ||
        !validReviewText(comment, 1000) || !validReviewImages(images)) {
      return res.status(400).json({ success: false, message: 'Invalid review update input' });
    }

    const review = await Review.findOne({ _id: id, user: req.user.id });
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found or not authorized'
      });
    }

    if (rating) review.rating = rating;
    if (title !== undefined) review.title = title;
    if (comment) review.comment = comment;
    if (images) review.images = images;

    await review.save();
    await review.populate('user', 'name');

    res.status(200).json({
      success: true,
      data: review,
      message: 'Review updated successfully'
    });
  } catch (error) {
    console.error('Update review error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Delete a review
// @route   DELETE /api/reviews/:id
// @access  Private
const deleteReview = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID' });
    }

    const { id } = req.params;

    const review = await Review.findOneAndDelete({ _id: id, user: req.user.id });
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found or not authorized'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Review deleted successfully'
    });
  } catch (error) {
    console.error('Delete review error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Mark review as helpful
// @route   POST /api/reviews/:id/helpful
// @access  Private
const markHelpful = async (req, res) => {
  try {
    const { id } = req.params;
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID' });
    }

    const reviewExists = await Review.exists({ _id: id });
    if (!reviewExists) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    // Toggle with conditional atomic writes. Read-modify-save could lose votes
    // from concurrent users or count the same voter twice under a retry race.
    const userObjectId = new mongoose.Types.ObjectId(req.user.id.toString());
    const wasHelpful = Boolean(await Review.exists({ _id: id, 'helpful.users': userObjectId }));
    if (wasHelpful) {
      await Review.updateOne(
        { _id: id, 'helpful.users': userObjectId },
        { $pull: { 'helpful.users': userObjectId }, $inc: { 'helpful.count': -1 } }
      );
    } else {
      await Review.updateOne(
        { _id: id, 'helpful.users': { $ne: userObjectId } },
        { $addToSet: { 'helpful.users': userObjectId }, $inc: { 'helpful.count': 1 } }
      );
    }

    const updated = await Review.findById(id).select('helpful.count').lean();
    const isHelpful = Boolean(await Review.exists({ _id: id, 'helpful.users': userObjectId }));

    res.status(200).json({
      success: true,
      data: {
        helpfulCount: Math.max(0, updated?.helpful?.count || 0),
        isHelpful
      }
    });
  } catch (error) {
    console.error('Mark helpful error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Report a review
// @route   POST /api/reviews/:id/report
// @access  Private
const reportReview = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review ID' });
    }

    const { id } = req.params;
    const { reason } = req.body;

    if (reason !== undefined && (typeof reason !== 'string' || reason.length > 500)) {
      return res.status(400).json({ success: false, message: 'Invalid report reason' });
    }

    const review = await Review.findById(id);
    if (!review) {
      return res.status(404).json({
        success: false,
        message: 'Review not found'
      });
    }

    review.reported = {
      isReported: true,
      reason: reason || 'Inappropriate content',
      reportedBy: req.user.id,
      reportedAt: new Date()
    };

    await review.save();

    res.status(200).json({
      success: true,
      message: 'Review reported successfully'
    });
  } catch (error) {
    console.error('Report review error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Get user's reviews
// @route   GET /api/reviews/my-reviews
// @access  Private
const getMyReviews = async (req, res) => {
  try {
    const reviews = await Review.find({ user: req.user.id })
      .populate('product', 'name images price')
      .sort({ createdAt: -1 })
      .lean();

    res.status(200).json({
      success: true,
      data: reviews
    });
  } catch (error) {
    console.error('Get my reviews error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Check if user can review a product
// @route   GET /api/reviews/can-review/:productId
// @access  Private
const canReviewProduct = async (req, res) => {
  try {
    const { productId: rawProductId } = req.params;

    // Slug-or-id resolution — same contract as getProductReviews: storefront
    // product pages live at slug URLs, so eligibility checks arrive as slugs.
    // Without this every can-review check 400'd, hiding write eligibility and
    // polluting the console (found in evidence verification 2026-12-19).
    let productId = rawProductId;
    if (!mongoose.Types.ObjectId.isValid(rawProductId)) {
      const bySlug = await Product.findOne({ slug: rawProductId }).select('_id').lean();
      if (!bySlug) {
        return res.status(400).json({ success: false, message: 'Invalid product ID' });
      }
      productId = bySlug._id;
    }

    // Check if user already reviewed
    const existingReview = await Review.findOne({
      product: productId,
      user: req.user.id
    });

    if (existingReview) {
      return res.status(200).json({
        success: true,
        data: {
          canReview: false,
          reason: 'already_reviewed',
          existingReview
        }
      });
    }

    // Check if user has purchased and received the product
    const deliveredOrder = await Order.findOne({
      user: req.user.id,
      status: 'delivered',
      'items.product': productId
    });

    res.status(200).json({
      success: true,
      data: {
        canReview: true,
        isVerifiedPurchase: !!deliveredOrder,
        orderId: deliveredOrder?._id
      }
    });
  } catch (error) {
    console.error('Can review product error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

module.exports = {
  getProductReviews,
  createReview,
  updateReview,
  deleteReview,
  markHelpful,
  reportReview,
  getMyReviews,
  canReviewProduct
};
