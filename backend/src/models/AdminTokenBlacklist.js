const mongoose = require('mongoose');

const adminTokenBlacklistSchema = new mongoose.Schema({
  jti: {
    type: String,
    required: true,
    unique: true,
    index: true,
    minlength: 16,
    maxlength: 100
  },
  admin: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin',
    required: true,
    index: true
  },
  expiresAt: {
    type: Date,
    required: true
  }
}, { timestamps: true });

adminTokenBlacklistSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('AdminTokenBlacklist', adminTokenBlacklistSchema);
