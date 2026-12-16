const express = require('express');
const router = express.Router();
const {
  getAllProducts,
  getProductById,
  getProductsByCategory,
  getHotDealProducts,
  getBestsellerProducts,
  getFeaturedProducts,
  searchProducts,
  getProductStats,
  getRelatedProducts,
  createProduct,
  updateProduct,
  deleteProduct,
  updateProductStatus
} = require('../controllers/productController');
const { protectAdmin, optionalAdmin } = require('../middleware/adminAuth');

// Route: GET /api/products/hotdeals
// Must be defined before /api/products/:id to avoid conflicts
router.get('/hotdeals', getHotDealProducts);

// Route: GET /api/products/bestsellers
router.get('/bestsellers', getBestsellerProducts);

// Route: GET /api/products/featured
router.get('/featured', getFeaturedProducts);

// Route: GET /api/products/search
router.get('/search', searchProducts);

// Route: GET /api/products/stats
router.get('/stats', protectAdmin, getProductStats);

// Route: GET /api/products/category/:categoryId
router.get('/category/:categoryId', getProductsByCategory);

// Route: GET /api/products/:id/related
router.get('/:id/related', getRelatedProducts);

// Route: PATCH /api/products/:id/status
router.patch('/:id/status', protectAdmin, updateProductStatus);

// Route: PUT /api/products/:id
router.put('/:id', protectAdmin, updateProduct);

// Route: DELETE /api/products/:id
router.delete('/:id', protectAdmin, deleteProduct);

// Route: GET /api/products/:id
router.get('/:id', optionalAdmin, getProductById);

// Route: POST /api/products
router.post('/', protectAdmin, createProduct);

// Route: GET /api/products
// This should be last to avoid conflicts with other routes
router.get('/', optionalAdmin, getAllProducts);

module.exports = router;
