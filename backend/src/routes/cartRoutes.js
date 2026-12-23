// ARCHITECTURE NOTE (2026-12-23): the production storefront does NOT use these
// endpoints — its cart is entirely browser-local (localStorage) for guests and
// signed-in users alike. These routes are fully functional and tested, but any
// validation added HERE does not protect the storefront flow: enforcement for
// the real money path lives in (a) frontend/src/services/cartService.js
// (browser chokepoint) and (b) utils/inventory.js validateOrderInventory at
// order time. Cross-device cart sync is an open product decision — wiring the
// storefront to these endpoints is the activation path.
const express = require('express');
const cartController = require('../controllers/cartController');
const { protect } = require('../middleware/auth');

const router = express.Router();

router.use(protect);

router.get('/', cartController.getCart);
router.post('/:productId', cartController.addToCart);
router.put('/item/:itemId', cartController.updateCartItem);
router.delete('/item/:itemId', cartController.removeFromCart);
router.delete('/', cartController.clearCart);

module.exports = router;
