// Superadmin-triggered image-library compression. Converts the ops-runbook
// shell step into an audited UI action: compressing the MongoDB image library
// needs only database access, which the backend already has — there was never
// a reason to require shell surgery on the host.
//
// Safety shape: dry-run by default (apply must be explicitly true), honest
// per-file reporting, no partial-failure opacity — every failure is named.

const mongoose = require('mongoose');
const { compressLibrary } = require('../utils/imageCompression');

// @route   POST /api/admin/media/compress-library
// @desc    Recompress the MongoDB image library (webp q80, max 1600px)
// @access  Private (Superadmin)
exports.compressImageLibrary = async (req, res) => {
  try {
    const apply = req.body?.apply === true;
    const db = mongoose.connection.db;
    if (!db) return res.status(503).json({ success: false, message: 'Database not connected' });
    const report = await compressLibrary(db, { apply });
    const savingsPct = report.totalBefore > 0 ? Math.round((1 - report.totalAfter / report.totalBefore) * 100) : 0;
    return res.json({
      success: true,
      data: {
        mode: apply ? 'apply' : 'dry-run',
        scanned: report.scanned,
        converted: report.converted,
        skipped: report.skipped,
        failed: report.failed,
        totalBeforeBytes: report.totalBefore,
        totalAfterBytes: report.totalAfter,
        savingsPercent: savingsPct,
        results: report.results,
      },
    });
  } catch (err) {
    console.error('[media-maintenance] compression failed:', err);
    return res.status(500).json({ success: false, message: 'Compression run failed', error: err.message });
  }
};
