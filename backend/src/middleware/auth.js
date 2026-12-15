const jwt = require('jsonwebtoken');
const User = require('../models/User');
const UserTokenBlacklist = require('../models/UserTokenBlacklist');

const protect = async (req, res, next) => {
  try {
    let token;

    // Check if token exists in headers
    if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
      token = req.headers.authorization.split(' ')[1];
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: 'You are not logged in. Please log in to get access.'
      });
    }

    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    // Legacy user tokens have no audience/type claims and remain valid.
    // New explicitly admin-bound tokens must never be accepted on user routes.
    if ((decoded.aud && decoded.aud !== 'user') || decoded.type === 'admin') {
      return res.status(401).json({
        success: false,
        message: 'Invalid token. Please log in again.'
      });
    }

    // Stateless legacy tokens without a session id cannot be revoked reliably,
    // so they are rejected after this security upgrade.
    if (typeof decoded.jti !== 'string' || decoded.jti.length < 16 || decoded.jti.length > 100) {
      return res.status(401).json({
        success: false,
        message: 'Invalid token session. Please log in again.'
      });
    }

    const revoked = await UserTokenBlacklist.exists({ jti: decoded.jti });
    if (revoked) {
      return res.status(401).json({
        success: false,
        message: 'This session has been revoked. Please log in again.'
      });
    }

    // Check if user still exists
    const currentUser = await User.findById(decoded.id);
    if (!currentUser) {
      return res.status(401).json({
        success: false,
        message: 'The user belonging to this token no longer exists.'
      });
    }

    // Check if user changed password after the token was issued
    if (currentUser.changedPasswordAfter(decoded.iat)) {
      return res.status(401).json({
        success: false,
        message: 'User recently changed password! Please log in again.'
      });
    }

    // Grant access to protected route
    req.user = currentUser;
    req.userTokenJti = decoded.jti;
    req.userTokenExpiresAt = decoded.exp ? new Date(decoded.exp * 1000) : null;
    next();
  } catch (error) {
    console.error('Auth middleware error:', error);
    return res.status(401).json({
      success: false,
      message: 'Invalid token. Please log in again.'
    });
  }
};


const optionalUser = (req, res, next) => {
  if (req.headers.authorization && req.headers.authorization.startsWith('Bearer')) {
    return protect(req, res, next);
  }
  return next();
};

const restrictTo = (...roles) => {
  return (req, res, next) => {
    // roles ['admin', 'lead-guide']. role='user'
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'You do not have permission to perform this action'
      });
    }
    next();
  };
};

module.exports = { protect, optionalUser, restrictTo };

