const Order = require('../models/Order');
const User = require('../models/User');
const Product = require('../models/Product');
const mongoose = require('mongoose');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { escapeHtml } = require('../utils/htmlEscape');
const { withTimeout, isGatewayTimeout, GATEWAY_TIMEOUT_MS } = require('../utils/withTimeout');
const escapeRegExp = require('../utils/escapeRegExp');
const { releaseRedemptionForOrder } = require('../utils/coupons');
const { shippingForSubtotal } = require('../utils/orderPricing');
const { OWNER_TZ, ownerLocalDaysAgo, ownerLocalDayRangeUtc } = require('../utils/localDate');
const { orderRecipient } = require('../utils/orderRecipient');
const {
  consumeReservationForFulfilledOrder,
  releaseReservationForCancelledOrder,
  restoreConsumedForCancelledOrder,
  ensureProcessingReservation,
} = require('../utils/orderInventory');
const {
  sendOrderStatusUpdateEmail,
  sendReturnDecisionEmail,
  sendShippingNotificationEmail,
  sendOrderCancellationEmail,
  sendDeliveryConfirmationEmail
} = require('../utils/orderEmails');
const { notifyOwner } = require('../utils/ownerNotify');

// A cancelled paid order means the customer is owed money — the single most
// time-sensitive alert a store owner can get. Shared by the single-update and
// bulk paths so neither can silently create a refund obligation.
const notifyOwnerOfRefundDue = (order) => {
  try {
    const label = order.orderNumber || order._id.toString().slice(-8).toUpperCase();
    notifyOwner({
      subject: `Refund due — order #${label} (₹${(order.total || 0).toFixed(2)})`,
      message: `Order #${label} was just cancelled after payment. A refund of up to ₹${(order.total || 0).toFixed(2)} is owed to the customer. Process it from the order detail panel.`,
    });
  } catch (e) {
    console.error('refund-due owner notification failed:', e.message);
  }
};

const VALID_STATUS_TRANSITIONS = {
  pending: ['processing', 'shipped', 'cancelled'],
  processing: ['shipped', 'delivered', 'cancelled'],
  shipped: ['delivered', 'cancelled'],
  delivered: ['cancelled'],
  cancelled: [],
};

