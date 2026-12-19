const mongoose = require('mongoose');

const recipientSchema = new mongoose.Schema({
  email: {
    type: String,
    required: true,
    lowercase: true,
    trim: true,
    maxlength: 254,
  },
  name: {
    type: String,
    trim: true,
    maxlength: 200,
    default: '',
  },
  status: {
    type: String,
    enum: ['pending', 'sent', 'failed', 'suppressed'],
    default: 'pending',
  },
  attempts: {
    type: Number,
    default: 0,
    min: 0,
  },
  error: {
    type: String,
    maxlength: 500,
  },
  messageId: String,
  sentAt: Date,
}, { _id: false });

const emailCampaignSchema = new mongoose.Schema({
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Admin',
  },
  templateKey: {
    type: String,
    maxlength: 50,
    default: 'custom',
  },
  subject: {
    type: String,
    required: true,
    maxlength: 300,
  },
  title: {
    type: String,
    maxlength: 500,
    default: '',
  },
  html: {
    type: String,
    required: true,
    maxlength: 100000,
  },
  textContent: {
    type: String,
    required: true,
    maxlength: 50000,
  },
  recipients: {
    type: [recipientSchema],
    default: [],
  },
  total: {
    type: Number,
    default: 0,
    min: 0,
  },
  sent: {
    type: Number,
    default: 0,
    min: 0,
  },
  failed: {
    type: Number,
    default: 0,
    min: 0,
  },
  status: {
    type: String,
    enum: ['pending', 'processing', 'completed', 'completed_with_errors', 'failed'],
    default: 'pending',
    index: true,
  },
  processingOwner: {
    type: String,
    maxlength: 100,
  },
  processingLeaseExpiresAt: Date,
  startedAt: Date,
  completedAt: Date,
}, { timestamps: true });

emailCampaignSchema.index({ createdAt: -1 });

module.exports = mongoose.model('EmailCampaign', emailCampaignSchema);
