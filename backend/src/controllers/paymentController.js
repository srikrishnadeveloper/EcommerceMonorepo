const { orderRecipient } = require('../utils/orderRecipient');
const { notifyOwner } = require('../utils/ownerNotify');
const Order = require('../models/Order');
const { sendEmail } = require('../utils/email');
const Razorpay = require('razorpay');
const crypto = require('crypto');
const { guestAccessTokenMatches } = require('../utils/guestAccess');
const { ensureProcessingReservation } = require('../utils/orderInventory');
const { withTimeout, isGatewayTimeout, GATEWAY_TIMEOUT_MS } = require('../utils/withTimeout');
const { isNonEmptyString, isObjectIdString } = require('../utils/inputValidation');
const { escapeHtml } = require('../utils/htmlEscape');

const PAYMENT_CURRENCY = process.env.PAYMENT_CURRENCY || 'INR';

const normalizeEmail = (value) => String(value || '').trim().toLowerCase();

const orderOwnerId = (order) => {
  if (!order?.user) return null;
  return String(order.user._id || order.user);
};

const requestUserId = (req) => {
  if (!req.user) return null;
  return String(req.user._id || req.user.id || '');
};

const canAccessOrder = (req, order, guestEmailProof = '', guestAccessTokenProof = '') => {
  const ownerId = orderOwnerId(order);
  if (ownerId) return requestUserId(req) === ownerId;
  if (guestAccessTokenMatches(order, guestAccessTokenProof)) return true;
  // Legacy fallback for orders created before capability tokens existed.
  const expectedGuestEmail = normalizeEmail(order.guestEmail);
  return Boolean(expectedGuestEmail) && normalizeEmail(guestEmailProof) === expectedGuestEmail;
};

const requireOrderOwnership = (req, res, order) => {
  const ownerId = orderOwnerId(order);
  if (ownerId && requestUserId(req) === ownerId) return true;
  res.status(403).json({ success: false, message: 'You do not have access to this order' });
  return false;
};

const requireOrderAccess = (req, res, order, guestEmailProof = '', guestAccessTokenProof = '') => {
  if (canAccessOrder(req, order, guestEmailProof, guestAccessTokenProof)) return true;
  res.status(403).json({ success: false, message: 'You do not have access to this order' });
  return false;
};

const rejectCancelledOrder = (res, order) => {
  if (order.status !== 'cancelled') return false;
  res.status(409).json({ success: false, message: 'Cancelled orders cannot be paid or reactivated through checkout' });
  return true;
};


const reserveForProcessingOrRespond = async (res, order) => {
  try {
    await ensureProcessingReservation(order);
    return true;
  } catch (inventoryError) {
    res.status(409).json({
      success: false,
      message: `Payment cannot be completed because inventory is insufficient: ${inventoryError.message}`
    });
    return false;
  }
};

// Reconciliation states mean money was captured that cannot cleanly fulfill —
// the worst class of surprise for a store owner. They were recorded in the
// database but invisible unless someone happened to open the admin panel.
const notifyOwnerOfReconciliation = (order, what) => {
  try {
    const label = order.orderNumber || order._id.toString().slice(-8).toUpperCase();
    notifyOwner({
      subject: `Payment needs review — order #${label} (₹${(order.total || 0).toFixed(2)})`,
      message: `${what} Order #${label} now requires a refund or manual fulfillment decision in the admin panel.`,
    });
  } catch (e) {
    console.error('reconciliation owner notification failed:', e.message);
  }
};

const recordPaymentInventoryConflict = async (order, razorpayPaymentId, razorpayOrderId, inventoryError) => {
  order.paymentStatus = 'paid';
  order.paymentInfo = {
    paymentId: razorpayPaymentId,
    transactionId: razorpayOrderId,
    method: 'razorpay',
    status: 'paid_inventory_review',
    paidAt: new Date(),
    amount: order.total
  };
  order.paymentReconciliation = {
    required: true,
    reason: inventoryError.message,
    paymentId: razorpayPaymentId,
    detectedAt: new Date(),
    resolution: 'pending_refund_or_manual_fulfillment'
  };
  if (!order.timeline) order.timeline = [];
  order.timeline.push({
    action: 'Payment Reconciliation Required',
    details: `Payment ${razorpayPaymentId} was accepted but inventory could not be reserved: ${inventoryError.message}`,
    performedAt: new Date(),
    performedBy: 'System'
  });
  await order.save();
  notifyOwnerOfReconciliation(order, `Payment was captured but inventory could not be reserved (${inventoryError.message}).`);
};

