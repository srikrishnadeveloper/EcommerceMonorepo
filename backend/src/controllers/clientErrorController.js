const crypto = require('crypto');
const ClientError = require('../models/ClientError');

// Strip anything shaped like an email address or a long token before storage:
// crash payloads can incidentally carry user data inside URLs or messages,
// and telemetry has no legitimate need for it.
const scrub = (value, cap) => {
  if (typeof value !== 'string') return '';
  return value
    .slice(0, cap)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]')
    .replace(/[A-Za-z0-9_-]{32,}/g, '[token]');
};

const reportClientError = async (req, res) => {
  try {
    const { message, stack, componentStack, url, userAgent } = req.body || {};
    if (typeof message !== 'string' || message.trim().length === 0) {
      return res.status(400).json({ success: false, message: 'message is required' });
    }

    const clean = {
      message: scrub(message, 500).trim(),
      stack: scrub(stack, 4000),
      componentStack: scrub(componentStack, 2000),
      url: scrub(url, 500),
      userAgent: scrub(userAgent, 300),
    };
    if (!clean.message) {
      return res.status(400).json({ success: false, message: 'message is required' });
    }

    // Group identical crashes: the hash covers message + first meaningful
    // stack frame + page path, so the same defect from a thousand sessions
    // is one row with a count, not a thousand rows.
    const firstFrame = (clean.stack.split('\n')[1] || '').trim();
    const hash = crypto
      .createHash('sha256')
      .update(`${clean.message}|${firstFrame}|${clean.url}`)
      .digest('hex')
      .slice(0, 24);

    const now = new Date();
    const updated = await ClientError.findOneAndUpdate(
      { hash },
      {
        $set: {
          message: clean.message,
          stack: clean.stack,
          componentStack: clean.componentStack,
          url: clean.url,
          userAgent: clean.userAgent,
          lastSeenAt: now,
        },
        $inc: { count: 1 },
        $setOnInsert: { hash, firstSeenAt: now, createdAt: now },
      },
      { upsert: true, returnDocument: 'after' }
    );

    return res.status(201).json({ success: true, data: { id: updated._id } });
  } catch (error) {
    console.error('client error report failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not record error' });
  }
};

const listClientErrors = async (req, res) => {
  try {
    const errors = await ClientError.find({})
      .sort({ lastSeenAt: -1 })
      .limit(200)
      .lean();
    return res.json({ success: true, data: errors });
  } catch (error) {
    console.error('client error list failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not load errors' });
  }
};

const deleteClientError = async (req, res) => {
  try {
    const deleted = await ClientError.findByIdAndDelete(req.params.id);
    if (!deleted) {
      return res.status(404).json({ success: false, message: 'Error entry not found' });
    }
    return res.json({ success: true, data: {} });
  } catch (error) {
    console.error('client error delete failed:', error.message);
    return res.status(500).json({ success: false, message: 'Could not delete error' });
  }
};

module.exports = { reportClientError, listClientErrors, deleteClientError, scrub };
