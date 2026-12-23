const User = require('../models/User');
const { isValidEmail } = require('../utils/inputValidation');
const PendingVerification = require('../models/PendingVerification');
const UserTokenBlacklist = require('../models/UserTokenBlacklist');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { sendEmail } = require('../utils/email');
const { getSiteBranding } = require('../utils/orderEmails');
const { OTP_MAX_ATTEMPTS, generateOtp, hashOtp, otpMatches } = require('../utils/otp');

const USER_TOKEN_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

const signUserToken = (user) => jwt.sign(
  { id: user._id, type: 'user', jti: crypto.randomUUID() },
  process.env.JWT_SECRET,
  { expiresIn: USER_TOKEN_EXPIRES_IN, audience: 'user' }
);

const isNonEmptyString = (value, maxLength = 1000) => (
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
);


// @desc    Send OTP for email verification (before registration)
// @route   POST /api/auth/send-otp
// @access  Public
const sendOTP = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isNonEmptyString(email, 254)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address'
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists. Please login instead.'
      });
    }

    // Generate 6-digit OTP
    const otp = generateOtp();
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000); // 10 minutes

    // Store hashed OTP
    const hashedOTP = hashOtp(otp);

    // Store in MongoDB so verification survives restarts/multiple instances.
    await PendingVerification.findOneAndUpdate(
      { email: email.toLowerCase() },
      { otp: hashedOTP, otpExpires, verified: false, attempts: 0 },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Email content
    const message = `Your verification code is: ${otp}\n\nThis code will expire in 10 minutes.\n\nIf you didn't request this code, please ignore this email.`;
    
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #000; margin: 0; font-size: 24px;">Email Verification</h1>
        </div>
        
        <p style="color: #333; font-size: 16px; line-height: 1.5;">
          Welcome! Please use the verification code below to complete your registration:
        </p>
        
        <div style="text-align: center; margin: 30px 0;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 20px 40px; border-radius: 10px; display: inline-block;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #fff;">${otp}</span>
          </div>
        </div>
        
        <p style="color: #666; font-size: 14px; text-align: center;">
          This code will expire in <strong>10 minutes</strong>.
        </p>
        
        <hr style="border: none; border-top: 1px solid #eee; margin: 30px 0;">
        
        <p style="color: #999; font-size: 12px; text-align: center;">
          If you didn't request this verification code, please ignore this email.
        </p>
      </div>
    `;

    // Send email
    const branding = await getSiteBranding();
    const emailResult = await sendEmail({
      email,
      subject: `Your Verification Code - ${branding.companyName}`,
      message,
      html
    });

    if (!emailResult.success) {
      if (process.env.NODE_ENV === 'development' || process.env.ALLOW_DEV_OTP === 'true') {
        console.warn(`OTP email delivery failed in development. Fallback OTP for ${email}: ${otp}`);
        return res.status(200).json({
          success: true,
          message: 'Verification code generated (email delivery unavailable in development mode).',
          devOtp: otp
        });
      }

      await PendingVerification.deleteOne({ email: email.toLowerCase() });
      return res.status(500).json({
        success: false,
        message: 'Failed to send verification email. Please try again.'
      });
    }

    res.status(200).json({
      success: true,
      message: 'Verification code sent to your email'
    });
  } catch (error) {
    console.error('Send OTP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Verify OTP
// @route   POST /api/auth/verify-otp
// @access  Public
const verifyOTP = async (req, res) => {
  try {
    const { email, otp } = req.body;

    if (!isNonEmptyString(email, 254) || !isNonEmptyString(otp, 20)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid email and OTP values'
      });
    }

    const pending = await PendingVerification.findOne({ email: email.toLowerCase() });

    if (!pending) {
      return res.status(400).json({
        success: false,
        message: 'No verification pending for this email. Please request a new code.'
      });
    }

    if (pending.otpExpires.getTime() < Date.now()) {
      await PendingVerification.deleteOne({ email: email.toLowerCase() });
      return res.status(400).json({
        success: false,
        message: 'Verification code has expired. Please request a new code.'
      });
    }

    // Verify OTP with a bounded attempt count. Exhausted entries are removed,
    // forcing a fresh code rather than allowing distributed brute-force retries.
    if ((pending.attempts || 0) >= OTP_MAX_ATTEMPTS) {
      await PendingVerification.deleteOne({ email: email.toLowerCase() });
      return res.status(429).json({
        success: false,
        message: 'Too many invalid verification attempts. Please request a new code.'
      });
    }

    if (!otpMatches(pending.otp, otp)) {
      pending.attempts = (pending.attempts || 0) + 1;
      if (pending.attempts >= OTP_MAX_ATTEMPTS) {
        await PendingVerification.deleteOne({ email: email.toLowerCase() });
        return res.status(429).json({
          success: false,
          message: 'Too many invalid verification attempts. Please request a new code.'
        });
      }
      await pending.save();
      return res.status(400).json({
        success: false,
        message: 'Invalid verification code. Please try again.'
      });
    }

    // Mark as verified
    pending.verified = true;
    pending.attempts = 0;
    await pending.save();

    res.status(200).json({
      success: true,
      message: 'Email verified successfully. You can now complete your registration.'
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Resend OTP
// @route   POST /api/auth/resend-otp
// @access  Public
const resendOTP = async (req, res) => {
  try {
    const { email } = req.body;

    if (!isNonEmptyString(email, 254)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address'
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists.'
      });
    }

    // Generate new OTP
    const otp = generateOtp();
    const otpExpires = new Date(Date.now() + 10 * 60 * 1000);

    const hashedOTP = hashOtp(otp);

    await PendingVerification.findOneAndUpdate(
      { email: email.toLowerCase() },
      { otp: hashedOTP, otpExpires, verified: false, attempts: 0 },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    // Email content
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
        <div style="text-align: center; margin-bottom: 30px;">
          <h1 style="color: #000; margin: 0; font-size: 24px;">Email Verification</h1>
        </div>
        
        <p style="color: #333; font-size: 16px; line-height: 1.5;">
          Here is your new verification code:
        </p>
        
        <div style="text-align: center; margin: 30px 0;">
          <div style="background: linear-gradient(135deg, #667eea 0%, #764ba2 100%); padding: 20px 40px; border-radius: 10px; display: inline-block;">
            <span style="font-size: 32px; font-weight: bold; letter-spacing: 8px; color: #fff;">${otp}</span>
          </div>
        </div>
        
        <p style="color: #666; font-size: 14px; text-align: center;">
          This code will expire in <strong>10 minutes</strong>.
        </p>
      </div>
    `;

    const resendBranding = await getSiteBranding();
    const emailResult = await sendEmail({
      email,
      subject: `Your New Verification Code - ${resendBranding.companyName}`,
      message: `Your new verification code is: ${otp}`,
      html
    });

    if (!emailResult.success) {
      if (process.env.NODE_ENV === 'development' || process.env.ALLOW_DEV_OTP === 'true') {
        console.warn(`Resend OTP email delivery failed in development. Fallback OTP for ${email}: ${otp}`);
        return res.status(200).json({
          success: true,
          message: 'Verification code regenerated (email delivery unavailable in development mode).',
          devOtp: otp
        });
      }

      return res.status(500).json({
        success: false,
        message: 'Failed to send verification email. Please try again.'
      });
    }

    res.status(200).json({
      success: true,
      message: 'New verification code sent to your email'
    });
  } catch (error) {
    console.error('Resend OTP error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Sign up user
// @route   POST /api/auth/signup
// @access  Public
const signup = async (req, res) => {
  try {
    const { name, email, password, passwordConfirm } = req.body;

    // Basic input validations for clearer client feedback
    if (!isNonEmptyString(name, 200) || !isNonEmptyString(email, 254) || typeof password !== 'string' || typeof passwordConfirm !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid name, email, password, and passwordConfirm values'
      });
    }

    if (password.length < 8 || password.length > 500 || passwordConfirm.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long'
      });
    }

    if (password !== passwordConfirm) {
      return res.status(400).json({
        success: false,
        message: 'Passwords do not match'
      });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({
        success: false,
        message: 'User with this email already exists'
      });
    }

    // Check if email was verified via OTP
    const pending = await PendingVerification.findOne({ email: email.toLowerCase() });
    if (!pending || !pending.verified || pending.otpExpires < Date.now()) {
      if (pending && pending.otpExpires < Date.now()) await PendingVerification.deleteOne({ email: email.toLowerCase() });
      return res.status(400).json({
        success: false,
        message: 'Please verify your email first before completing registration'
      });
    }

    // Create new user with verified email
    const user = await User.create({
      name,
      email: email.toLowerCase(),
      password,
      passwordConfirm,
      emailVerified: true,
      emailVerifiedAt: new Date()
    });

    // Clean up pending verification
    await PendingVerification.deleteOne({ email: email.toLowerCase() });

    // Generate JWT token
    const token = signUserToken(user);

    // Remove password from output
    user.password = undefined;

    res.status(201).json({
      success: true,
      token,
      data: user
    });
  } catch (error) {
    console.error('Signup error:', error);
    // Handle common validation errors explicitly
    if (error && error.name === 'ValidationError') {
      const messages = Object.values(error.errors || {}).map((e) => e.message);
      return res.status(400).json({ success: false, message: messages.join('. ') || 'Invalid input' });
    }
    if (error && error.code === 11000) {
      return res.status(400).json({ success: false, message: 'Duplicate field value. Please use another value.' });
    }
    return res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Login user
// @route   POST /api/auth/login
// @access  Public
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate scalar input before it reaches bcrypt or MongoDB query APIs.
    if (!isNonEmptyString(email, 254) || !isNonEmptyString(password, 500)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid email and password values'
      });
    }
    const normalizedEmail = email.trim().toLowerCase();

    // Check if user exists && password is correct
    const user = await User.findOne({ email: normalizedEmail }).select('+password');
    if (!user || !(await user.correctPassword(password, user.password))) {
      return res.status(401).json({
        success: false,
        message: 'Incorrect email or password'
      });
    }

    // Generate JWT token
    const token = signUserToken(user);

    // Remove password from output
    user.password = undefined;

    res.status(200).json({
      success: true,
      token,
      data: user
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Forgot password
// @route   POST /api/auth/forgotPassword
// @access  Public
const forgotPassword = async (req, res) => {
  try {
    const { email } = req.body;

    // Type-validate before coercion: String(['x@y.com']) is 'x@y.com' — the
    // coercion-garbage class. Response stays uniformly anti-enumeration either way.
    if (email != null && typeof email !== 'string') {
      return res.status(200).json({
        success: true,
        message: 'If an account exists for this email, a password reset link has been sent.'
      });
    }
    // Get user based on email
    const user = await User.findOne({ email: String(email || '').trim().toLowerCase() });
    if (!user) {
      // Do not disclose whether an account exists for the address.
      return res.status(200).json({
        success: true,
        message: 'If an account exists for this email, a password reset link has been sent.'
      });
    }

    // Generate random reset token
    const resetToken = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });

    // Create reset URL - use frontend URL for the reset page
    const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5177';
    const resetUrl = `${frontendUrl}/reset-password/${resetToken}`;

    // Email content
    const message = `You requested a password reset. Click the link below to reset your password:\n\n${resetUrl}\n\nThis link will expire in 10 minutes.\n\nIf you didn't request this, please ignore this email.`;
    
    const html = `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: #333;">Password Reset Request</h2>
        <p>You requested a password reset for your account.</p>
        <p>Click the button below to reset your password:</p>
        <div style="text-align: center; margin: 30px 0;">
          <a href="${resetUrl}" 
             style="background-color: #000; color: #fff; padding: 12px 24px; text-decoration: none; border-radius: 6px; display: inline-block;">
            Reset Password
          </a>
        </div>
        <p style="color: #666; font-size: 14px;">This link will expire in 10 minutes.</p>
        <p style="color: #666; font-size: 14px;">If you didn't request this, please ignore this email.</p>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
        <p style="color: #999; font-size: 12px;">If the button doesn't work, copy and paste this link into your browser:</p>
        <p style="color: #999; font-size: 12px; word-break: break-all;">${resetUrl}</p>
      </div>
    `;

    try {
      // Send email
      const emailResult = await sendEmail({
        email: user.email,
        subject: 'Password Reset Request (Valid for 10 minutes)',
        message,
        html
      });

      if (!emailResult.success) {
        // If email fails, clear the reset token
        user.passwordResetToken = undefined;
        user.passwordResetExpires = undefined;
        await user.save({ validateBeforeSave: false });

        return res.status(500).json({
          success: false,
          message: 'Failed to send password reset email. Please try again later.'
        });
      }

      res.status(200).json({
        success: true,
        message: 'If an account exists for this email, a password reset link has been sent.'
      });
    } catch (emailError) {
      // If email fails, clear the reset token
      user.passwordResetToken = undefined;
      user.passwordResetExpires = undefined;
      await user.save({ validateBeforeSave: false });

      console.error('Email sending error:', emailError);
      return res.status(500).json({
        success: false,
        message: 'Failed to send password reset email. Please try again later.'
      });
    }
  } catch (error) {
    console.error('Forgot password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Reset password
// @route   PATCH /api/auth/resetPassword/:token
// @access  Public
const resetPassword = async (req, res) => {
  try {
    const { token } = req.params;
    const { password, passwordConfirm } = req.body;

    if (!isNonEmptyString(token, 500) || typeof password !== 'string' || typeof passwordConfirm !== 'string' || password.length < 8 || password.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid reset token and password values'
      });
    }

    // Get user based on token
    const hashedToken = crypto
      .createHash('sha256')
      .update(token)
      .digest('hex');

    const user = await User.findOne({
      passwordResetToken: hashedToken,
      passwordResetExpires: { $gt: Date.now() }
    });

    if (!user) {
      return res.status(400).json({
        success: false,
        message: 'Token is invalid or has expired'
      });
    }

    // Set new password
    user.password = password;
    user.passwordConfirm = passwordConfirm;
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    await user.save();

    // Generate JWT token
    const jwtToken = signUserToken(user);

    // Remove password from output
    user.password = undefined;

    res.status(200).json({
      success: true,
      token: jwtToken,
      data: user
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get current user
// @route   GET /api/auth/me
// @access  Private
const getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    
    res.status(200).json({
      success: true,
      data: user
    });
  } catch (error) {
    console.error('Get me error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Update user profile
// @route   PATCH /api/auth/updateMe
// @access  Private
const updateMe = async (req, res) => {
  try {
    const { name, email } = req.body;

    if ((name !== undefined && !isNonEmptyString(name, 200)) || (email !== undefined && !isNonEmptyString(email, 254))) {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid profile values'
      });
    }

    const normalizedEmail = email ? email.trim().toLowerCase() : undefined;
    if (normalizedEmail && !isValidEmail(normalizedEmail)) {
      return res.status(400).json({
        success: false,
        message: 'Please provide a valid email address'
      });
    }

    // Create filtered object. Changing the login email invalidates the prior
    // verification state instead of transferring trust to an unverified inbox.
    const filteredBody = {};
    let clearEmailVerifiedAt = false;
    if (name) filteredBody.name = name.trim();
    if (normalizedEmail) {
      filteredBody.email = normalizedEmail;
      const currentUser = await User.findById(req.user.id).select('email');
      if (!currentUser || currentUser.email !== normalizedEmail) {
        filteredBody.emailVerified = false;
        clearEmailVerifiedAt = true;
      }
    }

    const updateOperation = { $set: filteredBody };
    if (clearEmailVerifiedAt) updateOperation.$unset = { emailVerifiedAt: '' };

    // Update user document
    const updatedUser = await User.findByIdAndUpdate(
      req.user.id,
      updateOperation,
      {
        new: true,
        runValidators: true
      }
    );

    res.status(200).json({
      success: true,
      data: updatedUser
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account with this email already exists'
      });
    }
    console.error('Update me error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Logout and revoke current user token
// @route   POST /api/auth/logout
// @access  Private
const logout = async (req, res) => {
  try {
    if (req.userTokenJti && req.userTokenExpiresAt) {
      await UserTokenBlacklist.updateOne(
        { jti: req.userTokenJti },
        {
          $setOnInsert: {
            jti: req.userTokenJti,
            user: req.user._id,
            expiresAt: req.userTokenExpiresAt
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
    console.error('User logout error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Update password
// @route   PATCH /api/auth/updatePassword
// @access  Private
const updatePassword = async (req, res) => {
  try {
    const { currentPassword, newPassword, newPasswordConfirm } = req.body;

    if (!isNonEmptyString(currentPassword, 500) || typeof newPassword !== 'string' || typeof newPasswordConfirm !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Please provide valid password values'
      });
    }

    // Length failures deserve a specific message: a user whose new password is
    // too short must be told WHY, not handed a generic validation error
    // (surfaced by the browser-driven verification lane).
    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 8 characters long'
      });
    }
    if (newPassword.length > 500) {
      return res.status(400).json({
        success: false,
        message: 'New password is too long'
      });
    }

    // Input problems must be 400s with honest copy, not generic 500s: the
    // mongoose 'Passwords are not the same!' validation otherwise surfaces
    // as 'Server Error' for what is a user-input problem (direct-API lane).
    if (newPassword !== newPasswordConfirm) {
      return res.status(400).json({
        success: false,
        message: 'New passwords do not match'
      });
    }
    if (newPassword === currentPassword) {
      return res.status(400).json({
        success: false,
        message: 'New password must be different from your current password'
      });
    }

    // Get user from collection
    const user = await User.findById(req.user.id).select('+password');

    // Check current password
    if (!(await user.correctPassword(currentPassword, user.password))) {
      return res.status(401).json({
        success: false,
        message: 'Your current password is incorrect'
      });
    }

    // Update password
    user.password = newPassword;
    user.passwordConfirm = newPasswordConfirm;
    await user.save();

    // Generate JWT token
    const token = signUserToken(user);

    // Remove password from output
    user.password = undefined;

    res.status(200).json({
      success: true,
      token,
      data: user
    });
  } catch (error) {
    console.error('Update password error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};


// Permanently delete (anonymize) the customer's own account. Orders are
// legal/tax business records and survive — the erasure covers everything
// that identifies the person: name, contact channels, addresses, cart,
// wishlist, credentials and every live session. The email is scrambled to a
// unique invalid address so the account can never be signed into again and
// the original address is free for a future signup.
// @desc    Export all personal data the store holds (DPDP Act data access)
// @route   GET /api/auth/my-data
// @access  Private
// India's DPDP Act gives customers the right to access information about their
// personal data. Deletion without portability is half the compliance story —
// this is the other half. Everything customer-identifying, aggregated in one
// honest document: profile, addresses, orders, reviews, wishlist. Password
// hashes and internal flags are never exported. Sessions/tokens are not data
// ABOUT the customer in the portable sense and are excluded by design.
const exportMyData = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).lean();
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    const Order = require('../models/Order');
    const Review = require('../models/Review');
    const [orders, reviews] = await Promise.all([
      Order.find({ user: user._id }).select('-__v').lean(),
      Review.find({ user: user._id }).select('-__v').lean(),
    ]);
    const exportDoc = {
      exportedAt: new Date().toISOString(),
      account: {
        name: user.name,
        email: user.email,
        phone: user.phone,
        createdAt: user.createdAt,
        addresses: user.addresses || [],
        emailVerified: !!user.emailVerified,
      },
      orders: orders.map((o) => ({
        orderNumber: o.orderNumber,
        status: o.status,
        paymentStatus: o.paymentStatus,
        items: o.items,
        total: o.total,
        shippingAddress: o.shippingAddress,
        createdAt: o.createdAt,
      })),
      reviews: reviews.map((r) => ({
        product: r.product,
        rating: r.rating,
        title: r.title,
        comment: r.comment,
        createdAt: r.createdAt,
      })),
      wishlist: user.wishlist || [],
    };
    res.setHeader('Content-Disposition', `attachment; filename="nutrinuts-my-data-${Date.now()}.json"`);
    res.json(exportDoc);
  } catch (error) {
    console.error('Error exporting user data:', error);
    res.status(500).json({ success: false, message: 'Server Error' });
  }
};

const deleteAccount = async (req, res) => {
  try {
    const { currentPassword, confirmEmail } = req.body || {};
    const user = await User.findById(req.user.id).select('+password');
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }

    // Gate: password for password accounts, exact-email confirmation for
    // OTP-only accounts that never set one. Either way, an irreversible
    // action requires a proof only the account owner can produce.
    const hasPassword = typeof user.password === 'string' && user.password.length > 0;
    if (hasPassword) {
      if (!isNonEmptyString(currentPassword, 500) || !(await user.correctPassword(currentPassword, user.password))) {
        return res.status(401).json({ success: false, message: 'Password is incorrect' });
      }
    } else {
      if (typeof confirmEmail !== 'string' || confirmEmail.trim().toLowerCase() !== String(user.email).toLowerCase()) {
        return res.status(400).json({ success: false, message: 'Type your account email exactly to confirm deletion' });
      }
    }

    const originalEmail = String(user.email || '');
    const scrambledEmail = `deleted-${user._id}@deleted.invalid`;
    const randomSecret = crypto.randomBytes(48).toString('hex');

    user.name = 'Deleted user';
    user.email = scrambledEmail;
    user.phone = undefined;
    user.phoneVerified = false;
    user.phoneVerifiedAt = undefined;
    user.emailVerified = false;
    user.emailVerifiedAt = undefined;
    user.addresses = [];
    user.cart = [];
    user.cartUpdatedAt = null;
    user.wishlist = [];
    user.passwordResetToken = undefined;
    user.passwordResetExpires = undefined;
    user.password = randomSecret; // pre-save hook rehashes — unmatchable
    user.passwordChangedAt = new Date(); // invalidates every outstanding session token
    await user.save();

    // Exact invalidation for the token performing the deletion: JWT iat has
    // one-second granularity, so a token issued in the same second as the
    // deletion would otherwise survive the passwordChangedAt boundary. Every
    // other session is covered by the timestamp.
    try {
      if (req.userTokenJti && req.userTokenExpiresAt) {
        await UserTokenBlacklist.updateOne(
          { jti: req.userTokenJti },
          { $setOnInsert: { jti: req.userTokenJti, user: user._id, expiresAt: req.userTokenExpiresAt } },
          { upsert: true }
        );
      }
    } catch (e) { /* best-effort — the timestamp boundary already covers the practical case */ }

    // Marketing suppression: the scrambled account must receive nothing, and
    // if the original email was ever on the newsletter list it goes quiet too.
    try {
      const EmailSuppression = require('../models/EmailSuppression');
      if (originalEmail) {
        await EmailSuppression.updateOne(
          { email: String(originalEmail).toLowerCase() },
          { $set: { email: String(originalEmail).toLowerCase(), source: 'account-deletion', createdAt: new Date() } },
          { upsert: true }
        );
      }
    } catch (e) { /* suppression is best-effort — never block erasure on it */ }

    return res.status(200).json({
      success: true,
      message: 'Your account has been permanently deleted. Order records are retained as required for tax and legal purposes, but nothing that identifies you remains on the account.'
    });
  } catch (error) {
    console.error('Delete account error:', error);
    return res.status(500).json({ success: false, message: 'Could not delete the account' });
  }
};

module.exports = {
  sendOTP,
  verifyOTP,
  resendOTP,
  signup,
  login,
  forgotPassword,
  resetPassword,
  getMe,
  updateMe,
  updatePassword,
  deleteAccount,
  exportMyData,
  logout
};
