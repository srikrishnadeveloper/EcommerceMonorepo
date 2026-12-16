const mongoose = require('mongoose');
const Review = require('../models/Review');

const VALID_STATUSES = ['pending', 'approved', 'rejected'];

// @desc    List all reviews with pagination and status filtering
// @route   GET /api/admin/reviews
// @access  Private (Admin)
const getAdminReviews = async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
    const filter = {};
    if (req.query.status && VALID_STATUSES.includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (req.query.productId && mongoose.Types.ObjectId.isValid(req.query.productId)) {
      filter.product = req.query.productId;
    }

    const [total, reviews, statusCounts] = await Promise.all([
      Review.countDocuments(filter),
      Review.find(filter)
        .populate('product', 'name images')
        .populate('user', 'name email')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Review.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);

    const counts = { pending: 0, approved: 0, rejected: 0 };
    for (const row of statusCounts) {
      if (row._id in counts) counts[row._id] = row.count;
    }

    return res.status(200).json({
      success: true,
      data: reviews,
      counts,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Admin get reviews error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    Approve or reject a review
// @route   PATCH /api/admin/reviews/:id
// @access  Private (Admin)
const updateAdminReviewStatus = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review id' });
    }
    const { status } = req.body;
    if (!VALID_STATUSES.includes(status)) {
      return res.status(400).json({ success: false, message: 'Status must be pending, approved, or rejected' });
    }
    const review = await Review.findById(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found' });
    }
    review.status = status;
    // save() triggers the post-save hook that recalculates the product rating,
    // so approving/rejecting immediately updates storefront aggregates.
    await review.save();
    return res.status(200).json({ success: true, data: review });
  } catch (error) {
    console.error('Admin update review status error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

// @desc    Delete a review (spam/abuse removal)
// @route   DELETE /api/admin/reviews/:id
// @access  Private (Admin)
const deleteAdminReview = async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid review id' });
    }
    // findOneAndDelete triggers the post-delete rating recalculation hook.
    const review = await Review.findByIdAndDelete(req.params.id);
    if (!review) {
      return res.status(404).json({ success: false, message: 'Review not found' });
    }
    return res.status(200).json({ success: true, data: { id: req.params.id } });
  } catch (error) {
    console.error('Admin delete review error:', error);
    return res.status(500).json({ success: false, message: 'Server Error' });
  }
};

module.exports = {
  getAdminReviews,
  updateAdminReviewStatus,
  deleteAdminReview,
};
