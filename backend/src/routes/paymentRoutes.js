const express = require('express');
const {
  initiatePayment,
  processPayment,
  getPaymentStatus,
  processCOD,
  getPaymentMethods,
  createRazorpayOrder,
  verifyRazorpayPayment,
  handleRazorpayWebhook
} = require('../controllers/paymentController');
const { protect, optionalUser } = require('../middleware/auth');

const router = express.Router();

// Guest payment endpoints may be used either by guests (with guest access proof)
// or by signed-in customers.

const requireDummyPaymentsEnabled = (req, res, next) => {
  if (process.env.ENABLE_DUMMY_PAYMENTS === '1' || process.env.ENABLE_DUMMY_PAYMENTS === 'true') {
    return next();
  }
  return res.status(404).json({ success: false, message: 'Payment endpoint not available' });
};

// Public routes
router.get('/methods', getPaymentMethods);

// Guest-friendly payment routes (no auth - order verified by ID)
router.post('/cod', optionalUser, processCOD);
router.post('/razorpay/order', optionalUser, createRazorpayOrder);
router.post('/razorpay/verify', optionalUser, verifyRazorpayPayment);
router.post('/razorpay/webhook', handleRazorpayWebhook);

// Protected routes (legacy - kept for admin use)
router.post('/initiate', protect, requireDummyPaymentsEnabled, initiatePayment);
router.post('/process', protect, requireDummyPaymentsEnabled, processPayment);
router.get('/:orderId/status', protect, getPaymentStatus);

module.exports = router;