const completeRazorpayPayment = async (order, razorpayPaymentId, razorpayOrderId) => {
  if (
    order.paymentStatus === 'paid' &&
    order.paymentInfo?.paymentId === razorpayPaymentId &&
    order.paymentInfo?.transactionId === razorpayOrderId
  ) {
    return { alreadyCompleted: true };
  }

  if (order.paymentStatus === 'paid') {
    return { conflictingPayment: true };
  }

  if (order.status === 'cancelled') {
    order.paymentStatus = 'paid';
    order.paymentInfo = {
      paymentId: razorpayPaymentId,
      transactionId: razorpayOrderId,
      method: 'razorpay',
      status: 'paid_cancelled_review',
      paidAt: new Date(),
      amount: order.total
    };
    order.paymentReconciliation = {
      required: true,
      reason: 'Payment was captured after the order had been cancelled',
      paymentId: razorpayPaymentId,
      detectedAt: new Date(),
      resolution: 'pending_refund_or_manual_fulfillment'
    };
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Payment Reconciliation Required',
      details: `Payment ${razorpayPaymentId} was captured after cancellation and requires refund review`,
      performedAt: new Date(),
      performedBy: 'System'
    });
    await order.save();
    notifyOwnerOfReconciliation(order, 'Payment was captured after the order had already been cancelled.');
    return { cancelledConflict: true };
  }

  try {
    await ensureProcessingReservation(order);
  } catch (inventoryError) {
    await recordPaymentInventoryConflict(order, razorpayPaymentId, razorpayOrderId, inventoryError);
    return { inventoryConflict: true, message: inventoryError.message };
  }

  order.paymentStatus = 'paid';
  order.status = 'processing';
  order.paymentInfo = {
    paymentId: razorpayPaymentId,
    transactionId: razorpayOrderId,
    method: 'razorpay',
    status: 'completed',
    paidAt: new Date(),
    amount: order.total
  };

  if (!order.timeline) order.timeline = [];
  order.timeline.push({
    action: 'Payment Received',
    details: `Payment of ${order.total.toFixed(2)} ${PAYMENT_CURRENCY} received via Razorpay`,
    performedAt: new Date(),
    performedBy: 'System'
  });

  await order.save();

  const paymentRecipient = orderRecipient(order);
  if (paymentRecipient) {
    try {
      await sendEmail({
        email: paymentRecipient.email,
        subject: `Payment Confirmed - Order #${order._id.toString().slice(-8).toUpperCase()}`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #28a745;">Payment Successful!</h2>
            <p>Hi ${escapeHtml(paymentRecipient.name || 'there')},</p>
            <p>Your payment has been successfully processed.</p>
            <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
              <h3>Payment Details</h3>
              <p><strong>Order #:</strong> ${order._id.toString().slice(-8).toUpperCase()}</p>
              <p><strong>Transaction ID:</strong> ${escapeHtml(razorpayPaymentId)}</p>
              <p><strong>Amount:</strong> ${order.total.toFixed(2)} ${PAYMENT_CURRENCY}</p>
              <p><strong>Payment Method:</strong> Razorpay</p>
              <p><strong>Date:</strong> ${new Date().toLocaleString()}</p>
            </div>
            <p>Your order is now being processed and will be shipped soon.</p>
            <p>Thank you for your purchase!</p>
          </div>
        `,
        message: `Payment confirmed for Order #${order._id.toString().slice(-8).toUpperCase()}`
      });
    } catch (emailError) {
      console.error('Payment confirmation email failed:', emailError);
    }
  }

  return { completed: true };
};

