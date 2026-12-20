const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const Admin = require('../models/Admin');
const AdminTokenBlacklist = require('../models/AdminTokenBlacklist');
const { generateAdminToken } = require('../middleware/adminAuth');

// @route   POST /api/admin-auth/login
// @desc    Admin login
// @access  Public
exports.login = async (req, res) => {
  try {
    const { username, password } = req.body;

    // Validate scalar input before it reaches the native MongoDB query API.
    // Objects such as { "$gt": "" } must never become query operators here.
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Please provide username and password'
      });
    }
    if (username.length > 200 || password.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Username or password is too long'
      });
    }
    const normalizedUsername = username.trim();

    const adminsCollection = mongoose.connection?.db?.collection('admins');
    if (!adminsCollection) {
      return res.status(500).json({
        success: false,
        message: 'Admin database is not ready'
      });
    }

    // Read directly from collection to avoid schema projection/validation side effects on login path
    const admin = await adminsCollection.findOne({ username: normalizedUsername });

    if (!admin) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Check if admin is active
    if (!admin.isActive) {
      return res.status(401).json({
        success: false,
        message: 'Admin account is deactivated'
      });
    }

    // Check password
    const isPasswordCorrect = await bcrypt.compare(password, admin.password || '');

    if (!isPasswordCorrect) {
      return res.status(401).json({
        success: false,
        message: 'Invalid credentials'
      });
    }

    // Update last login
    await adminsCollection.updateOne(
      { _id: admin._id },
      { $set: { lastLogin: new Date(), updatedAt: new Date() } }
    );

    // Generate token
    const token = generateAdminToken(String(admin._id), admin.tokenVersion || 0);

    res.status(200).json({
      success: true,
      message: 'Login successful',
      token,
      admin: {
        id: admin._id,
        username: admin.username,
        name: admin.name,
        email: admin.email,
        priority: admin.priority,
        lastLogin: admin.lastLogin
      }
    });
  } catch (error) {
    console.error('Admin login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during login'
    });
  }
};

// @route   GET /api/admin-auth/me
// @desc    Get current admin info
// @access  Private (Admin)
exports.getMe = async (req, res) => {
  try {
    const admin = await Admin.findById(req.admin.id);

    res.status(200).json({
      success: true,
      admin: {
        id: admin._id,
        username: admin.username,
        name: admin.name,
        email: admin.email,
        priority: admin.priority,
        lastLogin: admin.lastLogin,
        createdAt: admin.createdAt
      }
    });
  } catch (error) {
    console.error('Get admin error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// @route   POST /api/admin-auth/create
// @desc    Create new admin (Priority 1 only)
// @access  Private (Super Admin)
exports.createAdmin = async (req, res) => {
  try {
    const { username, password, name, email, priority } = req.body;

    // Validate scalar input before it reaches MongoDB query operators.
    if (typeof username !== 'string' || typeof password !== 'string' || !username.trim() || !password) {
      return res.status(400).json({
        success: false,
        message: 'Username and password are required'
      });
    }
    if (username.length > 200 || password.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Username or password is too long'
      });
    }
    const normalizedUsername = username.trim();

    // Check if username already exists
    const existingAdmin = await Admin.findOne({ username: normalizedUsername });
    if (existingAdmin) {
      return res.status(400).json({
        success: false,
        message: 'Username already exists'
      });
    }

    // Ensure new admins cannot have priority 1
    const adminPriority = priority && priority > 1 ? priority : 2;

    // Create admin
    const newAdmin = await Admin.create({
      username: normalizedUsername,
      password,
      name,
      email,
      priority: adminPriority,
      createdBy: req.admin.id
    });

    // Remove password from output
    newAdmin.password = undefined;

    res.status(201).json({
      success: true,
      message: 'Admin created successfully',
      admin: {
        id: newAdmin._id,
        username: newAdmin.username,
        name: newAdmin.name,
        email: newAdmin.email,
        priority: newAdmin.priority
      }
    });
  } catch (error) {
    console.error('Create admin error:', error);
    
    if (error.code === 11000) {
      return res.status(400).json({
        success: false,
        message: 'Username already exists'
      });
    }

    res.status(500).json({
      success: false,
      message: 'Server error while creating admin'
    });
  }
};

// @route   GET /api/admin-auth/list
// @desc    Get all admins (Priority 1 only)
// @access  Private (Super Admin)
exports.listAdmins = async (req, res) => {
  try {
    const admins = await Admin.find()
      .select('-password')
      .populate('createdBy', 'username')
      .sort({ priority: 1, createdAt: 1 });

    res.status(200).json({
      success: true,
      count: admins.length,
      admins: admins.map(admin => ({
        id: admin._id,
        username: admin.username,
        name: admin.name,
        email: admin.email,
        priority: admin.priority,
        isActive: admin.isActive,
        lastLogin: admin.lastLogin,
        createdBy: admin.createdBy,
        createdAt: admin.createdAt
      }))
    });
  } catch (error) {
    console.error('List admins error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error while fetching admins'
    });
  }
};

