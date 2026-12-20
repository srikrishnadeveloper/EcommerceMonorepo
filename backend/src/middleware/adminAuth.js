const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const Admin = require('../models/Admin');
const AdminTokenBlacklist = require('../models/AdminTokenBlacklist');

// Verify admin JWT token
exports.protectAdmin = async (req, res, next) => {
  try {
    let token;

    // Check for token in Authorization header
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }
    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'Not authorized to access this route. Please login.'
      });
    }

    try {
      // Verify token. Stateless legacy tokens without a session id cannot be
      // revoked reliably, so they are rejected after this security upgrade.
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { audience: 'admin' });
      if (typeof decoded.jti !== 'string' || decoded.jti.length < 16 || decoded.jti.length > 100) {
        return res.status(401).json({
          success: false,
          message: 'Invalid token session'
        });
      }

      const revoked = await AdminTokenBlacklist.exists({ jti: decoded.jti });
      if (revoked) {
        return res.status(401).json({
          success: false,
          message: 'Token has been revoked'
        });
      }

      // Get admin from database
      const admin = await Admin.findById(decoded.id).select('-password');

      if (!admin) {
        return res.status(401).json({
          success: false,
          message: 'Admin not found'
        });
      }

      if (!admin.isActive) {
        return res.status(401).json({
          success: false,
          message: 'Admin account is deactivated'
        });
      }

      // Tokens minted before a password rotation must die immediately —
      // an attacker holding a 12h token is exactly the incident a rotation
      // responds to. Legacy tokens without the claim are version 0.
      if ((decoded.tokenVersion || 0) !== (admin.tokenVersion || 0)) {
        return res.status(401).json({
          success: false,
          message: 'Session invalidated by credential rotation'
        });
      }

      // Attach admin to request object
      req.admin = admin;
      req.adminTokenJti = decoded.jti;
      req.adminTokenExpiresAt = decoded.exp ? new Date(decoded.exp * 1000) : null;
      next();
    } catch (error) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token'
      });
    }
  } catch (error) {
    console.error('Admin auth error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during authentication'
    });
  }
};

// Attach an admin when a valid admin bearer token is present, without making
// the route private. Public read endpoints use this to decide whether an
// admin-expanded view is actually authenticated; query-string flags alone are
// never trusted as proof of admin access.
exports.optionalAdmin = async (req, res, next) => {
  try {
    if (!req.headers.authorization || !req.headers.authorization.startsWith('Bearer')) {
      return next();
    }

    const token = req.headers.authorization.split(' ')[1];
    if (!token) return next();

    try {
      const decoded = jwt.verify(token, process.env.JWT_SECRET, { audience: 'admin' });
      if (typeof decoded.jti !== 'string' || decoded.jti.length < 16 || decoded.jti.length > 100) return next();
      const revoked = await AdminTokenBlacklist.exists({ jti: decoded.jti });
      if (revoked) return next();
      const admin = await Admin.findById(decoded.id).select('-password');
      if (admin && admin.isActive && (decoded.tokenVersion || 0) === (admin.tokenVersion || 0)) req.admin = admin;
    } catch {
      // Public access remains available when an absent/invalid/expired admin
      // token is supplied; it simply receives the ordinary public view.
    }

    next();
  } catch (error) {
    console.error('Optional admin auth error:', error);
    next();
  }
};

// Check if admin has priority 1 (super admin)
exports.requireSuperAdmin = (req, res, next) => {
  if (!req.admin) {
    return res.status(401).json({
      success: false,
      message: 'Not authenticated'
    });
  }

  if (req.admin.priority !== 1) {
    return res.status(403).json({
      success: false,
      message: 'Access denied. Only super admin can perform this action.'
    });
  }

  next();
};

// Generate JWT token for admin. Admin sessions are short-lived by default because
// they unlock product, customer, order, and configuration mutation APIs.
exports.generateAdminToken = (adminId, tokenVersion = 0) => {
  return jwt.sign(
    { id: adminId, type: 'admin', jti: crypto.randomUUID(), tokenVersion },
    process.env.JWT_SECRET,
    { expiresIn: process.env.ADMIN_TOKEN_EXPIRES_IN || '12h', audience: 'admin' }
  );
};
