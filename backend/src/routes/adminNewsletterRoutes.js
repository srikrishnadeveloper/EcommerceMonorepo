const express = require('express');
const router = express.Router();
const mongoose = require('mongoose');
const NewsletterSubscription = require('../models/NewsletterSubscription');
const EmailSuppression = require('../models/EmailSuppression');
const { protectAdmin } = require('../middleware/adminAuth');

// Subscriber management surface (2026-12-23): subscribers could previously be
// captured and bulk-mailed but never inspected, removed, or exported — the
// owner could not honor a manual removal request. These endpoints close that.
router.use(protectAdmin);

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// GET / — paginated, searchable list with live suppression status
router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 50));
    const search = typeof req.query.search === 'string' ? req.query.search.trim().slice(0, 200) : '';

    const query = search ? { email: { $regex: escapeRegExp(search), $options: 'i' } } : {};
    const [rows, total, suppressedRows] = await Promise.all([
      NewsletterSubscription.find(query).sort({ subscribedAt: -1 }).skip((page - 1) * limit).limit(limit).lean(),
      NewsletterSubscription.countDocuments(query),
      EmailSuppression.find({}).select('email unsubscribedAt').lean(),
    ]);
    const suppressed = new Map(suppressedRows.map((r) => [r.email, r.unsubscribedAt]));

    const data = rows.map((row) => {
      const unsubscribedAt = suppressed.get(row.email) || null;
      // A signup postdating the unsubscribe is a re-opt-in — same rule the
      // send path enforces, so the displayed status matches mailing reality.
      const active = !unsubscribedAt || (row.subscribedAt && row.subscribedAt > unsubscribedAt);
      return {
        _id: row._id,
        email: row.email,
        source: row.source,
        subscribedAt: row.subscribedAt,
        status: active ? 'active' : 'unsubscribed',
        unsubscribedAt: active ? null : unsubscribedAt,
      };
    });

    res.status(200).json({
      success: true,
      data,
      total,
      page,
      pages: Math.ceil(total / limit),
    });
  } catch (error) {
    console.error('Newsletter subscriber list error:', error);
    res.status(500).json({ success: false, message: 'Failed to load subscribers' });
  }
});

// GET /export — CSV of everything, before the pagination branch sees the path
router.get('/export', async (req, res) => {
  try {
    const rows = await NewsletterSubscription.find({}).sort({ subscribedAt: -1 }).lean();
    const suppressedRows = await EmailSuppression.find({}).select('email unsubscribedAt').lean();
    const suppressed = new Map(suppressedRows.map((r) => [r.email, r.unsubscribedAt]));
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    const lines = ['email,source,subscribedAt,status'];
    for (const row of rows) {
      const unsubscribedAt = suppressed.get(row.email) || null;
      const active = !unsubscribedAt || (row.subscribedAt && row.subscribedAt > unsubscribedAt);
      lines.push([esc(row.email), esc(row.source), esc(row.subscribedAt ? row.subscribedAt.toISOString() : ''), esc(active ? 'active' : 'unsubscribed')].join(','));
    }
    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', `attachment; filename="newsletter-subscribers-${new Date().toISOString().slice(0, 10)}.csv"`);
    res.status(200).send(lines.join('\n'));
  } catch (error) {
    console.error('Newsletter export error:', error);
    res.status(500).json({ success: false, message: 'Failed to export subscribers' });
  }
});

// DELETE /:id — manual removal honoring a subscriber request. The suppression
// list is append-only and untouched: if they were suppressed, they stay
// suppressed (deletion must never resurrect mailing).
router.delete('/:id', async (req, res) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
      return res.status(400).json({ success: false, message: 'Invalid subscriber ID' });
    }
    const row = await NewsletterSubscription.findByIdAndDelete(req.params.id);
    if (!row) {
      return res.status(404).json({ success: false, message: 'Subscriber not found' });
    }
    res.status(200).json({ success: true, message: `Removed ${row.email} from the subscriber list` });
  } catch (error) {
    console.error('Newsletter delete error:', error);
    res.status(500).json({ success: false, message: 'Failed to remove subscriber' });
  }
});

module.exports = router;