// @desc    Get all orders with filtering and pagination
// @route   GET /api/admin/orders
// @access  Private (Admin)
const getAllOrders = async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      status,
      paymentStatus,
      search,
      dateFrom,
      dateTo,
      sortBy = 'createdAt',
      sortOrder = 'desc'
    } = req.query;

    // Build filter object
    const filter = {};

    if (status) {
      filter.status = status;
    }

    if (paymentStatus) {
      filter.paymentStatus = paymentStatus;
    }

    // refundDue surfaces the store's money liabilities: cancelled orders the
    // customer already paid for, where the refund has not been processed.
    // The owner notification email is the alert path, but email silently
    // no-ops when SendGrid is unconfigured — without this filter the owed
    // money is invisible anywhere in the admin UI. NOTE the schema artifact:
    // cancellation.refundStatus defaults to 'pending' even on never-cancelled
    // orders, so the filter MUST pin status: cancelled explicitly or the
    // queue fills with noise (33 of 46 'pending' rows in CI data were unpaid
    // non-cancelled orders).
    if (req.query.refundDue === 'true') {
      filter.status = 'cancelled';
      filter.paymentStatus = 'paid';
      filter['cancellation.refundStatus'] = 'pending';
    }

    if (dateFrom || dateTo) {
      filter.createdAt = {};
      // Day boundaries are the OWNER's calendar days, not the server's:
      // an IST admin filtering "orders on the 21st" means the 24 hours from
      // IST midnight (18:30 UTC the previous evening), not UTC midnight —
      // the server-local frame misplaced every boundary by 5.5 hours.
      if (dateFrom) {
        const range = ownerLocalDayRangeUtc(dateFrom);
        if (range) filter.createdAt.$gte = range.start;
      }
      if (dateTo) {
        const range = ownerLocalDayRangeUtc(dateTo);
        if (range) filter.createdAt.$lt = range.end;
      }
    }

    const pageNumber = Math.max(1, Number.parseInt(page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));
    const allowedSortFields = new Set(['createdAt', 'updatedAt', 'total', 'status', 'paymentStatus']);
    const safeSortBy = allowedSortFields.has(sortBy) ? sortBy : 'createdAt';
    const skip = (pageNumber - 1) * pageSize;
    const sortOptions = {};
    sortOptions[safeSortBy] = sortOrder === 'desc' ? -1 : 1;


    // Handle search - search by order ID, customer name, or email
    let orders;
    let totalOrders;
    let searchFilter = { ...filter };

    if (search && search.trim()) {
      // Remove # prefix if present (users often search with #ORDER_ID format)
      const searchTerm = search.trim().replace(/^#/, '');
      const searchRegex = new RegExp(escapeRegExp(searchTerm), 'i');
      
      // First, try to find by exact order ID
      if (mongoose.Types.ObjectId.isValid(searchTerm)) {
        searchFilter._id = searchTerm;
      } else {
        // Search by user name or email - first find matching users
        const matchingUsers = await User.find({
          $or: [
            { name: searchRegex },
            { email: searchRegex }
          ]
        }).select('_id').lean();

        const userIds = matchingUsers.map(u => u._id);

        // For order ID search, we need to get all orders and filter by last 8 chars
        // Since MongoDB ObjectId doesn't support regex well
        if (searchTerm.length >= 3) {
          // Get all orders matching current filters, then filter by ID string
          const allFilteredOrders = await Order.find(filter).select('_id').lean();
          const searchUpper = searchTerm.toUpperCase();
          const searchLower = searchTerm.toLowerCase();
          const matchingOrderIds = allFilteredOrders
            .filter(o => {
              const idStr = o._id.toString();
              const last8 = idStr.slice(-8).toUpperCase();
              // Match against last 8 chars (displayed format) or full ID
              return last8.includes(searchUpper) || 
                     idStr.toLowerCase().includes(searchLower);
            })
            .map(o => o._id);
          
          // Build search filter with user matches and order ID matches
          if (userIds.length > 0 || matchingOrderIds.length > 0) {
            searchFilter = {
              ...filter,
              $or: [
                ...(userIds.length > 0 ? [{ user: { $in: userIds } }] : []),
                ...(matchingOrderIds.length > 0 ? [{ _id: { $in: matchingOrderIds } }] : [])
              ]
            };
          } else {
            // No matches, return empty
            searchFilter = { ...filter, _id: null };
          }
        } else if (userIds.length > 0) {
          searchFilter = { ...filter, user: { $in: userIds } };
        } else {
          // No matches found
          searchFilter = { ...filter, _id: null };
        }
      }
    }

    orders = await Order.find(searchFilter)
      .populate('user', 'name email')
      .populate('items.product', 'name images')
      .sort(sortOptions)
      .skip(skip)
      .limit(pageSize)
      .lean();
    totalOrders = await Order.countDocuments(searchFilter);


    const totalPages = Math.ceil(totalOrders / pageSize);

    // Aggregate summary statistics in MongoDB instead of hydrating every order
    // into the API process. Admin order volume can grow indefinitely.
    const [statusAgg, paymentAgg, revenueAgg, totalAllOrders] = await Promise.all([
      Order.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Order.aggregate([{ $group: { _id: '$paymentStatus', count: { $sum: 1 } } }]),
      // Cancelled orders never became revenue — the summary must not count them.
      Order.aggregate([{ $match: { status: { $ne: 'cancelled' } } }, { $group: { _id: null, total: { $sum: '$total' } } }]),
      Order.countDocuments({}),
    ]);
    const statusCounts = Object.fromEntries(statusAgg.map(row => [row._id, row.count]));
    const paymentCounts = Object.fromEntries(paymentAgg.map(row => [row._id, row.count]));
    const totalRevenue = revenueAgg[0]?.total || 0;


    res.json({
      success: true,
      data: {
        orders,
        pagination: {
          currentPage: pageNumber,
          totalPages,
          totalOrders,
          hasNext: pageNumber < totalPages,
          hasPrev: pageNumber > 1
        },
        summary: {
          statusCounts,
          paymentCounts,
          totalRevenue,
          totalAllOrders
        }
      }
    });
  } catch (error) {
    console.error('Get all orders error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get order by ID with full details
// @route   GET /api/admin/orders/:id
// @access  Private (Admin)
const getOrderById = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    const order = await Order.findById(id)
      .populate('user', 'name email phone registrationDate')
      .populate('items.product', 'name images category price inStock');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    res.json({
      success: true,
      data: order
    });
  } catch (error) {
    console.error('Get order by ID error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Update order status
// @route   PATCH /api/admin/orders/:id/status
// @access  Private (Admin)
const updateOrderStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status, notes, shippingInfo } = req.body;
    // Audit attribution always comes from the authenticated admin, never the
    // request body — otherwise any admin can falsify the audit trail.
    const adminId = req.admin?.username || req.admin?.name || 'admin';


    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    const validStatuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status value'
      });
    }

    const order = await Order.findById(id).populate('user', 'name email');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const oldStatus = order.status;

    // If status is the same, no need to update
    if (oldStatus === status) {
      return res.json({
        success: true,
        data: order,
        message: 'Status is already ' + status
      });
    }

    // Validate status transition (but be more lenient for admin)
    const validTransitions = VALID_STATUS_TRANSITIONS;

    if (!validTransitions[oldStatus].includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Cannot change status from "${oldStatus}" to "${status}". Valid transitions from "${oldStatus}" are: ${validTransitions[oldStatus].join(', ') || 'none'}`
      });
    }


    // Claim the transition atomically: without this, two concurrent admin
    // transitions (double-clicked cancel, or bulk racing a single update) both
    // pass validation on the same read state and the inventory effects run
    // TWICE — a double-released reservation silently INFLATES sellable stock.
    const transitionClaim = await Order.findOneAndUpdate(
      { _id: id, status: oldStatus },
      { $set: { status } },
      { new: false }
    );
    if (!transitionClaim) {
      return res.status(409).json({
        success: false,
        message: 'Order status was just changed by another request — refresh to see the current state'
      });
    }
    // Reverts the claim when a downstream inventory step blocks the transition.
    // Conditional on the status still being the claimed one, so it can never
    // clobber a legitimate later transition.
    const revertTransitionClaim = async () => {
      await Order.updateOne(
        { _id: id, status },
        { $set: { status: oldStatus } }
      ).catch((e) => console.error('Transition claim revert failed:', e.message));
    };

    // Handle inventory management based on status change
    if ((status === 'processing' || status === 'shipped') && oldStatus === 'pending' && !order.inventoryReserved) {
      // A failed reservation blocks the transition so an oversold order cannot
      // silently enter fulfillment.
      try {
        // Claim-first reservation: reserving before flagging means a mid-crash
        // leaves the units locked with the flag unset — the sweeper ignores
        // such orders and the stock leaks forever (and a retry double-locks).
        await ensureProcessingReservation(order);
      } catch (inventoryError) {
        await revertTransitionClaim();
        return res.status(409).json({
          success: false,
          message: `Cannot process order because inventory is insufficient: ${inventoryError.message}`
        });
      }
      order.inventoryReserved = true;
      order.inventoryReservedAt = order.inventoryReservedAt || new Date();
    }

    if (status === 'processing' && order.paymentReconciliation?.required) {
      order.paymentReconciliation.required = false;
      order.paymentReconciliation.resolution = 'manually_fulfilled';
      order.paymentReconciliation.resolvedAt = new Date();
    }

    if ((status === 'shipped' && oldStatus === 'processing') || (status === 'shipped' && oldStatus === 'pending')) {
      try {
        await consumeReservationForFulfilledOrder(order);
      } catch (inventoryError) {
        console.error('Stock update error:', inventoryError);
        await revertTransitionClaim();
        return res.status(409).json({
          success: false,
          message: `Cannot ship order because inventory update failed: ${inventoryError.message}`
        });
      }
      order.inventoryUpdated = true;

      // Set shipping info
      if (shippingInfo) {
        order.shippingInfo = {
          ...order.shippingInfo,
          ...shippingInfo,
          shippedAt: new Date()
        };
      } else if (!order.shippingInfo?.shippedAt) {
        // Set shipped date if not already set
        if (!order.shippingInfo) order.shippingInfo = {};
        order.shippingInfo.shippedAt = new Date();
      }
    }

    if (status === 'cancelled') {
      // Release reserved inventory, or restore it when the stock was already consumed
      if (order.inventoryReserved && !order.inventoryUpdated) {
        await releaseReservationForCancelledOrder(order);
        order.inventoryReserved = false;
      } else if (order.inventoryUpdated && !order.returnRequest?.restocked) {
        // A delivered order whose return was already approved has its units
        // back in stock through the RESTOCK path — cancelling it afterwards
        // must not restore the same units a second time (verified double-
        // inflation 2026-12-19: delivered+restocked+cancelled = phantom stock).
        await restoreConsumedForCancelledOrder(order);
        order.inventoryUpdated = false;
        order.inventoryReserved = false;
      }

      // Release the coupon redemption so the customer can reuse it
      await releaseRedemptionForOrder(order);

      // Set cancellation info
      order.cancellation = {
        reason: notes || 'Cancelled by admin',
        cancelledAt: new Date(),
        cancelledBy: adminId,
        refundStatus: order.paymentStatus === 'paid' ? 'pending' : 'not_applicable'
      };
    }

    if (status === 'delivered') {
      // processing→delivered is a legal direct transition that skips 'shipped'
      // — and shipping is the only place inventory was consumed. Without this,
      // a directly-delivered order left its reservation locked forever:
      // terminal state, units permanently unpurchasable, invisible shrink.
      if (!order.inventoryUpdated && order.inventoryReserved) {
        try {
          await consumeReservationForFulfilledOrder(order);
          order.inventoryUpdated = true;
        } catch (inventoryError) {
          await revertTransitionClaim();
          return res.status(409).json({
            success: false,
            message: `Cannot deliver order because inventory finalization failed: ${inventoryError.message}`
          });
        }
      }
      // Set delivery info
      if (!order.shippingInfo) order.shippingInfo = {};
      order.shippingInfo.actualDelivery = new Date();
    }

    order.status = status;

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Status Updated',
      details: notes || `Status changed from ${oldStatus} to ${status}`,
      performedAt: new Date(),
      performedBy: adminId,
      oldValue: oldStatus,
      newValue: status,
      notificationSent: false
    });

    // Add notes if provided
    if (notes) {
      if (!order.orderNotes) order.orderNotes = [];
      order.orderNotes.push({
        note: notes,
        addedAt: new Date(),
        addedBy: adminId,
        type: 'internal',
        isVisible: false
      });
    }

    await order.save();

    // A cancelled paid order means the customer is owed money — the single
    // most time-sensitive alert a store owner can get. Without this, refunds
    // were only discoverable by chance in the admin panel.
    if (status === 'cancelled' && order.cancellation?.refundStatus === 'pending') {
      notifyOwnerOfRefundDue(order);
    }

    // Send email notification to customer
    // Always send email if user has email (don't depend on notification preferences which might not be set)
    // Guest orders have no linked user account — fall back to the guest details captured at checkout.
    const recipient = order.user?.email
      ? order.user
      : order.guestEmail
        ? { email: order.guestEmail, name: order.guestName || order.shippingAddress?.fullName || 'Customer' }
        : null;
    if (recipient) {
      try {
        // Honest accounting: the email layer no-ops without SendGrid (returns
        // success:false rather than throwing), so the timeline may only claim
        // notification when the send actually went out.
        let emailResult = null;

        switch (status) {
          case 'shipped':
            emailResult = await sendShippingNotificationEmail(recipient, order);
            break;
          case 'delivered':
            emailResult = await sendDeliveryConfirmationEmail(recipient, order);
            break;
          case 'cancelled':
            emailResult = await sendOrderCancellationEmail(recipient, order, notes);
            break;
          default:
            emailResult = await sendOrderStatusUpdateEmail(recipient, order, oldStatus, status);
        }

        if (emailResult && emailResult.success !== false) {
          // Update timeline to mark notification as sent
          order.timeline[order.timeline.length - 1].notificationSent = true;
          await order.save();
        }
      } catch (emailError) {
        console.error('Email notification failed:', emailError);
        // Don't fail the status update if email fails
      }
    } else {
    }

    res.json({
      success: true,
      data: order,
      message: 'Order status updated successfully'
    });
  } catch (error) {
    console.error('Update order status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Update payment status
// @route   PATCH /api/admin/orders/:id/payment
// @access  Private (Admin)
const updatePaymentStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { paymentStatus, notes, refundAmount } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    const validPaymentStatuses = ['unpaid', 'paid', 'refunded'];
    if (!validPaymentStatuses.includes(paymentStatus)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid payment status value'
      });
    }

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const oldPaymentStatus = order.paymentStatus;

    let validatedRefundAmount = null;
    if (paymentStatus === 'refunded') {
      // Ledger coherence: refunded means money went back out — impossible when
      // none was ever collected. Without this gate an unpaid order can be
      // marked refunded, and every refund total downstream counts money that
      // never moved (verified 2026-12-24: accepted silently with full refund
      // ledger entries).
      if (oldPaymentStatus !== 'paid') {
        return res.status(409).json({
          success: false,
          message: `Cannot refund an order that was never paid (current state: ${oldPaymentStatus}). Mark it paid first if the money was actually collected.`
        });
      }
      const parsedRefundAmount = refundAmount === undefined || refundAmount === null || refundAmount === ''
        ? order.total
        : Number(refundAmount);
      if (!Number.isFinite(parsedRefundAmount) || parsedRefundAmount <= 0 || parsedRefundAmount > order.total + 0.000001) {
        return res.status(400).json({
          success: false,
          message: `Refund amount must be a positive number no greater than the order total (${order.total})`
        });
      }
      validatedRefundAmount = Math.round((parsedRefundAmount + Number.EPSILON) * 100) / 100;
    }

    order.paymentStatus = paymentStatus;

    // If refunding, update refund info
    if (paymentStatus === 'refunded') {
      order.refundInfo = {
        amount: validatedRefundAmount,
        processedAt: new Date(),
        refundMethod: 'manual'
      };
      order.refundedAt = new Date();
      order.refundAmount = validatedRefundAmount;
    }

    // Marking an unpaid order as paid must perform the same side effects as
    // the verification flow — otherwise inventory is never reserved (stock
    // silently inflates), paymentInfo diverges from paymentStatus so
    // reconciliation reports lie, and the customer never hears anything.
    let paymentConfirmedNow = false;
    if (paymentStatus === 'paid' && oldPaymentStatus !== 'paid') {
      try {
        await ensureProcessingReservation(order);
      } catch (inventoryError) {
        return res.status(409).json({
          success: false,
          message: `Payment cannot be marked received because inventory is insufficient: ${inventoryError.message}`
        });
      }
      if (order.paymentInfo) {
        order.paymentInfo.status = 'completed';
        order.paymentInfo.paidAt = order.paymentInfo.paidAt || new Date();
        order.paymentInfo.verifiedAt = order.paymentInfo.verifiedAt || new Date();
        order.paymentInfo.verifiedBy = order.paymentInfo.verifiedBy || req.admin?._id || req.admin?.id || null;
      }
      if (order.status === 'pending') {
        order.status = 'processing';
      }
      paymentConfirmedNow = true;
    }

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Payment Status Updated',
      details: notes || `Payment status changed from ${oldPaymentStatus} to ${paymentStatus}`,
      performedAt: new Date(),
      performedBy: 'Admin',
      oldValue: oldPaymentStatus,
      newValue: paymentStatus
    });

    await order.save();

    if (paymentConfirmedNow) {
      try {
        const { sendPaymentReceivedEmail } = require('../utils/orderEmails');
        const populated = await Order.findById(order._id).populate('user', 'email name');
        const recipient = populated?.user?.email
          ? populated.user
          : order.guestEmail
            ? { email: order.guestEmail, name: order.guestName || order.shippingAddress?.fullName || 'Customer' }
            : null;
        if (recipient) await sendPaymentReceivedEmail(recipient, order);
      } catch (emailError) {
        console.error('Payment-received email failed:', emailError.message);
      }
    }

    res.json({
      success: true,
      data: order,
      message: 'Payment status updated successfully'
    });
  } catch (error) {
    console.error('Update payment status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Add order notes
// @route   POST /api/admin/orders/:id/notes
// @access  Private (Admin)
const addOrderNotes = async (req, res) => {
  try {
    const { id } = req.params;
    const { note, type = 'internal' } = req.body;

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    if (!note || note.trim() === '') {
      return res.status(400).json({
        success: false,
        message: 'Note content is required'
      });
    }

    const order = await Order.findById(id);
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!order.orderNotes) order.orderNotes = [];
    order.orderNotes.push({
      note: note.trim(),
      addedAt: new Date(),
      type
    });

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Note Added',
      details: `${type} note added: ${note.substring(0, 50)}${note.length > 50 ? '...' : ''}`,
      performedAt: new Date()
    });

    await order.save();

    res.json({
      success: true,
      data: order,
      message: 'Note added successfully'
    });
  } catch (error) {
    console.error('Add order notes error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Bulk update order status
// @route   POST /api/admin/orders/bulk/status
// @access  Private (Admin)
const bulkUpdateStatus = async (req, res) => {
  try {
    const { orderIds, status, notes } = req.body;

    if (!Array.isArray(orderIds) || orderIds.length === 0) {
      return res.status(400).json({
        success: false,
        message: 'Order IDs array is required'
      });
    }

    const validStatuses = ['pending', 'processing', 'shipped', 'delivered', 'cancelled'];
    if (!validStatuses.includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid status value'
      });
    }

    // Validate all order IDs
    const invalidIds = orderIds.filter(id => !mongoose.Types.ObjectId.isValid(id));
    if (invalidIds.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Invalid order IDs: ${invalidIds.join(', ')}`
      });
    }

    const orders = await Order.find({ _id: { $in: orderIds } });
    if (orders.length !== orderIds.length) {
      return res.status(404).json({
        success: false,
        message: 'Some orders not found'
      });
    }

    // Apply the same transition and inventory rules as individual updates.
    // Orders are independent, so valid updates are not rolled back when an
    // unrelated order fails; every failure is reported explicitly.
    const updatedOrders = [];
    const failedOrders = [];
    for (const order of orders) {
      const oldStatus = order.status;
      let transitionClaimed = false;
      const revertBulkClaim = async () => {
        if (!transitionClaimed) return;
        transitionClaimed = false;
        await Order.updateOne(
          { _id: order._id, status },
          { $set: { status: oldStatus } }
        ).catch((e) => console.error('Bulk transition claim revert failed:', e.message));
      };
      try {
        if (oldStatus !== status && !VALID_STATUS_TRANSITIONS[oldStatus].includes(status)) {
          throw new Error(`invalid transition ${oldStatus} → ${status}`);
        }

        // Claim the transition atomically per order — the same race class as
        // the single-update path: a bulk run racing a single update (or two
        // overlapping bulk runs) otherwise passes validation on stale reads and
        // the inventory effects (reserve/consume/restore) run TWICE, silently
        // inflating or draining sellable stock. The no-op case needs no claim.
        if (oldStatus !== status) {
          const claim = await Order.findOneAndUpdate(
            { _id: order._id, status: oldStatus },
            { $set: { status } },
            { new: false }
          );
          if (!claim) {
            throw new Error('order status was just changed by another request — refresh and retry');
          }
          transitionClaimed = true;
        }

        if ((status === 'processing' || status === 'shipped') && oldStatus === 'pending' && !order.inventoryReserved) {
          await ensureProcessingReservation(order);
          order.inventoryReserved = true;
          order.inventoryReservedAt = order.inventoryReservedAt || new Date();
        }

        if ((status === 'shipped' && oldStatus === 'processing') || (status === 'shipped' && oldStatus === 'pending')) {
          await consumeReservationForFulfilledOrder(order);
          order.inventoryUpdated = true;
          if (!order.shippingInfo) order.shippingInfo = {};
          if (!order.shippingInfo.shippedAt) order.shippingInfo.shippedAt = new Date();
        }

        if (status === 'cancelled') {
          if (order.inventoryReserved && !order.inventoryUpdated) {
            await releaseReservationForCancelledOrder(order);
            order.inventoryReserved = false;
          } else if (order.inventoryUpdated && !order.returnRequest?.restocked) {
            // same double-restore guard as the single-update path: a restocked
            // return already brought these units back
            await restoreConsumedForCancelledOrder(order);
            order.inventoryUpdated = false;
            order.inventoryReserved = false;
          }
          // The single-update path released the coupon redemption so the
          // customer can reuse it; bulk cancellations skipped it and locked
          // the coupon forever.
          await releaseRedemptionForOrder(order);
          order.cancellation = {
            reason: notes || 'Cancelled by admin',
            cancelledAt: new Date(),
            cancelledBy: 'Admin',
            refundStatus: order.paymentStatus === 'paid' ? 'pending' : 'not_applicable'
          };
          if (order.cancellation.refundStatus === 'pending') {
            notifyOwnerOfRefundDue(order);
          }
        }

        if (status === 'delivered') {
          if (!order.shippingInfo) order.shippingInfo = {};
          order.shippingInfo.actualDelivery = new Date();
        }

        order.status = status;

        if (!order.timeline) order.timeline = [];
        order.timeline.push({
          action: 'Bulk Status Update',
          details: notes || `Status changed from ${oldStatus} to ${status}`,
          performedAt: new Date(),
          performedBy: 'Admin',
          oldValue: oldStatus,
          newValue: status
        });

        await order.save();
        updatedOrders.push(order._id);
      } catch (orderError) {
        // A failed step must not leave the claimed status behind: the order
        // would sit in the target state with its inventory effects missing.
        await revertBulkClaim();
        failedOrders.push({ orderId: order._id, error: orderError.message });
      }
    }

    if (updatedOrders.length === 0) {
      return res.status(409).json({
        success: false,
        message: `No orders could be updated: ${failedOrders.map((failure) => `${failure.orderId}: ${failure.error}`).join('; ')}`,
        data: { updatedCount: 0, failedCount: failedOrders.length, failedOrders }
      });
    }

    res.json({
      success: true,
      data: {
        updatedCount: updatedOrders.length,
        failedCount: failedOrders.length,
        updatedOrders,
        failedOrders,
      },
      message: failedOrders.length
        ? `${updatedOrders.length} orders updated; ${failedOrders.length} failed validation or inventory checks`
        : `${updatedOrders.length} orders updated successfully`
    });
  } catch (error) {
    console.error('Bulk update status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get order analytics overview
// @route   GET /api/admin/orders/analytics/overview
// @access  Private (Admin)
const getOrderAnalytics = async (req, res) => {
  try {
    const { period = '30d' } = req.query;

    // Calculate date range based on period
    const now = new Date();
    let startDate;

    switch (period) {
      case '7d':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    // Keep analytics in MongoDB aggregation instead of hydrating unbounded order
    // history into the API process.
    // The trend groups by owner-local (IST) day below — the window must start
    // at the owner-local midnight 6 owner-days back, not the server-local one,
    // or the first bucket is silently partial (missing the early IST morning).
    const last7StartDate = ownerLocalDayRangeUtc(ownerLocalDaysAgo(now, 6)).start;
    const totalAmount = { $sum: { $ifNull: ['$total', 0] } };
    // Collected revenue — money actually received (paymentStatus 'paid').
    // Order value and collected revenue are different truths: manual-UPI orders
    // sit in pending_verification, and cancelled/failed orders never brought
    // money in at all. The dashboard used to show one number that silently
    // mixed all of it. Both figures are now exposed with precise labels.
    const paidAmount = { $sum: { $cond: [{ $eq: ['$paymentStatus', 'paid'] }, { $ifNull: ['$total', 0] }, 0] } };
    // Previous window of identical length — the honest basis for the growth
    // indicator the UI shows (it used to render a hardcoded +8.2%).
    const windowMs = now.getTime() - startDate.getTime();
    const prevStartDate = new Date(startDate.getTime() - windowMs);
    const [totalAgg, periodAgg, prevPeriodAgg, statusAgg, paymentAgg, trendAgg] = await Promise.all([
      Order.aggregate([{ $group: { _id: null, orders: { $sum: 1 }, revenue: totalAmount, collected: paidAmount } }]),
      Order.aggregate([
        { $match: { createdAt: { $gte: startDate } } },
        { $group: { _id: null, orders: { $sum: 1 }, revenue: totalAmount, collected: paidAmount,
                    // Cancelled/refunded order value is part of gross Order Value
                    // but it is not incoming money — the UI's gap copy must name it
                    // or the owner reads dead orders as pending revenue.
                    cancelledValue: { $sum: { $cond: [{ $in: ['$status', ['cancelled', 'refunded']] }, { $ifNull: ['$total', 0] }, 0] } } } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: prevStartDate, $lt: startDate } } },
        { $group: { _id: null, orders: { $sum: 1 }, revenue: totalAmount, collected: paidAmount } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: startDate } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: startDate } } },
        { $group: { _id: '$paymentStatus', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { createdAt: { $gte: last7StartDate } } },
        {
          $group: {
            _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: OWNER_TZ } },
            orders: { $sum: 1 },
            revenue: totalAmount,
          },
        },
      ]),
    ]);

    const totalOrders = totalAgg[0]?.orders || 0;
    const totalRevenue = totalAgg[0]?.revenue || 0;
    const averageOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;
    const periodOrderCount = periodAgg[0]?.orders || 0;
    const periodRevenue = periodAgg[0]?.revenue || 0;
    const periodCancelledValue = periodAgg[0]?.cancelledValue || 0;
    const periodAverageOrderValue = periodOrderCount > 0 ? periodRevenue / periodOrderCount : 0;
    const prevPeriodRevenue = prevPeriodAgg[0]?.revenue || 0;
    // null when there is no meaningful baseline — a growth number computed
    // against a zero-rupee previous window is noise, not information.
    const revenueGrowthPct = prevPeriodRevenue > 0
      ? Math.round(((periodRevenue - prevPeriodRevenue) / prevPeriodRevenue) * 1000) / 10
      : null;
    const statusDistribution = Object.fromEntries(statusAgg.map(row => [row._id, row.count]));
    const paymentDistribution = Object.fromEntries(paymentAgg.map(row => [row._id, row.count]));
    const trendByDate = Object.fromEntries(trendAgg.map(row => [row._id, { orders: row.orders, revenue: row.revenue }]));

    const dailyTrends = [];
    for (let i = 6; i >= 0; i--) {
      // Keys are owner-local calendar days, matching the aggregation's
      // timezone-aware grouping — UTC keys would put the first 5.5 IST
      // morning hours into yesterday's bar.
      const key = ownerLocalDaysAgo(now, i);
      dailyTrends.push({
        date: key,
        orders: trendByDate[key]?.orders || 0,
        revenue: trendByDate[key]?.revenue || 0,
      });
    }


    res.json({
      success: true,
      data: {
        totals: {
          totalOrders,
          totalRevenue,
          averageOrderValue,
          collectedRevenue: totalAgg[0]?.collected || 0
        },
        period: {
          periodOrders: periodOrderCount,
          periodRevenue,
          periodCancelledValue,
          periodAverageOrderValue,
          periodCollectedRevenue: periodAgg[0]?.collected || 0,
          prevPeriodRevenue,
          revenueGrowthPct
        },
        statusDistribution,
        paymentDistribution,
        dailyTrends
      }
    });
  } catch (error) {
    console.error('Get order analytics error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Update order items (add/remove/modify)
// @route   PATCH /api/admin/orders/:id/items
// @access  Private (Admin)


// @desc    Update shipping information
// @route   PATCH /api/admin/orders/:id/shipping
// @access  Private (Admin)
const updateShippingInfo = async (req, res) => {
  try {
    const { id } = req.params;
    const { shippingInfo } = req.body;
    const adminId = req.admin?.username || req.admin?.name || 'admin';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    const order = await Order.findById(id).populate('user', 'name email');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    const oldShippingInfo = order.shippingInfo || {};

    // Update shipping info
    order.shippingInfo = {
      ...oldShippingInfo,
      ...shippingInfo
    };

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Shipping Info Updated',
      details: `Shipping information updated`,
      performedAt: new Date(),
      performedBy: adminId,
      oldValue: JSON.stringify(oldShippingInfo),
      newValue: JSON.stringify(order.shippingInfo)
    });

    await order.save();

    // Send shipping notification if tracking number was added and order is shipped.
    // Guest orders have no linked user — fall back to checkout-captured details,
    // same as the status-transition path above.
    const shippingRecipient = order.user?.email
      ? order.user
      : order.guestEmail
        ? { email: order.guestEmail, name: order.guestName || order.shippingAddress?.fullName || 'Customer' }
        : null;
    if (shippingInfo.trackingNumber && order.status === 'shipped' && shippingRecipient) {
      try {
        await sendShippingNotificationEmail(shippingRecipient, order);
      } catch (emailError) {
        console.error('Shipping notification email failed:', emailError);
      }
    }

    res.json({
      success: true,
      data: order,
      message: 'Shipping information updated successfully'
    });
  } catch (error) {
    console.error('Update shipping info error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Create reorder from existing order
// @route   POST /api/admin/orders/:id/reorder
// @access  Private (Admin)
const createReorder = async (req, res) => {
  try {
    const { id } = req.params;
    const { userId } = req.body;
    const adminId = req.admin?.username || req.admin?.name || 'admin';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    const originalOrder = await Order.findById(id);
    if (!originalOrder) {
      return res.status(404).json({
        success: false,
        message: 'Original order not found'
      });
    }

    // Create new order based on original
    const newOrder = new Order({
      user: userId || originalOrder.user,
      items: originalOrder.items,
      subtotal: originalOrder.subtotal,
      shipping: originalOrder.shipping,
      total: originalOrder.total,
      status: 'pending',
      paymentStatus: 'unpaid',
      shippingAddress: originalOrder.shippingAddress,
      isReorder: true,
      originalOrderId: originalOrder._id,
      timeline: [{
        action: 'Order Created',
        details: `Reorder created from order #${originalOrder._id.toString().slice(-8).toUpperCase()}`,
        performedAt: new Date(),
        performedBy: adminId
      }]
    });

    await newOrder.save();

    res.json({
      success: true,
      data: newOrder,
      message: 'Reorder created successfully'
    });
  } catch (error) {
    console.error('Create reorder error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

const razorpayRefundClient = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  ? new Razorpay({ key_id: process.env.RAZORPAY_KEY_ID, key_secret: process.env.RAZORPAY_KEY_SECRET })
  : null;

const refundAttemptKey = (order, refundAmount) => {
  const alreadyRefunded = order.refundInfo?.totalRefundedAmount || order.refundInfo?.amount || 0;
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([
      String(order._id),
      String(order.paymentInfo?.paymentId || ''),
      alreadyRefunded.toFixed(2),
      refundAmount.toFixed(2),
    ]))
    .digest('hex')
    .slice(0, 24);
};

const controlledRefundError = (message, statusCode = 502) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.exposeMessage = true;
  return error;
};

const refundMatchesAttempt = (refund, order, refundAmount, attemptKey, refundReceipt) => refund &&
  Number(refund.amount) === Math.round(refundAmount * 100) &&
  (refund.receipt === refundReceipt || (
    refund.notes?.orderId === order._id.toString() &&
    refund.notes?.refundAttempt === attemptKey
  ));

const findRazorpayRefundAttempt = async (paymentId, order, refundAmount, attemptKey, refundReceipt) => {
  let collection;
  try {
    collection = await withTimeout(
      razorpayRefundClient.refunds.all({ payment_id: paymentId, count: 100 }),
      GATEWAY_TIMEOUT_MS,
      'Razorpay refund lookup'
    );
  } catch (lookupError) {
    console.error('Razorpay refund lookup failed:', lookupError?.error?.description || lookupError.message);
    throw controlledRefundError('Existing gateway refunds could not be verified. Please retry shortly.', 502);
  }

  if (collection?.has_more === true) {
    throw controlledRefundError('Too many gateway refunds exist for this payment to verify safely and require manual reconciliation', 409);
  }

  const matches = (Array.isArray(collection?.items) ? collection.items : [])
    .filter(refund => refundMatchesAttempt(refund, order, refundAmount, attemptKey, refundReceipt) && refund.status !== 'failed');
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw controlledRefundError('Duplicate matching gateway refunds already exist and require manual reconciliation', 409);
  }
  return null;
};

const isDuplicateRefundReceiptError = error => {
  const text = `${error?.error?.description || ''} ${error?.message || ''}`;
  return /duplicate receipt|receipt[^.]*already been used|receipt.*idempotency key/i.test(text);
};

const createRazorpayRefund = async (order, refundAmount, reason) => {
  if (!razorpayRefundClient) {
    const error = new Error('Razorpay refund cannot be processed because gateway keys are not configured');
    error.statusCode = 503;
    error.exposeMessage = true;
    throw error;
  }
  const paymentId = order.paymentInfo?.paymentId;
  if (!paymentId) {
    const error = new Error('Razorpay payment ID is missing for this order');
    error.statusCode = 400;
    error.exposeMessage = true;
    throw error;
  }

  // Razorpay treats refund `receipt` as an idempotency key scoped to the
  // payment. The deterministic attempt key is stable across retries of the
  // same logical ledger step because it includes the pre-refund cumulative
  // total and excludes editable reason text; a later intentional partial
  // refund starts from a different cumulative total and is not blocked.
  const attemptKey = refundAttemptKey(order, refundAmount);
  const refundReceipt = `refund_${attemptKey}`;
  const existingRefund = await findRazorpayRefundAttempt(paymentId, order, refundAmount, attemptKey, refundReceipt);
  if (existingRefund) return existingRefund;

  const refundPayload = {
    amount: Math.round(refundAmount * 100),
    speed: 'normal',
    receipt: refundReceipt,
    notes: {
      orderId: order._id.toString(),
      reason: reason || 'Refund processed by admin',
      refundAttempt: attemptKey,
    },
  };

  try {
    return await withTimeout(
      razorpayRefundClient.payments.refund(paymentId, refundPayload),
      GATEWAY_TIMEOUT_MS,
      'Razorpay refund'
    );
  } catch (refundError) {
    const ambiguousOutcome = isGatewayTimeout(refundError) || !Number.isInteger(refundError?.statusCode);
    const duplicateReceiptOutcome = isDuplicateRefundReceiptError(refundError);
    if (!ambiguousOutcome && !duplicateReceiptOutcome) throw refundError;

    try {
      const recoveredRefund = await findRazorpayRefundAttempt(paymentId, order, refundAmount, attemptKey, refundReceipt);
      if (recoveredRefund) return recoveredRefund;
    } catch (recoveryError) {
      console.error('Razorpay refund recovery lookup failed:', recoveryError.message);
    }

    const indeterminateError = controlledRefundError(
      'Payment gateway refund outcome could not be verified. Wait a few minutes and check the gateway before retrying; a completed attempt will be reused automatically.',
      502
    );
    indeterminateError.preserveRefundLock = true;
    throw indeterminateError;
  }
};

// @desc    Process refund for an order
// @route   POST /api/admin/orders/:id/refund
// @access  Private (Admin)
const processRefund = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, reason, refundMethod = 'original_payment' } = req.body;
    const adminId = req.admin?.username || req.admin?.name || 'Admin';

    if (!mongoose.Types.ObjectId.isValid(id)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid order ID'
      });
    }

    let order = await Order.findById(id).populate('user', 'name email');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    // Validate order can be refunded
    if (order.paymentStatus !== 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Only paid orders can be refunded'
      });
    }

    if (order.paymentStatus === 'refunded') {
      return res.status(400).json({
        success: false,
        message: 'Order has already been refunded'
      });
    }

    // Calculate and validate refund amount (full or partial)
    if (amount !== undefined && (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0)) {
      return res.status(400).json({
        success: false,
        message: 'Refund amount must be a positive number'
      });
    }
    const refundAmount = amount === undefined ? order.total : amount;
    if (refundAmount > order.total) {
      return res.status(400).json({
        success: false,
        message: 'Refund amount cannot exceed order total'
      });
    }

    // Partial refunds leave the order paid, so this endpoint can be called
    // repeatedly. Without a cumulative check each call validated only itself:
    // two 60% refunds both passed, the second OVERWROTE the first's record,
    // and 120% of the order total went out. Seed from the legacy single-shot
    // amount for orders refunded before cumulative tracking existed.
    // Serialize refund processing per order with a leased atomic mutex:
    // concurrent refunds (double-click, two admins) otherwise both pass the
    // cumulative-cap validation on their own stale copies and BOTH fire the
    // gateway/manual refund before either ledger write lands — direct money
    // loss, the most severe race in the admin surface. The lease self-expires
    // so a crashed request never wedges the order. Claim BEFORE the fresh
    // read so everything downstream is authoritative.
    const refundLockLease = new Date(Date.now() + 5 * 60 * 1000);
    const refundClaim = await Order.findOneAndUpdate(
      {
        _id: id,
        $or: [
          { refundLockUntil: { $exists: false } },
          { refundLockUntil: null },
          { refundLockUntil: { $lt: new Date() } },
        ],
      },
      { $set: { refundLockUntil: refundLockLease } }
    );
    if (!refundClaim) {
      return res.status(409).json({
        success: false,
        message: 'Another refund is already being processed for this order — wait a moment and check the order before retrying'
      });
    }
    let refundLockHeld = true;
    let preserveRefundLockOnAmbiguousOutcome = false;
    const releaseRefundLock = async () => {
      if (!refundLockHeld) return;
      refundLockHeld = false;
      await Order.updateOne({ _id: id }, { $unset: { refundLockUntil: 1 } }).catch(() => {});
    };
    try {
    // Re-read inside the lock: all downstream validation and ledger math must
    // use authoritative state, not the pre-claim copy.
    order = await Order.findById(id).populate('user', 'name email');
    if (!order || order.paymentStatus !== 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Order is no longer in a refundable state'
      });
    }

    const alreadyRefunded = order.refundInfo?.totalRefundedAmount || order.refundInfo?.amount || 0;
    if (alreadyRefunded + refundAmount > order.total) {
      return res.status(400).json({
        success: false,
        message: `Refund would exceed the order total — ₹${alreadyRefunded.toFixed(2)} of ₹${order.total.toFixed(2)} already refunded`
      });
    }

    // Razorpay refunds must succeed at the gateway before local state changes.
    // Manual payment methods are still recorded as externally processed refunds.
    let refundReference;
    let gatewayRefund = null;
    if (order.paymentInfo?.method === 'razorpay') {
      try {
        gatewayRefund = await createRazorpayRefund(order, refundAmount, reason);
        refundReference = gatewayRefund.id;
      } catch (refundError) {
        if (refundError.preserveRefundLock) preserveRefundLockOnAmbiguousOutcome = true;
        return res.status(refundError.statusCode || 502).json({
          success: false,
          message: refundError.exposeMessage ? refundError.message : 'Payment gateway refund failed; order was not marked refunded'
        });
      }
    } else {
      refundReference = 'MANUAL_REF_' + Date.now() + '_' + Math.random().toString(36).slice(2, 11).toUpperCase();
    }

    const totalAfterThis = alreadyRefunded + refundAmount;
    const isFullRefund = totalAfterThis >= order.total - 0.001;

    // Update order with refund info. Partial refunds do not make the whole
    // order look refunded; they remain paid with refund metadata attached.
    if (isFullRefund) order.paymentStatus = 'refunded';
    order.refundInfo = {
      amount: refundAmount,
      totalRefundedAmount: totalAfterThis,
      reason: reason || 'Refund processed by admin',
      processedAt: new Date(),
      refundMethod,
      refundReference,
      gatewayRefundId: gatewayRefund?.id,
      partial: !isFullRefund
    };
    if (order.paymentReconciliation?.required) {
      order.paymentReconciliation.required = false;
      order.paymentReconciliation.resolution = 'refunded';
      order.paymentReconciliation.resolvedAt = new Date();
    }

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Refund Processed',
      details: `${isFullRefund ? 'Full' : 'Partial'} refund of ₹${refundAmount.toFixed(2)} processed. Reference: ${escapeHtml(refundReference)}`,
      performedAt: new Date(),
      performedBy: adminId,
      oldValue: 'paid',
      newValue: isFullRefund ? 'refunded' : 'partially_refunded'
    });

    // If order is cancelled, update cancellation refund status
    if (order.status === 'cancelled' && order.cancellation) {
      order.cancellation.refundStatus = isFullRefund ? 'processed' : 'pending';
    }

    await order.save();

    // Send refund notification email — guest orders included: a refund is
    // the one email a customer waiting on money must never miss.
    const refundRecipient = orderRecipient(order);
    if (refundRecipient) {
      try {
        const { sendEmail } = require('../utils/email');
        await sendEmail({
          email: refundRecipient.email,
          subject: `Refund Processed - Order #${order._id.toString().slice(-8).toUpperCase()}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #28a745;">Refund Processed</h2>
              <p>Hi ${escapeHtml(refundRecipient.name || 'there')},</p>
              <p>Your refund has been successfully processed.</p>
              <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3>Refund Details</h3>
                <p><strong>Order #:</strong> ${order._id.toString().slice(-8).toUpperCase()}</p>
                <p><strong>Refund Amount:</strong> ₹${refundAmount.toFixed(2)}</p>
                <p><strong>Refund Reference:</strong> ${escapeHtml(refundReference)}</p>
                <p><strong>Refund Method:</strong> ${escapeHtml(refundMethod.replace('_', ' '))}</p>
                ${reason ? `<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ''}
              </div>
              <p>The refund will be credited to your original payment method within 5-10 business days.</p>
              <p>If you have any questions, please contact our support team.</p>
            </div>
          `,
          message: `Refund processed for Order #${order._id.toString().slice(-8).toUpperCase()}`
        });
      } catch (emailError) {
        console.error('Refund notification email failed:', emailError);
      }
    }

    res.json({
      success: true,
      data: {
        order,
        refund: {
          amount: refundAmount,
          reference: refundReference,
          method: refundMethod,
          processedAt: order.refundInfo.processedAt
        }
      },
      message: isFullRefund ? 'Refund processed successfully' : 'Partial refund processed successfully'
    });
    } finally {
      if (!preserveRefundLockOnAmbiguousOutcome) await releaseRefundLock();
    }
  } catch (error) {
    console.error('Process refund error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get refund statistics
// @route   GET /api/admin/orders/refunds/stats
// @access  Private (Admin)
const getRefundStats = async (req, res) => {
  try {
    const { period = '30d' } = req.query;

    const now = new Date();
    let startDate;

    switch (period) {
      case '7d':
        startDate = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
        break;
      case '30d':
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        break;
      case '90d':
        startDate = new Date(now.getTime() - 90 * 24 * 60 * 60 * 1000);
        break;
      default:
        startDate = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    }

    const refundedOrders = await Order.find({
      paymentStatus: 'refunded',
      'refundInfo.processedAt': { $gte: startDate }
    }).lean();

    const totalRefunds = refundedOrders.length;
    const totalRefundAmount = refundedOrders.reduce(
      (sum, order) => sum + (order.refundInfo?.amount || 0),
      0
    );

    // Group by reason
    const reasonCounts = {};
    refundedOrders.forEach(order => {
      const reason = order.refundInfo?.reason || 'Not specified';
      reasonCounts[reason] = (reasonCounts[reason] || 0) + 1;
    });

    res.json({
      success: true,
      data: {
        totalRefunds,
        totalRefundAmount,
        averageRefund: totalRefunds > 0 ? totalRefundAmount / totalRefunds : 0,
        reasonCounts,
        period
      }
    });
  } catch (error) {
    console.error('Get refund stats error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// Respond to a return request
const respondToReturn = async (req, res) => {
  try {
    const { id: orderId } = req.params;
    const { status, adminResponse } = req.body;

    if (!status || !['approved', 'rejected'].includes(status)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid return status. Must be "approved" or "rejected"'
      });
    }

    const order = await Order.findById(orderId).populate('user', 'name email');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!order.returnRequest?.requested) {
      return res.status(400).json({
        success: false,
        message: 'No return request found for this order'
      });
    }

    // Return decisions are final. Re-deciding silently overwrote adminResponse
    // and respondedAt (verified live 2026-12-23) — the customer could be told
    // 'approved' while the record flipped underneath them, and a flip back to
    // approved would rely on restock idempotency to stay honest. Refuse
    // instead; a wrong decision is corrected operationally, not by rewrite.
    if (order.returnRequest.status && order.returnRequest.status !== 'pending') {
      return res.status(409).json({
        success: false,
        message: `This return was already ${order.returnRequest.status} — decisions are final and cannot be rewritten`
      });
    }

    order.returnRequest.status = status;
    order.returnRequest.adminResponse = adminResponse || '';
    order.returnRequest.respondedAt = new Date();

    // Approved returns put units back into sellable stock. Fulfillment consumed
    // them (stock and reservation both decremented) and nothing ever added them
    // back — before this, every approved return silently shrank the merchant's
    // inventory forever. 'approved' is the only positive terminal transition the
    // API exposes, so restock happens here; the restocked flag makes the
    // operation idempotent even if the status is flipped back and forth.
    // Restock only units the order actually consumed. Legacy/migrated orders
    // can lack consumption (verified live 2026-12-23: a fixture with no
    // inventory consumption still restocked +2, inflating sellable stock with
    // units that never left the shelf).
    const orderConsumedInventory = !!order.inventoryUpdated;
    if (status === 'approved' && !order.returnRequest.restocked && orderConsumedInventory) {
      // Claim the restock atomically BEFORE touching inventory: two concurrent
      // approvals (double-click, two admins) both used to pass the in-memory
      // flag check and restock the same units TWICE — the document version
      // conflict only surfaces at order.save(), after the loser's inventory
      // increments have already been applied. Verified live 2026-12-19.
      const restockClaimed = await Order.findOneAndUpdate(
        { _id: order._id, 'returnRequest.restocked': { $ne: true } },
        { $set: { 'returnRequest.restocked': true } }
      );
      if (!restockClaimed) {
        // Another approval is already restocking (or did) — skip inventory
        // work entirely but let the status/timeline update proceed.
        order.returnRequest.restocked = true;
      } else {
      for (const item of order.items) {
        try {
          const product = await Product.findById(item.product);
          if (!product || !product.trackInventory) continue;
          if (product.hasVariants) {
            const { findMatchingVariant } = require('../utils/orderPricing');
            const variant = findMatchingVariant(product, item.selectedSize, item.selectedColor);
            if (variant) {
              await product.restockVariantInventory(variant._id, item.quantity);
            } else {
              await product.restock(item.quantity);
            }
          } else {
            await product.restock(item.quantity);
          }
        } catch (restockError) {
          // A deleted product or malformed item must not block the return
          // decision itself — log and continue with the remaining items.
          console.error(`Return restock failed for item ${item.product}:`, restockError.message);
        }
      }
      order.returnRequest.restocked = true;
      }
    }

    // Add to timeline
    order.timeline.push({
      action: `return_${status}`,
      details: `Return request ${status}${adminResponse ? ': ' + adminResponse : ''}`,
      performedAt: new Date(),
      performedBy: 'admin'
    });

    await order.save();

    // Tell the customer — a person waiting on a return decision must not have
    // to keep re-checking the tracking page. Awaited but failure-proofed the
    // same way the status-update emails are: mail trouble never fails the
    // admin's decision.
    const recipient = order.user?.email
      ? order.user
      : order.guestEmail
        ? { email: order.guestEmail, name: order.guestName || order.shippingAddress?.fullName || 'Customer' }
        : null;
    if (recipient) {
      try {
        await sendReturnDecisionEmail(recipient, order, status, adminResponse);
      } catch (emailError) {
        console.error('Return decision email failed:', emailError.message);
      }
    }

    return res.status(200).json({
      success: true,
      message: `Return request ${status}`,
      data: {
        orderId: order._id,
        returnRequest: order.returnRequest
      }
    });
  } catch (error) {
    console.error('Respond to return error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

module.exports = {
  getAllOrders,
  getOrderById,
  updateOrderStatus,
  updatePaymentStatus,
  addOrderNotes,
  bulkUpdateStatus,
  getOrderAnalytics,
  updateShippingInfo,
  createReorder,
  processRefund,
  getRefundStats,
  respondToReturn
};