const secureHexEqual = (expected, actual) => {
  try {
    const a = Buffer.from(String(expected || ''), 'hex');
    const b = Buffer.from(String(actual || ''), 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
};

// Create Razorpay client when keys are present
const razorpayClient = (process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET)
  ? new Razorpay({
      key_id: process.env.RAZORPAY_KEY_ID,
      key_secret: process.env.RAZORPAY_KEY_SECRET
    })
  : null;

/**
 * Dummy Payment System
 * Simulates payment processing without real payment gateway
 * Replace with Razorpay/Stripe when ready for production
 */

// Simulated payment methods
const PAYMENT_METHODS = {
  CARD: 'card',
  UPI: 'upi',
  NET_BANKING: 'net_banking',
  WALLET: 'wallet',
  COD: 'cod'
};

const toSubUnit = (amount) => {
  // Razorpay expects the smallest currency unit (paise for INR)
  const numericAmount = Number(amount) || 0;
  return Math.max(1, Math.round(numericAmount * 100));
};

const ensureRazorpayConfigured = () => {
  const keyId = process.env.RAZORPAY_KEY_ID || '';
  const keySecret = process.env.RAZORPAY_KEY_SECRET || '';
  const placeholders = ['rzp_test_key', 'razorpay_test_secret'];

  if (!razorpayClient) {
    throw new Error('Razorpay keys are missing. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.');
  }
  if (placeholders.includes(keyId) || placeholders.includes(keySecret)) {
    throw new Error('Razorpay keys are placeholders. Update config.env with your actual test key/secret.');
  }
};

// Generate dummy payment ID
const generatePaymentId = () => {
  return 'PAY_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9).toUpperCase();
};

// Generate dummy transaction ID
const generateTransactionId = () => {
  return 'TXN_' + Date.now() + '_' + Math.random().toString(36).substr(2, 9).toUpperCase();
};

// @desc    Initialize payment for an order
// @route   POST /api/payments/initiate
// @access  Private
const initiatePayment = async (req, res) => {
  try {
    const { orderId, paymentMethod = PAYMENT_METHODS.CARD } = req.body;

    if (!isObjectIdString(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid order ID is required'
      });
    }

    const order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!requireOrderOwnership(req, res, order)) return;
    if (rejectCancelledOrder(res, order)) return;

    if (order.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Order is already paid'
      });
    }

    // Generate dummy payment session
    const paymentSession = {
      paymentId: generatePaymentId(),
      orderId: order._id,
      amount: order.total,
      currency: 'INR',
      paymentMethod,
      status: 'pending',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 15 * 60 * 1000) // 15 minutes
    };

    // Store payment info in order
    order.paymentInfo = {
      paymentId: paymentSession.paymentId,
      method: paymentMethod,
      status: 'initiated',
      initiatedAt: new Date()
    };
    await order.save();

    res.status(200).json({
      success: true,
      data: {
        paymentSession,
        // For dummy system, provide test card details
        testDetails: {
          card: {
            number: '4111 1111 1111 1111',
            expiry: '12/25',
            cvv: '123',
            name: 'Test User'
          },
          upi: 'test@upi',
          note: 'This is a dummy payment system. Use any details to simulate payment.'
        }
      }
    });
  } catch (error) {
    console.error('Initiate payment error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Process payment (simulate success/failure)
// @route   POST /api/payments/process
// @access  Private
const processPayment = async (req, res) => {
  try {
    const { orderId, paymentId, paymentDetails } = req.body;

    if (!isObjectIdString(orderId) || !isNonEmptyString(paymentId, 200)) {
      return res.status(400).json({
        success: false,
        message: 'Valid order ID and payment ID are required'
      });
    }

    const order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash').populate('user', 'name email');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!requireOrderOwnership(req, res, order)) return;
    if (rejectCancelledOrder(res, order)) return;

    if (order.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Order is already paid'
      });
    }

    // Simulate payment processing delay
    await new Promise(resolve => setTimeout(resolve, 1000));

    // Simulate payment success (90% success rate for testing)
    // Use simulateFailure: true in paymentDetails to force failure
    const shouldFail = paymentDetails?.simulateFailure || Math.random() < 0.1;

    if (shouldFail) {
      order.paymentInfo = {
        ...order.paymentInfo,
        status: 'failed',
        failedAt: new Date(),
        failureReason: 'Payment declined by bank'
      };
      await order.save();

      return res.status(400).json({
        success: false,
        message: 'Payment failed. Please try again.',
        data: {
          paymentId,
          status: 'failed',
          reason: 'Payment declined by bank'
        }
      });
    }

    // Payment successful
    const transactionId = generateTransactionId();
    if (!(await reserveForProcessingOrRespond(res, order))) return;
    
    order.paymentStatus = 'paid';
    order.status = 'processing'; // Auto-move to processing after payment
    order.paymentInfo = {
      paymentId,
      transactionId,
      method: order.paymentInfo?.method || 'card',
      status: 'completed',
      paidAt: new Date(),
      amount: order.total
    };

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'Payment Received',
      details: `Payment of ₹${order.total.toFixed(2)} received via ${escapeHtml(order.paymentInfo.method)}`,
      performedAt: new Date(),
      performedBy: 'System'
    });

    await order.save();

    // Send payment confirmation email
    const payRecipient = orderRecipient(order);
    if (payRecipient) {
      try {
        await sendEmail({
          email: payRecipient.email,
          subject: `Payment Confirmed - Order #${order._id.toString().slice(-8).toUpperCase()}`,
          html: `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #28a745;">Payment Successful!</h2>
              <p>Hi ${escapeHtml(payRecipient.name || 'there')},</p>
              <p>Your payment has been successfully processed.</p>
              <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
                <h3>Payment Details</h3>
                <p><strong>Order #:</strong> ${order._id.toString().slice(-8).toUpperCase()}</p>
                <p><strong>Transaction ID:</strong> ${escapeHtml(transactionId)}</p>
                <p><strong>Amount:</strong> ₹${order.total.toFixed(2)}</p>
                <p><strong>Payment Method:</strong> ${escapeHtml(order.paymentInfo.method)}</p>
                <p><strong>Date:</strong> ${new Date().toLocaleString()}</p>
              </div>
              <p>Your order is now being processed and will be shipped soon.</p>
              <p>Thank you for your purchase!</p>
            </div>
          `,
          message: `Payment confirmed for Order #${order._id.toString().slice(-8).toUpperCase()}`
        });
      } catch (emailError) {
        console.error('Payment confirmation email failed:', emailError);
      }
    }

    res.status(200).json({
      success: true,
      message: 'Payment successful',
      data: {
        paymentId,
        transactionId,
        status: 'completed',
        amount: order.total,
        paidAt: order.paymentInfo.paidAt,
        order: {
          _id: order._id,
          status: order.status,
          paymentStatus: order.paymentStatus
        }
      }
    });
  } catch (error) {
    console.error('Process payment error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error',
      error: process.env.NODE_ENV === 'development' ? error.message : undefined
    });
  }
};

