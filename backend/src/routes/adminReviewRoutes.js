const express = require('express');
const {
  getAdminReviews,
  updateAdminReviewStatus,
  deleteAdminReview,
} = require('../controllers/adminReviewController');
const { protectAdmin } = require('../middleware/adminAuth');

const router = express.Router();

router.use(protectAdmin);

router.get('/', getAdminReviews);
router.patch('/:id', updateAdminReviewStatus);
router.delete('/:id', deleteAdminReview);

module.exports = router;
