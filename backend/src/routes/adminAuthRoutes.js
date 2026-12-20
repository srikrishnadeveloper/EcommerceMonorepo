const express = require('express');
const router = express.Router();
const {
  login,
  getMe,
  createAdmin,
  listAdmins,
  deactivateAdmin,
  logout,
  changePassword
} = require('../controllers/adminAuthController');
const { protectAdmin, requireSuperAdmin } = require('../middleware/adminAuth');

// Public routes. Rate limiting lives at the server level (server.js applies
// authLimiter to /api/admin-auth/login) — do not add it here too: passing two
// limiter instances double-counts every attempt and halves the real budget.
router.post('/login', login);

// Protected routes (all admins)
router.get('/me', protectAdmin, getMe);
router.post('/logout', protectAdmin, logout);
router.post('/change-password', protectAdmin, changePassword);

// Super admin only routes
router.post('/create', protectAdmin, requireSuperAdmin, createAdmin);
router.get('/list', protectAdmin, requireSuperAdmin, listAdmins);
router.put('/:id/deactivate', protectAdmin, requireSuperAdmin, deactivateAdmin);

module.exports = router;