// @desc    Get payment status
// @route   GET /api/payments/:orderId/status
// @access  Private
const getPaymentStatus = async (req, res) => {
  try {
    const { orderId } = req.params;

    if (!isObjectIdString(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid order ID is required'
      });
    }

    const order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!requireOrderOwnership(req, res, order)) return;

    res.status(200).json({
      success: true,
      data: {
        orderId: order._id,
        paymentStatus: order.paymentStatus,
        paymentInfo: order.paymentInfo || null,
        total: order.total
      }
    });
  } catch (error) {
    console.error('Get payment status error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

const razorpayOrderCreationLocks = new Map();

async function withRazorpayOrderCreationLock(orderId, operation) {
  const key = String(orderId);
  const previous = razorpayOrderCreationLocks.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  razorpayOrderCreationLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (razorpayOrderCreationLocks.get(key) === current) {
      razorpayOrderCreationLocks.delete(key);
    }
  }
}

// @desc    Process COD order (Cash on Delivery)
// @route   POST /api/payments/cod
// @access  Private
const processCOD = async (req, res) => {
  try {
    const { orderId, guestEmail = '', guestAccessToken = '' } = req.body;

    if (!isObjectIdString(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid order ID is required'
      });
    }

    const order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash').populate('user', 'name email');
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!requireOrderAccess(req, res, order, guestEmail, guestAccessToken)) return;
    if (rejectCancelledOrder(res, order)) return;

    if (order.paymentInfo?.method === 'cod' && order.paymentInfo?.status === 'pending_cod' && order.status === 'processing') {
      return res.status(200).json({
        success: true,
        message: 'COD order is already confirmed',
        data: {
          orderId: order._id,
          status: order.status,
          paymentMethod: 'cod',
          total: order.total,
          note: 'Please keep exact amount ready at the time of delivery'
        }
      });
    }
    if (order.status !== 'pending') {
      return res.status(409).json({
        success: false,
        message: 'Order is already being processed with an existing payment method'
      });
    }

    if (!(await reserveForProcessingOrRespond(res, order))) return;

    // COD orders remain unpaid until delivery
    order.paymentInfo = {
      paymentId: generatePaymentId(),
      method: 'cod',
      status: 'pending_cod',
      initiatedAt: new Date()
    };
    order.status = 'processing';

    // Add timeline entry
    if (!order.timeline) order.timeline = [];
    order.timeline.push({
      action: 'COD Order Confirmed',
      details: 'Order confirmed for Cash on Delivery',
      performedAt: new Date(),
      performedBy: 'System'
    });

    await order.save();

    res.status(200).json({
      success: true,
      message: 'COD order confirmed',
      data: {
        orderId: order._id,
        status: order.status,
        paymentMethod: 'cod',
        total: order.total,
        note: 'Please keep exact amount ready at the time of delivery'
      }
    });
  } catch (error) {
    console.error('Process COD error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Create Razorpay order for checkout
// @route   POST /api/payments/razorpay/order
// @access  Private
const controlledGatewayError = (message, statusCode = 502) => {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.exposeMessage = true;
  return error;
};

const razorpayReceiptForOrder = order => `order_${order._id}`;

const gatewayOrderShapeMatches = (candidate, order, receipt) => candidate &&
  candidate.receipt === receipt &&
  Number(candidate.amount) === toSubUnit(order.total) &&
  candidate.currency === PAYMENT_CURRENCY;

const findGatewayOrderByReceipt = async order => {
  const receipt = razorpayReceiptForOrder(order);
  let collection;
  try {
    collection = await withTimeout(
      razorpayClient.orders.all({ receipt, count: 10 }),
      GATEWAY_TIMEOUT_MS,
      'Razorpay receipt lookup'
    );
  } catch (lookupError) {
    console.error('Razorpay receipt lookup failed:', lookupError?.error?.description || lookupError.message);
    throw controlledGatewayError('Existing payment orders could not be verified. Please retry shortly.', 502);
  }

  if (collection?.has_more === true) {
    throw controlledGatewayError('Too many payment gateway orders share this receipt to verify safely and require manual reconciliation', 409);
  }

  const items = Array.isArray(collection?.items) ? collection.items : [];
  const receiptMatches = items.filter(candidate => candidate?.receipt === receipt);
  if (receiptMatches.length === 0) return null;

  const exactMatches = receiptMatches.filter(candidate => gatewayOrderShapeMatches(candidate, order, receipt));
  if (exactMatches.length === 1) return exactMatches[0];
  if (exactMatches.length > 1) {
    throw controlledGatewayError('Multiple payment gateway orders already exist for this order and require manual reconciliation', 409);
  }
  throw controlledGatewayError('An existing payment gateway order conflicts with this order and requires manual reconciliation', 409);
};

const isDuplicateOrderReceiptError = error => {
  const text = `${error?.error?.description || ''} ${error?.message || ''}`;
  return /same\s+receipt|receipt[^.]*already been created|receipt.*idempotency key/i.test(text);
};

const reusableGatewayOrder = (gatewayOrder, order, expectedId = null) => gatewayOrder &&
  (!expectedId || gatewayOrder.id === expectedId) &&
  Number(gatewayOrder.amount) === toSubUnit(order.total) &&
  gatewayOrder.currency === PAYMENT_CURRENCY &&
  ['created', 'attempted'].includes(gatewayOrder.status);

const createRazorpayOrderForRequest = async (req, res) => {
  let orderLockHeld = false;
  let preserveOrderLockOnAmbiguousOutcome = false;
  let lockedOrderId = null;
  try {
    ensureRazorpayConfigured();
    const { orderId, guestEmail = '', guestAccessToken = '' } = req.body;

    if (!isObjectIdString(orderId)) {
      return res.status(400).json({ success: false, message: 'A valid order ID is required' });
    }

    let order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash');
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (!requireOrderAccess(req, res, order, guestEmail, guestAccessToken)) return;
    if (rejectCancelledOrder(res, order)) return;

    if (order.paymentStatus === 'paid') {
      return res.status(400).json({ success: false, message: 'Order is already paid' });
    }

    if (order.paymentInfo?.method === 'razorpay' && order.paymentInfo?.paymentId && order.paymentInfo?.status !== 'failed') {
      const existingOrderId = order.paymentInfo.paymentId;
      let existingGatewayOrder;
      try {
        existingGatewayOrder = await withTimeout(razorpayClient.orders.fetch(existingOrderId), GATEWAY_TIMEOUT_MS, 'Razorpay order fetch');
      } catch (fetchError) {
        console.error('Existing Razorpay order lookup failed:', fetchError?.error?.description || fetchError.message);
        return res.status(502).json({ success: false, message: 'Existing payment order could not be verified. Please retry shortly.' });
      }

      if (reusableGatewayOrder(existingGatewayOrder, order, existingOrderId)) {
        return res.status(200).json({
          success: true,
          data: {
            orderId: order._id,
            razorpayOrderId: existingGatewayOrder.id,
            amount: existingGatewayOrder.amount,
            currency: existingGatewayOrder.currency,
            keyId: process.env.RAZORPAY_KEY_ID
          }
        });
      }
      return res.status(409).json({ success: false, message: 'A Razorpay payment attempt is already associated with this order' });
    }

    // Serialize creation across processes before the receipt lookup/write pair.
    // Razorpay rejects duplicate receipts, but that rejection does not include
    // the existing order id; the lease avoids duplicate-write recovery races
    // while one worker performs the lookup needed to reuse that existing order.
    const creationLease = new Date(Date.now() + 2 * 60 * 1000);
    const creationClaim = await Order.findOneAndUpdate(
      {
        _id: orderId,
        $or: [
          { razorpayOrderLockUntil: { $exists: false } },
          { razorpayOrderLockUntil: null },
          { razorpayOrderLockUntil: { $lt: new Date() } },
        ],
      },
      { $set: { razorpayOrderLockUntil: creationLease } }
    );
    if (!creationClaim) {
      return res.status(409).json({ success: false, message: 'A payment order is already being created for this order. Please wait and retry.' });
    }
    orderLockHeld = true;
    lockedOrderId = orderId;

    // Re-read inside the distributed lease: another worker may have completed
    // the gateway write and local paymentInfo save while this request waited.
    order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash');
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }
    if (!requireOrderAccess(req, res, order, guestEmail, guestAccessToken)) return;
    if (rejectCancelledOrder(res, order)) return;
    if (order.paymentStatus === 'paid') {
      return res.status(400).json({ success: false, message: 'Order is already paid' });
    }

    let gatewayOrder = null;
    if (order.paymentInfo?.method === 'razorpay' && order.paymentInfo?.paymentId && order.paymentInfo?.status !== 'failed') {
      try {
        const existingGatewayOrder = await withTimeout(razorpayClient.orders.fetch(order.paymentInfo.paymentId), GATEWAY_TIMEOUT_MS, 'Razorpay order fetch');
        if (reusableGatewayOrder(existingGatewayOrder, order, order.paymentInfo.paymentId)) {
          return res.status(200).json({
            success: true,
            data: {
              orderId: order._id,
              razorpayOrderId: existingGatewayOrder.id,
              amount: existingGatewayOrder.amount,
              currency: existingGatewayOrder.currency,
              keyId: process.env.RAZORPAY_KEY_ID
            }
          });
        }
      } catch (fetchError) {
        console.error('Existing Razorpay order lookup failed:', fetchError?.error?.description || fetchError.message);
        return res.status(502).json({ success: false, message: 'Existing payment order could not be verified. Please retry shortly.' });
      }
      return res.status(409).json({ success: false, message: 'A Razorpay payment attempt is already associated with this order' });
    }

    // Razorpay documents deterministic receipt as its order-create
    // idempotency key. Receipt lookup is still needed because the create error
    // does not include the existing order id; it is read-only and therefore
    // safe to bound/retry. If a prior create timed out after reaching the
    // gateway, this recovers the same gateway order instead of failing the
    // checkout or relying on the duplicate rejection alone.
    gatewayOrder = await findGatewayOrderByReceipt(order);

    if (!gatewayOrder) {
      const createPayload = {
        amount: toSubUnit(order.total),
        currency: PAYMENT_CURRENCY,
        receipt: razorpayReceiptForOrder(order),
        notes: {
          orderId: order._id.toString()
        }
      };
      try {
        gatewayOrder = await withTimeout(razorpayClient.orders.create(createPayload), GATEWAY_TIMEOUT_MS, 'Razorpay order create');
      } catch (createError) {
        const ambiguousOutcome = isGatewayTimeout(createError) || !Number.isInteger(createError?.statusCode);
        const duplicateReceiptOutcome = isDuplicateOrderReceiptError(createError);
        if (ambiguousOutcome || duplicateReceiptOutcome) {
          try {
            gatewayOrder = await findGatewayOrderByReceipt(order);
          } catch (recoveryError) {
            console.error('Razorpay create recovery lookup failed:', recoveryError.message);
          }
        }
        if (!gatewayOrder) {
          if (ambiguousOutcome || duplicateReceiptOutcome) {
            preserveOrderLockOnAmbiguousOutcome = true;
            throw controlledGatewayError('Payment gateway order outcome could not be verified. Wait a few minutes before retrying; the existing receipt will be reused if it was created.', 502);
          }
          throw createError;
        }
      }
    }

    if (!reusableGatewayOrder(gatewayOrder, order)) {
      return res.status(409).json({ success: false, message: 'A Razorpay payment attempt is already associated with this order' });
    }

    const paymentInitiatedAt = new Date();
    order.paymentInfo = {
      paymentId: gatewayOrder.id,
      method: 'razorpay',
      status: 'initiated',
      amount: order.total,
      initiatedAt: paymentInitiatedAt
    };
    if (order.inventoryReserved) {
      // Starting a real gateway checkout is proof the reservation is actively
      // being paid for; do not let the stale-reservation sweeper cancel it
      // midway through the customer's payment attempt.
      order.inventoryReservedAt = paymentInitiatedAt;
    }
    await order.save();

    return res.status(200).json({
      success: true,
      data: {
        orderId: order._id,
        razorpayOrderId: gatewayOrder.id,
        amount: gatewayOrder.amount,
        currency: gatewayOrder.currency,
        keyId: process.env.RAZORPAY_KEY_ID
      }
    });
  } catch (error) {
    const rzpDescription = error?.error?.description || error?.message;
    console.error('Create Razorpay order error:', rzpDescription || error);
    const message = error.message === 'Razorpay keys are missing. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
      ? 'Payment gateway is not configured'
      : error.exposeMessage
        ? error.message
        : rzpDescription || 'Failed to create Razorpay order';
    return res.status(error.exposeMessage ? error.statusCode || 500 : 500).json({ success: false, message });
  } finally {
    if (orderLockHeld && lockedOrderId && !preserveOrderLockOnAmbiguousOutcome) {
      await Order.updateOne({ _id: lockedOrderId }, { $unset: { razorpayOrderLockUntil: 1 } }).catch(() => {});
    }
  }
};

const createRazorpayOrder = async (req, res) => {
  const requestedOrderId = req.body?.orderId;
  if (!isObjectIdString(requestedOrderId)) {
    return createRazorpayOrderForRequest(req, res);
  }
  return withRazorpayOrderCreationLock(requestedOrderId, () => createRazorpayOrderForRequest(req, res));
};

const fetchCapturedRazorpayPayment = async (razorpayPaymentId, razorpayOrderId, order) => {
  let payment = await withTimeout(razorpayClient.payments.fetch(razorpayPaymentId), GATEWAY_TIMEOUT_MS, 'Razorpay payment fetch');
  const expectedAmount = toSubUnit(order.total);
  const bindingMatches = payment &&
    payment.order_id === razorpayOrderId &&
    Number(payment.amount) === expectedAmount &&
    payment.currency === PAYMENT_CURRENCY;

  if (!bindingMatches) {
    return { payment, bindingMatches: false, captured: false };
  }

  // An authorized payment is only a hold, not money received. Capture the exact
  // order amount server-side before marking the order paid; if another worker
  // captured it concurrently, refetch and continue from the captured state.
  if (payment.status === 'authorized') {
    try {
      await withTimeout(razorpayClient.payments.capture(razorpayPaymentId, expectedAmount, PAYMENT_CURRENCY), GATEWAY_TIMEOUT_MS, 'Razorpay payment capture');
    } catch (captureError) {
      console.error('Razorpay capture attempt error:', captureError?.error?.description || captureError.message);
    }
    payment = await withTimeout(razorpayClient.payments.fetch(razorpayPaymentId), GATEWAY_TIMEOUT_MS, 'Razorpay payment refetch');
  }

  return {
    payment,
    bindingMatches: true,
    captured: payment?.status === 'captured' &&
      payment.order_id === razorpayOrderId &&
      Number(payment.amount) === expectedAmount &&
      payment.currency === PAYMENT_CURRENCY
  };
};

// @desc    Verify Razorpay payment signature and mark order paid
// @route   POST /api/payments/razorpay/verify
// @access  Private
const verifyRazorpayPayment = async (req, res) => {
  try {
    ensureRazorpayConfigured();
    const { orderId, razorpayPaymentId, razorpayOrderId, razorpaySignature, guestEmail = '', guestAccessToken = '' } = req.body;

    if (!isObjectIdString(orderId) || !isNonEmptyString(razorpayPaymentId, 200) || !isNonEmptyString(razorpayOrderId, 200) || !isNonEmptyString(razorpaySignature, 500) ||
        (guestEmail !== '' && !isNonEmptyString(guestEmail, 254)) ||
        (guestAccessToken !== '' && !isNonEmptyString(guestAccessToken, 500))) {
      return res.status(400).json({
        success: false,
        message: 'Valid order and Razorpay payment values are required'
      });
    }

    const order = await Order.findOne({ _id: orderId }).select('+guestAccessTokenHash').populate('user', 'name email');
    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    if (!requireOrderAccess(req, res, order, guestEmail, guestAccessToken)) return;
    if (!order.paymentInfo || order.paymentInfo.paymentId !== razorpayOrderId) {
      return res.status(400).json({ success: false, message: 'Razorpay order does not match this order' });
    }

    // Validate signature without leaking timing information.
    const body = `${razorpayOrderId}|${razorpayPaymentId}`;
    const expectedSignature = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(body)
      .digest('hex');

    if (!secureHexEqual(expectedSignature, razorpaySignature)) {
      order.paymentInfo = {
        ...(order.paymentInfo || {}),
        paymentId: razorpayOrderId,
        method: 'razorpay',
        status: 'failed',
        failedAt: new Date(),
        failureReason: 'Signature mismatch'
      };
      await order.save();
      return res.status(400).json({ success: false, message: 'Payment verification failed' });
    }

    // A valid signature alone is not enough: prove Razorpay recorded the
    // payment for this exact gateway order/amount/currency, capture authorized
    // funds server-side when needed, and mark paid only after capture.
    const paymentState = await fetchCapturedRazorpayPayment(razorpayPaymentId, razorpayOrderId, order);
    if (!paymentState.bindingMatches) {
      return res.status(400).json({ success: false, message: 'Payment amount or status does not match this order' });
    }
    if (!paymentState.captured) {
      return res.status(409).json({ success: false, message: 'Payment is authorized but not captured yet. Please wait for capture confirmation.' });
    }

    const completion = await completeRazorpayPayment(order, razorpayPaymentId, razorpayOrderId);
    if (completion.conflictingPayment) {
      return res.status(409).json({ success: false, message: 'Order is already associated with a different payment' });
    }
    if (completion.cancelledConflict) {
      return res.status(409).json({ success: false, message: 'Payment was captured after cancellation and recorded for refund review' });
    }
    if (completion.inventoryConflict) {
      return res.status(409).json({
        success: false,
        message: 'Payment was accepted but inventory became insufficient. The order has been recorded for refund or manual fulfilment reconciliation.'
      });
    }

    return res.status(200).json({
      success: true,
      message: 'Payment verified successfully',
      data: {
        paymentId: razorpayPaymentId,
        transactionId: razorpayOrderId,
        status: 'completed',
        amount: order.total,
        paidAt: order.paymentInfo.paidAt,
        order: {
          _id: order._id,
          status: order.status,
          paymentStatus: order.paymentStatus
        }
      }
    });
  } catch (error) {
    const rzpDescription = error?.error?.description || error?.message;
    console.error('Verify Razorpay payment error:', rzpDescription || error);
    const message = error.message === 'Razorpay keys are missing. Set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET.'
      ? 'Payment gateway is not configured'
      : rzpDescription || 'Failed to verify payment';
    return res.status(500).json({ success: false, message });
  }
};

// @desc    Razorpay webhook receiver for payments captured after client checkout interruptions
// @route   POST /api/payments/razorpay/webhook
// @access  Public, authenticated by Razorpay webhook signature
const handleRazorpayWebhook = async (req, res) => {
  try {
    const webhookSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
    if (!webhookSecret) {
      return res.status(503).json({ success: false, message: 'Razorpay webhook secret is not configured' });
    }

    const signature = req.headers['x-razorpay-signature'];
    if (!isNonEmptyString(signature, 500) || !Buffer.isBuffer(req.body)) {
      return res.status(400).json({ success: false, message: 'Invalid webhook request' });
    }

    const expectedSignature = crypto
      .createHmac('sha256', webhookSecret)
      .update(req.body)
      .digest('hex');

    if (!secureHexEqual(expectedSignature, signature)) {
      return res.status(400).json({ success: false, message: 'Invalid webhook signature' });
    }

    let event;
    try {
      event = JSON.parse(req.body.toString('utf8'));
    } catch {
      return res.status(400).json({ success: false, message: 'Invalid webhook payload' });
    }

    if (event?.event !== 'payment.captured') {
      return res.status(200).json({ success: true, ignored: true });
    }

    const payment = event?.payload?.payment?.entity;
    const razorpayPaymentId = payment?.id;
    const razorpayOrderId = payment?.order_id;
    const orderId = payment?.notes?.orderId;
    if (!isObjectIdString(orderId) || !isNonEmptyString(razorpayPaymentId, 200) || !isNonEmptyString(razorpayOrderId, 200)) {
      return res.status(200).json({ success: true, ignored: true });
    }

    const order = await Order.findOne({ _id: orderId }).populate('user', 'name email');
    if (!order || !order.paymentInfo || order.paymentInfo.paymentId !== razorpayOrderId) {
      return res.status(200).json({ success: true, ignored: true });
    }

    if (
      payment.status !== 'captured' ||
      Number(payment.amount) !== toSubUnit(order.total) ||
      payment.currency !== PAYMENT_CURRENCY
    ) {
      return res.status(400).json({ success: false, message: 'Webhook payment does not match this order' });
    }

    const completion = await completeRazorpayPayment(order, razorpayPaymentId, razorpayOrderId);
    if (completion.conflictingPayment) {
      return res.status(409).json({ success: false, message: 'Order is already associated with a different payment' });
    }

    return res.status(200).json({
      success: true,
      processed: Boolean(completion.completed || completion.alreadyCompleted || completion.inventoryConflict || completion.cancelledConflict)
    });
  } catch (error) {
    console.error('Razorpay webhook error:', error);
    return res.status(500).json({ success: false, message: 'Webhook processing failed' });
  }
};

// @desc    Get available payment methods
// @route   GET /api/payments/methods
// @access  Public
const getPaymentMethods = async (req, res) => {
  try {
    // Razorpay powers the card/upi/netbanking/wallet rails. Advertising them as
    // enabled when keys are missing sends customers into a checkout that can
    // only fail at payment-initiation time — reflect configuration honestly.
    const razorpayAvailable = Boolean(process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET);
    const methods = [
      {
        id: 'razorpay',
        name: 'Razorpay',
        icon: 'bolt',
        description: 'Cards, UPI, NetBanking, Wallets',
        enabled: razorpayAvailable
      },
      {
        id: 'card',
        name: 'Credit/Debit Card',
        icon: 'credit-card',
        description: 'Visa, Mastercard, American Express',
        enabled: razorpayAvailable
      },
      {
        id: 'upi',
        name: 'UPI',
        icon: 'smartphone',
        description: 'Google Pay, PhonePe, Paytm',
        enabled: razorpayAvailable
      },
      {
        id: 'net_banking',
        name: 'Net Banking',
        icon: 'building',
        description: 'All major banks supported',
        enabled: razorpayAvailable
      },
      {
        id: 'wallet',
        name: 'Wallet',
        icon: 'wallet',
        description: 'Paytm, Amazon Pay, Mobikwik',
        enabled: razorpayAvailable
      },
      {
        id: 'cod',
        name: 'Cash on Delivery',
        icon: 'banknotes',
        description: 'Pay when you receive',
        enabled: true
      }
    ];

    res.status(200).json({
      success: true,
      data: methods
    });
  } catch (error) {
    console.error('Get payment methods error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

module.exports = {
  initiatePayment,
  processPayment,
  getPaymentStatus,
  processCOD,
  getPaymentMethods,
  createRazorpayOrder,
  verifyRazorpayPayment,
  handleRazorpayWebhook
};
