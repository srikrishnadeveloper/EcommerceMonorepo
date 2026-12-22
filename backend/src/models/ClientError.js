const mongoose = require('mongoose');

// Client-side crash telemetry. The store previously had zero visibility into
// frontend failures: a render crash (like the missing-rating TypeError) could
// cost sales for weeks with nobody aware. Entries are grouped by a content
// hash so a crashing loop increments one row instead of flooding the
// collection, and rows expire — telemetry is operationally valuable for
// weeks, not forever, and an unbounded public-write collection is a storage
// abuse vector.
const clientErrorSchema = new mongoose.Schema({
  message: {
    type: String,
    required: true,
    trim: true,
    maxlength: [500, 'message must be at most 500 characters']
  },
  stack: {
    type: String,
    trim: true,
    maxlength: [4000, 'stack must be at most 4000 characters'],
    default: ''
  },
  componentStack: {
    type: String,
    trim: true,
    maxlength: [2000, 'componentStack must be at most 2000 characters'],
    default: ''
  },
  url: {
    type: String,
    trim: true,
    maxlength: [500, 'url must be at most 500 characters'],
    default: ''
  },
  userAgent: {
    type: String,
    trim: true,
    maxlength: [300, 'userAgent must be at most 300 characters'],
    default: ''
  },
  // Grouping key: identical crashes from many sessions share one document
  // with an incrementing count. Not cryptographic — just a dedupe hash.
  hash: {
    type: String,
    required: true,
    index: true
  },
  count: {
    type: Number,
    default: 1,
    min: 1
  },
  firstSeenAt: {
    type: Date,
    default: Date.now
  },
  lastSeenAt: {
    type: Date,
    default: Date.now
  },
  createdAt: {
    type: Date,
    default: Date.now
  }
});

clientErrorSchema.index({ lastSeenAt: -1 });
// Telemetry decays: a crash not seen for 45 days is either fixed or so rare
// it no longer earns storage.
clientErrorSchema.index({ lastSeenAt: 1 }, { expireAfterSeconds: 45 * 24 * 3600 });

module.exports = mongoose.model('ClientError', clientErrorSchema);
