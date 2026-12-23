const mongoose = require('mongoose');
const { OWNER_TZ, ownerLocalDateString, ownerLocalDayRangeUtc } = require('../utils/localDate');
const User = require('../models/User');
const Order = require('../models/Order');
const Product = require('../models/Product');
const escapeRegExp = require('../utils/escapeRegExp');

// Helper function to calculate customer metrics
const calculateCustomerMetrics = async (userId) => {
  // 'Total spent' must be money actually collected: paid orders only, with
  // cancelled and refunded money excluded. Counting unpaid orders here made
  // the admin console claim a customer who never paid a rupee had 'spent'
  // thousands — verified live: one probe customer showed Rs 2,577 totalSpent
  // with exactly Rs 0 paid. orderCount keeps the wider non-cancelled set
  // because it answers 'how many orders did they place', a different question.
  const orders = await Order.find({ user: userId, status: { $nin: ['cancelled', 'refunded'] } });
  const paidOrders = orders.filter((order) => order.paymentStatus === 'paid');
  const totalSpent = paidOrders.reduce((sum, order) => sum + order.total, 0);
  const orderCount = orders.length;
  const averageOrderValue = paidOrders.length > 0 ? totalSpent / paidOrders.length : 0;

  return {
    orderCount,
    totalSpent,
    averageOrderValue
  };
};

