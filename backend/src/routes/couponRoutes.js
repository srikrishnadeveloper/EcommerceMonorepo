const express = require('express');
const { validateCoupon, createCoupon, getCoupons, updateCoupon, deleteCoupon } = require('../controllers/couponController');
const { protectAdmin } = require('../middleware/adminAuth');

const publicRouter = express.Router();
publicRouter.post('/validate', validateCoupon);

const adminRouter = express.Router();
adminRouter.use(protectAdmin);
adminRouter.post('/', createCoupon);
adminRouter.get('/', getCoupons);
adminRouter.patch('/:id', updateCoupon);
adminRouter.delete('/:id', deleteCoupon);

module.exports = { publicRouter, adminRouter };
