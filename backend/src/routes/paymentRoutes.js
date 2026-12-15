const express = require('express');
const {
  initiatePayment,
  processPayment,
  getPaymentStatus,
  processCOD,
  getPaymentMethods,
  createRazorpayOrder,
  verifyRazorpayPayment
} = require('../controllers/paymentController');
const { protect } = require('../middleware/auth');

const router = express.Router();

// Guest payment endpoints may be used either by guests (with the guest email as
// proof) or by signed-in customers. If a bearer token is present, validate it so
// ownership can be enforced for account orders.
const optionalUser = (req, res, next) => {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    return protect(req, res, next);
  }
  return next();
};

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

// Protected routes (legacy - kept for admin use)
router.post('/initiate', protect, requireDummyPaymentsEnabled, initiatePayment);
router.post('/process', protect, requireDummyPaymentsEnabled, processPayment);
router.get('/:orderId/status', protect, getPaymentStatus);

module.exports = router;