// @desc    Get all customers with filtering and pagination
// @route   GET /api/admin/customers
// @access  Private (Admin)
const getCustomers = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search,
      sortBy = 'createdAt',
      sortOrder = 'desc',
      hasWishlist,
      hasCart,
      hasOrders,
      registeredAfter,
      registeredBefore
    } = req.query;

    // Build filter query — staff accounts are not customers and must not
    // appear in customer management.
    const filter = { role: { $ne: 'admin' } };

    // Search by name or email
    if (search) {
      filter.$or = [
        { name: { $regex: escapeRegExp(search), $options: 'i' } },
        { email: { $regex: escapeRegExp(search), $options: 'i' } }
      ];
    }

    // Filter by wishlist presence
    if (hasWishlist === 'true') {
      filter['wishlist.0'] = { $exists: true };
    } else if (hasWishlist === 'false') {
      filter.wishlist = { $size: 0 };
    }

    // Filter by cart presence
    if (hasCart === 'true') {
      filter['cart.0'] = { $exists: true };
    } else if (hasCart === 'false') {
      filter.cart = { $size: 0 };
    }

    // Filter by registration date
    if (registeredAfter || registeredBefore) {
      filter._id = {};
      if (registeredAfter) {
        const afterDate = new Date(registeredAfter);
        const afterObjectId = new mongoose.Types.ObjectId(Math.floor(afterDate.getTime() / 1000).toString(16) + '0000000000000000');
        filter._id.$gte = afterObjectId;
      }
      if (registeredBefore) {
        const beforeDate = new Date(registeredBefore);
        const beforeObjectId = new mongoose.Types.ObjectId(Math.floor(beforeDate.getTime() / 1000).toString(16) + '0000000000000000');
        filter._id.$lte = beforeObjectId;
      }
    }

    // Build sort object for database fields
    const sort = {};
    const isCalculatedField = ['totalSpent', 'orderCount', 'averageOrderValue'].includes(sortBy);
    
    if (!isCalculatedField) {
      if (sortBy === 'createdAt') {
        sort._id = sortOrder === 'asc' ? 1 : -1;
      } else {
        sort[sortBy] = sortOrder === 'asc' ? 1 : -1;
      }
    } else {
      // Default sort by _id for calculated fields (we'll sort after calculation)
      sort._id = -1;
    }

    // Calculate pagination
    const skip = (parseInt(page) - 1) * parseInt(limit);

    // Get customers with basic info
    // For calculated field sorting, we need to fetch more data and sort afterwards
    const fetchLimit = isCalculatedField ? 1000 : parseInt(limit); // Fetch more for sorting
    const fetchSkip = isCalculatedField ? 0 : skip;

    const customers = await User.find(filter)
      .select('-password -passwordResetToken -passwordResetExpires')
      .sort(sort)
      .skip(fetchSkip)
      .limit(fetchLimit);

    // Get total count for pagination
    const totalCustomers = await User.countDocuments(filter);

    // Calculate additional metrics for each customer
    let customersWithMetrics = await Promise.all(
      customers.map(async (customer) => {
        const metrics = await calculateCustomerMetrics(customer._id);
        return {
          _id: customer._id,
          name: customer.name,
          email: customer.email,
          registrationDate: customer._id.getTimestamp(),
          wishlistCount: customer.wishlist?.length || 0,
          cartCount: customer.cart?.length || 0,
          ...metrics
        };
      })
    );

    // Sort by calculated field if needed
    if (isCalculatedField) {
      customersWithMetrics.sort((a, b) => {
        const aVal = a[sortBy] || 0;
        const bVal = b[sortBy] || 0;
        return sortOrder === 'asc' ? aVal - bVal : bVal - aVal;
      });
      // Apply pagination after sorting
      customersWithMetrics = customersWithMetrics.slice(skip, skip + parseInt(limit));
    }

    // Calculate filter statistics
    const [totalWithWishlist, totalWithCart] = await Promise.all([
      User.countDocuments({ 'wishlist.0': { $exists: true } }),
      User.countDocuments({ 'cart.0': { $exists: true } })
    ]);

    // Calculate pagination info
    const totalPages = Math.ceil(totalCustomers / parseInt(limit));
    const currentPage = parseInt(page);

    res.json({
      success: true,
      data: {
        customers: customersWithMetrics,
        pagination: {
          currentPage,
          totalPages,
          totalCustomers,
          hasNext: currentPage < totalPages,
          hasPrev: currentPage > 1,
          limit: parseInt(limit)
        },
        filters: {
          totalWithWishlist,
          totalWithCart
        }
      }
    });
  } catch (error) {
    console.error('Get customers error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get customer by ID with detailed information
// @route   GET /api/admin/customers/:id
// @access  Private (Admin)
const getCustomerById = async (req, res) => {
  try {
    const { id } = req.params;

    // Validate ObjectId
    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer ID'
      });
    }

    // Get customer basic info
    const customer = await User.findById(id)
      .select('-password -passwordResetToken -passwordResetExpires');

    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Customer not found'
      });
    }

    // Get customer metrics
    const metrics = await calculateCustomerMetrics(id);

    // Get populated wishlist
    const customerWithWishlist = await User.findById(id)
      .populate('wishlist', 'name price images category')
      .select('wishlist');

    // Get populated cart
    const customerWithCart = await User.findById(id)
      .populate('cart.product', 'name price images category')
      .select('cart');

    // Get recent orders (last 10)
    const recentOrders = await Order.find({ user: id })
      .sort({ createdAt: -1 })
      .limit(10)
      .populate('items.product', 'name images');

    // Honest activity metrics: the store does not track customer sessions, so
    // the only real activity signals are registration and order placement.
    // Fabricating session counts/durations presented fiction as measurement
    // in the admin console (the old behavior literally rolled dice).
    const lastOrder = recentOrders[0] || null;
    const registrationTs = customer._id.getTimestamp();
    const lastActive = lastOrder && lastOrder.createdAt > registrationTs
      ? lastOrder.createdAt
      : registrationTs;

    res.json({
      success: true,
      data: {
        customer: {
          _id: customer._id,
          name: customer.name,
          email: customer.email,
          registrationDate: registrationTs,
          // Real signal: the customer's latest order, falling back to
          // registration when they have never ordered. Never a fabrication.
          lastActive,
          wishlistCount: customer.wishlist.length,
          cartCount: customer.cart.length,
          ...metrics
        },
        wishlist: customerWithWishlist.wishlist,
        cart: customerWithCart.cart,
        recentOrders,
      }
    });
  } catch (error) {
    console.error('Get customer by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get customer wishlist with pagination
// @route   GET /api/admin/customers/:id/wishlist
// @access  Private (Admin)
const getCustomerWishlist = async (req, res) => {
  try {
    const { id } = req.params;
    const { page = 1, limit = 10 } = req.query;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer ID'
      });
    }

    const customer = await User.findById(id).select('wishlist');
    if (!customer) {
      return res.status(404).json({
        success: false,
        message: 'Customer not found'
      });
    }

    // Calculate pagination for wishlist
    const skip = (parseInt(page) - 1) * parseInt(limit);
    const wishlistIds = customer.wishlist.slice(skip, skip + parseInt(limit));

    // Get populated wishlist items
    const wishlistItems = await Product.find({ _id: { $in: wishlistIds } });

    const totalItems = customer.wishlist.length;
    const totalPages = Math.ceil(totalItems / parseInt(limit));

    res.json({
      success: true,
      data: {
        wishlist: wishlistItems,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalItems,
          hasNext: parseInt(page) < totalPages,
          hasPrev: parseInt(page) > 1
        }
      }
    });
  } catch (error) {
    console.error('Get customer wishlist error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get customer order history with pagination
// @route   GET /api/admin/customers/:id/orders
// @access  Private (Admin)
const getCustomerOrders = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      page = 1,
      limit = 10,
      status,
      dateFrom,
      dateTo
    } = req.query;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid customer ID'
      });
    }

    // Build filter for orders
    const filter = { user: id };

    if (status) {
      filter.status = status;
    }

    if (dateFrom || dateTo) {
      filter.createdAt = {};
      if (dateFrom) filter.createdAt.$gte = new Date(dateFrom);
      if (dateTo) filter.createdAt.$lte = new Date(dateTo);
    }

    const skip = (parseInt(page) - 1) * parseInt(limit);

    const orders = await Order.find(filter)
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(parseInt(limit))
      .populate('items.product', 'name images');

    const totalOrders = await Order.countDocuments(filter);
    const totalPages = Math.ceil(totalOrders / parseInt(limit));

    res.json({
      success: true,
      data: {
        orders,
        pagination: {
          currentPage: parseInt(page),
          totalPages,
          totalOrders,
          hasNext: parseInt(page) < totalPages,
          hasPrev: parseInt(page) > 1
        }
      }
    });
  } catch (error) {
    console.error('Get customer orders error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get customer analytics overview
// @route   GET /api/admin/customers/analytics/overview
// @access  Private (Admin)
const getCustomerAnalytics = async (req, res) => {
  try {
    const now = new Date();
    const monthStartStr = ownerLocalDateString(now).slice(0, 8) + '01';
    const thisMonth = ownerLocalDayRangeUtc(monthStartStr).start;
    const thisWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const last30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    // Create ObjectIds for date filtering
    const thisMonthOid = new mongoose.Types.ObjectId(Math.floor(thisMonth.getTime() / 1000).toString(16) + '0000000000000000');
    const thisWeekOid = new mongoose.Types.ObjectId(Math.floor(thisWeek.getTime() / 1000).toString(16) + '0000000000000000');
    const last30DaysOid = new mongoose.Types.ObjectId(Math.floor(last30Days.getTime() / 1000).toString(16) + '0000000000000000');

    // Get basic totals
    // "Active" means real activity — a non-cancelled order this week — not
    // the registration date masquerading as engagement (the old behavior
    // counted signups, inflating the number with customers who never returned).
    const activeUserIds = await Order.distinct('user', {
      createdAt: { $gte: thisWeek },
      status: { $ne: 'cancelled' },
    });
    // Customers, not staff: the admin's own account is not a customer, and
    // counting it inflates every ratio derived from this number.
    const customerOnly = { role: { $ne: 'admin' } };
    const [totalCustomers, newThisMonth] = await Promise.all([
      User.countDocuments(customerOnly),
      User.countDocuments({ ...customerOnly, _id: { $gte: thisMonthOid } }),
    ]);
    const activeThisWeek = activeUserIds.filter(Boolean).length;

    // Get registration trend for last 30 days
    const registrationTrend = await User.aggregate([
      { $match: { _id: { $gte: last30DaysOid } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: { $toDate: '$_id' }, timezone: OWNER_TZ } },
          count: { $sum: 1 }
        }
      },
      { $sort: { _id: 1 } }
    ]);

    // Get top customers by spending (requires orders)
    const topCustomersBySpending = await Order.aggregate([
      // Cancelled orders never became revenue — counting them crowned
      // customers for money the store never saw. Neither did unpaid orders:
      // 'spending' means money actually paid, or customers top this ranking
      // for dead checkouts and fraudulent UPI claims they never settled.
      { $match: { status: { $ne: 'cancelled' }, paymentStatus: 'paid' } },
      {
        $group: {
          _id: '$user',
          totalSpent: { $sum: '$total' },
          orderCount: { $sum: 1 }
        }
      },
      { $sort: { totalSpent: -1 } },
      { $limit: 10 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'customer'
        }
      },
      { $unwind: '$customer' },
      {
        $project: {
          name: '$customer.name',
          email: '$customer.email',
          totalSpent: 1,
          orderCount: 1
        }
      }
    ]);

    // Customer segments (simplified)
    const [withOrders, withWishlist, withCart] = await Promise.all([
      User.countDocuments({ _id: { $in: await Order.distinct('user') } }),
      User.countDocuments({ 'wishlist.0': { $exists: true } }),
      User.countDocuments({ 'cart.0': { $exists: true } })
    ]);

    // Wishlist analytics
    const wishlistAnalytics = await User.aggregate([
      { $match: { 'wishlist.0': { $exists: true } } },
      {
        $project: {
          wishlistSize: { $size: '$wishlist' },
          wishlist: 1
        }
      },
      {
        $group: {
          _id: null,
          averageWishlistSize: { $avg: '$wishlistSize' },
          allWishlistItems: { $push: '$wishlist' }
        }
      }
    ]);

    const avgWishlistSize = wishlistAnalytics[0]?.averageWishlistSize || 0;

    res.json({
      success: true,
      data: {
        totals: {
          customers: totalCustomers,
          newThisMonth,
          activeThisWeek
        },
        registrationTrend,
        topCustomersBySpending,
        customerSegments: {
          withOrders,
          withWishlist,
          withCart,
          newCustomers: newThisMonth
        },
        wishlistAnalytics: {
          averageWishlistSize: Math.round(avgWishlistSize * 10) / 10
        }
      }
    });
  } catch (error) {
    console.error('Get customer analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get customer statistics
// @route   GET /api/admin/customers/stats
// @access  Private (Admin)
const getCustomerStats = async (req, res) => {
  try {
    const now = new Date();
    // Owner-local calendar boundaries — server-local midnights misattribute
    // the first 5.5 hours of every IST morning to the previous day/month.
    const todayStr = ownerLocalDateString(now);
    const today = ownerLocalDayRangeUtc(todayStr).start;
    const thisWeek = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const [cy, cm] = todayStr.split('-').map(Number);
    const thisMonth = ownerLocalDayRangeUtc(`${cy}-${String(cm).padStart(2, '0')}-01`).start;

    // Create ObjectIds for date filtering
    const todayOid = new mongoose.Types.ObjectId(Math.floor(today.getTime() / 1000).toString(16) + '0000000000000000');
    const thisWeekOid = new mongoose.Types.ObjectId(Math.floor(thisWeek.getTime() / 1000).toString(16) + '0000000000000000');
    const thisMonthOid = new mongoose.Types.ObjectId(Math.floor(thisMonth.getTime() / 1000).toString(16) + '0000000000000000');

    // Get overview statistics
    const [
      totalCustomers,
      newToday,
      newThisWeek,
      newThisMonth,
      withWishlist,
      withCart,
      withOrders
    ] = await Promise.all([
      User.countDocuments({ role: { $ne: 'admin' } }),
      User.countDocuments({ role: { $ne: 'admin' }, _id: { $gte: todayOid } }),
      User.countDocuments({ role: { $ne: 'admin' }, _id: { $gte: thisWeekOid } }),
      User.countDocuments({ role: { $ne: 'admin' }, _id: { $gte: thisMonthOid } }),
      User.countDocuments({ role: { $ne: 'admin' }, 'wishlist.0': { $exists: true } }),
      User.countDocuments({ role: { $ne: 'admin' }, 'cart.0': { $exists: true } }),
      User.countDocuments({ role: { $ne: 'admin' }, _id: { $in: await Order.distinct('user') } })
    ]);

    // Get revenue statistics — collected money only: unpaid orders are
    // pipeline, not revenue, and counting them inflates the exact figure the
    // owner reads as money-in. Same honesty class as the spending rankings.
    const revenueStats = await Order.aggregate([
      { $match: { status: { $ne: 'cancelled' }, paymentStatus: 'paid' } },
      {
        $group: {
          _id: null,
          totalRevenue: { $sum: '$total' },
          averageOrderValue: { $avg: '$total' },
          totalOrders: { $sum: 1 }
        }
      }
    ]);

    const revenue = revenueStats[0] || { totalRevenue: 0, averageOrderValue: 0, totalOrders: 0 };

    // Get top spenders
    const topSpenders = await Order.aggregate([
      { $match: { status: { $ne: 'cancelled' }, paymentStatus: 'paid' } },
      {
        $group: {
          _id: '$user',
          totalSpent: { $sum: '$total' },
          orderCount: { $sum: 1 }
        }
      },
      { $sort: { totalSpent: -1 } },
      { $limit: 5 },
      {
        $lookup: {
          from: 'users',
          localField: '_id',
          foreignField: '_id',
          as: 'customer'
        }
      },
      { $unwind: '$customer' },
      {
        $project: {
          name: '$customer.name',
          email: '$customer.email',
          totalSpent: 1,
          orderCount: 1
        }
      }
    ]);

    // Calculate repeat customers (customers with more than 1 order)
    const repeatCustomers = await Order.aggregate([
      // A customer whose orders were all cancelled never actually bought —
      // they are not evidence of repeat business.
      { $match: { status: { $ne: 'cancelled' } } },
      {
        $group: {
          _id: '$user',
          orderCount: { $sum: 1 }
        }
      },
      { $match: { orderCount: { $gt: 1 } } },
      { $count: 'repeatCustomers' }
    ]);

    const repeatCustomerCount = repeatCustomers[0]?.repeatCustomers || 0;

    res.json({
      success: true,
      data: {
        overview: {
          totalCustomers,
          newToday,
          newThisWeek,
          newThisMonth
        },
        engagement: {
          withWishlist,
          withCart,
          withOrders,
          repeatCustomers: repeatCustomerCount
        },
        revenue: {
          totalRevenue: revenue.totalRevenue,
          averageOrderValue: Math.round(revenue.averageOrderValue * 100) / 100,
          totalOrders: revenue.totalOrders,
          topSpenders
        }
      }
    });
  } catch (error) {
    console.error('Get customer stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Search customers with suggestions
// @route   GET /api/admin/customers/search/suggestions
// @access  Private (Admin)
const getCustomerSuggestions = async (req, res) => {
  try {
    const { q, limit = 10 } = req.query;

    if (!q || q.trim().length < 2) {
      return res.json({
        success: true,
        data: { suggestions: [] }
      });
    }

    const suggestions = await User.find({
      $or: [
        { name: { $regex: escapeRegExp(q), $options: 'i' } },
        { email: { $regex: escapeRegExp(q), $options: 'i' } }
      ]
    })
    .select('name email')
    .limit(parseInt(limit));

    res.json({
      success: true,
      data: { suggestions }
    });
  } catch (error) {
    console.error('Get customer suggestions error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Export customers data
// @route   GET /api/admin/customers/export
// @access  Private (Admin)
const exportCustomers = async (req, res) => {
  try {
    const { format = 'json', fields } = req.query;

    // Build projection based on requested fields
    let projection = '-password -passwordResetToken -passwordResetExpires';
    if (fields) {
      const requestedFields = fields.split(',');
      projection = requestedFields.join(' ');
    }

    const customers = await User.find({}).select(projection);

    // Add calculated fields
    const customersWithMetrics = await Promise.all(
      customers.map(async (customer) => {
        const metrics = await calculateCustomerMetrics(customer._id);
        return {
          _id: customer._id,
          name: customer.name,
          email: customer.email,
          registrationDate: customer._id.getTimestamp(),
          wishlistCount: customer.wishlist?.length || 0,
          cartCount: customer.cart?.length || 0,
          ...metrics
        };
      })
    );

    if (format === 'csv') {
      // Convert to CSV format
      const csv = convertToCSV(customersWithMetrics);
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=customers.csv');
      return res.send(csv);
    }

    res.json({
      success: true,
      data: { customers: customersWithMetrics }
    });
  } catch (error) {
    console.error('Export customers error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// Helper function to convert data to CSV
const convertToCSV = (data) => {
  if (!data.length) return '';

  const headers = Object.keys(data[0]);
  const csvHeaders = headers.join(',');

  const csvRows = data.map(row =>
    headers.map(header => {
      const value = row[header];
      // Escape commas and quotes in CSV
      if (typeof value === 'string' && (value.includes(',') || value.includes('"'))) {
        return `"${value.replace(/"/g, '""')}"`;
      }
      return value;
    }).join(',')
  );

  return [csvHeaders, ...csvRows].join('\n');
};

module.exports = {
  getCustomers,
  getCustomerById,
  getCustomerWishlist,
  getCustomerOrders,
  getCustomerAnalytics,
  getCustomerStats,
  getCustomerSuggestions,
  exportCustomers
};
