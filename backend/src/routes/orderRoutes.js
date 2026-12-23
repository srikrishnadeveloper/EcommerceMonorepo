const express = require('express');
const { protect } = require('../middleware/auth');
const {
  recoverGuestOrderAccess,
  createDirectOrder,
  createUserOrderFromItems,
  createOrderFromCart,
  getMyOrders,
  getOrderById,
  cancelMyOrder,
  getOrderTracking,
  reorderFromOrder,
  getMyOrderStats,
  requestReturn,
  createGuestOrder,
  getGuestOrder,
  getGuestOrderTracking,
  cancelGuestOrder,
  requestGuestReturn
} = require('../controllers/orderController');

const router = express.Router();

// Malformed ids must never reach the query layer: mongoose throws a BSON
// cast error on any non-24-hex string, which surfaced as a bare 500
// 'Server Error' — a customer hitting a truncated order link could not tell
// that apart from the store being down. Proven live 2026-12-24. The param
// hook covers every :id route on this router in one place.
router.param('id', (req, res, next, id) => {
  if (!/^[0-9a-fA-F]{24}$/.test(id)) {
    return res.status(400).json({ success: false, message: 'Invalid order id format' });
  }
  next();
});

// Guest routes (no auth required)
router.post('/guest', createGuestOrder);
router.get('/guest', (req, res) => res.status(405).json({ success: false, message: 'Use POST /api/orders/guest to place a guest order.' }));
router.post('/guest/recover', recoverGuestOrderAccess);
router.get('/guest/:id', getGuestOrder);
router.get('/guest/:id/tracking', getGuestOrderTracking);
router.post('/guest/:id/cancel', cancelGuestOrder);
router.post('/guest/:id/return', requestGuestReturn);

router.use(protect);

// Create order directly from product selection
router.post('/direct', createDirectOrder);

// Authenticated multi-item checkout mirroring the guest flow
router.post('/items', createUserOrderFromItems);

// Create order from the current cart
router.post('/', createOrderFromCart);

// Get my orders
router.get('/', getMyOrders);

// Get order statistics
router.get('/stats/overview', getMyOrderStats);

// Get order tracking information
router.get('/:id/tracking', getOrderTracking);

// Request return for an order
router.post('/:id/return', requestReturn);

// Create reorder from existing order
router.post('/:id/reorder', reorderFromOrder);

// Get specific order by id
router.get('/:id', getOrderById);

// Cancel my order (if pending)
router.patch('/:id/cancel', cancelMyOrder);

module.exports = router;







