const express = require('express');
const router = express.Router();
const { subscribeBackInStock } = require('../controllers/backInStockController');

// Public signup endpoint — rate-limited at the server level like the other
// public write endpoints (server.js applies the limiter to /api/back-in-stock).
router.post('/', subscribeBackInStock);

module.exports = router;
