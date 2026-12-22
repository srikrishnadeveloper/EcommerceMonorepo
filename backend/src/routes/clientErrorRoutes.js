const express = require('express');
const router = express.Router();
const { reportClientError, listClientErrors, deleteClientError } = require('../controllers/clientErrorController');
const { protectAdmin } = require('../middleware/adminAuth');

// Public crash-report intake. Rate limiting lives at the server level
// (server.js applies clientErrorLimiter to /api/client-errors) — applying it
// here too would count every report twice.
router.post('/', reportClientError);

// Admin visibility into storefront crashes.
router.get('/', protectAdmin, listClientErrors);
router.delete('/:id', protectAdmin, deleteClientError);

module.exports = router;
