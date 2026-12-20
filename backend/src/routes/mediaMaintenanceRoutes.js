const express = require('express');
const { compressImageLibrary } = require('../controllers/mediaMaintenanceController');
const { protectAdmin, requireSuperAdmin } = require('../middleware/adminAuth');

const router = express.Router();

// Compression rewrites the entire image library — superadmin only, never a
// routine admin power. Dry-run is the default; apply is explicit.
router.use(protectAdmin, requireSuperAdmin);
router.post('/compress-library', compressImageLibrary);

module.exports = router;
