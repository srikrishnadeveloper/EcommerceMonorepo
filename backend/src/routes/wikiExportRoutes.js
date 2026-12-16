const express = require('express');
const { exportDailyDigest } = require('../controllers/wikiExportController');
const { protectAdmin } = require('../middleware/adminAuth');

const router = express.Router();
router.use(protectAdmin);
router.get('/daily', exportDailyDigest);
router.post('/daily', exportDailyDigest);

module.exports = router;
