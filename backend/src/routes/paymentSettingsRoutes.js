const express = require('express');
const router = express.Router();
const {
  getPaymentMode,
  getPaymentSettings,
  updatePaymentSettings,
  uploadQRCode,
  submitUPITransaction,
  getPendingVerifications,
  verifyUPIPayment
} = require('../controllers/paymentSettingsController');
const { optionalUser } = require('../middleware/auth');
const { protectAdmin } = require('../middleware/adminAuth');

// Public route - get payment mode for frontend
router.get('/mode', getPaymentMode);

// Guest-friendly route - user/guest submits UPI transaction ID with ownership proof
router.post('/submit-upi', optionalUser, submitUPITransaction);

// Admin routes - use protectAdmin for admin authentication
router.get('/', protectAdmin, getPaymentSettings);
router.put('/', protectAdmin, updatePaymentSettings);
router.post('/upload-qr', protectAdmin, uploadQRCode);
router.get('/pending-verifications', protectAdmin, getPendingVerifications);
router.post('/verify-payment', protectAdmin, verifyUPIPayment);

module.exports = router;
