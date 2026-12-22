const express = require('express');
const router = express.Router();
const {
  submitInquiry,
  getAllInquiries,
  getInquiry,
  updateInquiry,
  deleteInquiry,
  markAsRead
} = require('../controllers/contactController');
const { protectAdmin } = require('../middleware/adminAuth');
const { contactLimiter } = require('../middleware/rateLimiter');

// Public route - submit contact form. The limiter existed unapplied for
// months: an unwatched public database-write endpoint is a spam pump.
// The limiter guards only this public submission — admin operations on the
// same router must not share the anti-spam budget.
router.post('/', contactLimiter, submitInquiry);

// Admin routes - protected with admin authentication
router.get('/', protectAdmin, getAllInquiries);
router.get('/:id', protectAdmin, getInquiry);
router.patch('/:id', protectAdmin, updateInquiry);
router.patch('/:id/read', protectAdmin, markAsRead);
router.delete('/:id', protectAdmin, deleteInquiry);

module.exports = router;