// @route   PUT /api/admin-auth/:id/deactivate
// @desc    Deactivate admin (Priority 1 only)
// @access  Private (Super Admin)
exports.deactivateAdmin = async (req, res) => {
  try {
    const { id } = req.params;

    // Cannot deactivate priority 1 admin
    const admin = await Admin.findById(id);
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: 'Admin not found'
      });
    }

    if (admin.priority === 1) {
      return res.status(400).json({
        success: false,
        message: 'Cannot deactivate super admin'
      });
    }

    admin.isActive = false;
    await admin.save();

    res.status(200).json({
      success: true,
      message: 'Admin deactivated successfully'
    });
  } catch (error) {
    console.error('Deactivate admin error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};

// @route   POST /api/admin-auth/logout
// @desc    Logout admin
// @access  Private (Admin)
exports.logout = async (req, res) => {
  try {
    if (req.adminTokenJti && req.adminTokenExpiresAt) {
      await AdminTokenBlacklist.updateOne(
        { jti: req.adminTokenJti },
        {
          $setOnInsert: {
            jti: req.adminTokenJti,
            admin: req.admin._id,
            expiresAt: req.adminTokenExpiresAt
          }
        },
        { upsert: true }
      );
    }

    res.status(200).json({
      success: true,
      message: 'Logout successful'
    });
  } catch (error) {
    console.error('Logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error'
    });
  }
};
// @route   POST /api/admin-auth/change-password
// @desc    Rotate the calling admin's password; invalidates every existing session
// @access  Private (any authenticated admin)
// There was no rotation path at all before this endpoint — the publicly
// committed superadmin credential could not be retired through any product
// surface, which is why it stayed live-exploitable for months.
exports.changePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body || {};
    if (typeof currentPassword !== 'string' || typeof newPassword !== 'string' || !currentPassword || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Current and new password are required'
      });
    }
    if (newPassword.length < 12) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 12 characters'
      });
    }
    if (newPassword.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'New password is too long'
      });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must differ from the current password'
      });
    }

    // req.admin was loaded by protectAdmin without the password hash;
    // re-read with it for the verification.
    const admin = await Admin.findById(req.admin._id).select('+password');
    if (!admin) {
      return res.status(404).json({
        success: false,
        message: 'Admin not found'
      });
    }

    const matches = await bcrypt.compare(currentPassword, admin.password || '');
    if (!matches) {
      return res.status(401).json({
        success: false,
        message: 'Current password is incorrect'
      });
    }

    admin.password = newPassword;
    admin.tokenVersion = (admin.tokenVersion || 0) + 1;
    await admin.save();

    // The rotating session keeps working: issue a fresh token at the new
    // version so the operator is not locked out mid-rotation. Every other
    // session — including any an attacker holds — dies on its next request.
    const token = generateAdminToken(String(admin._id), admin.tokenVersion);
    res.json({
      success: true,
      message: 'Password updated. All other sessions have been signed out.',
      token
    });
  } catch (error) {
    console.error('Change password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server error during password change'
    });
  }
};

