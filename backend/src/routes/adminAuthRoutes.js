const express = require('express');
const router = express.Router();
const {
  login,
  getMe,
  createAdmin,
  listAdmins,
  deactivateAdmin,
  logout
} = require('../controllers/adminAuthController');
const { protectAdmin, requireSuperAdmin } = require('../middleware/adminAuth');
const { authLimiter } = require('../middleware/rateLimiter');

// Public routes. The login was the one auth surface with no rate limit —
// unlimited brute force against the panel that controls refunds and orders.
router.post('/login', authLimiter, login);

// Protected routes (all admins)
router.get('/me', protectAdmin, getMe);
router.post('/logout', protectAdmin, logout);

// Super admin only routes
router.post('/create', protectAdmin, requireSuperAdmin, createAdmin);
router.get('/list', protectAdmin, requireSuperAdmin, listAdmins);
router.put('/:id/deactivate', protectAdmin, requireSuperAdmin, deactivateAdmin);

module.exports = router;
