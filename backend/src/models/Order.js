const mongoose = require('mongoose');

const orderItemSchema = new mongoose.Schema({
  product: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Product',
    required: true,
  },
  name: {
    type: String,
    required: true,
  },
  price: {
    type: Number,
    required: true,
    min: 0,
  },
  image: {
    type: String,
  },
  quantity: {
    type: Number,
    required: true,
    min: 1,
  },
  itemTotal: {
    type: Number,
    required: true,
    min: 0,
  },
  selectedColor: {
    type: String,
    default: '',
  },
  selectedSize: {
    type: String,
    default: '',
  },
});

const orderSchema = new mongoose.Schema(
  {
    user: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: false,
    },
    guestEmail: {
      type: String,
    },
    guestName: {
      type: String,
    },
    guestPhone: {
      type: String,
    },
    // SHA-256 hash of a one-time access token returned only at guest order
    // creation. The plaintext token is never stored, so database reads do not
    // disclose reusable guest-order lookup credentials.
    guestAccessTokenHash: {
      type: String,
      select: false,
      index: true,
    },
    customerNotes: {
      type: String,
      default: '',
      maxlength: 500,
    },
    items: [orderItemSchema],
    subtotal: {
      type: Number,
      required: true,
      min: 0,
    },
    discount: {
      type: Number,
      default: 0,
      min: 0,
    },
    couponCode: {
      type: String,
      default: '',
      maxlength: 40,
    },
    couponReleased: { type: Boolean, default: false },
    shipping: {
      type: Number,
      required: true,
      min: 0,
      default: 0,
    },
    total: {
      type: Number,
      required: true,
      min: 0,
    },
    status: {
      type: String,
      enum: ['pending', 'processing', 'shipped', 'delivered', 'cancelled'],
      default: 'pending',
    },
    paymentStatus: {
      type: String,
      enum: ['unpaid', 'paid', 'refunded'],
      default: 'unpaid',
    },
    paymentInfo: {
      paymentId: String,
      transactionId: String,
      method: {
        type: String,
        enum: ['card', 'upi', 'net_banking', 'wallet', 'cod', 'razorpay', 'manual_upi']
        // No default: this exact default ('card') already caused a production
        // bug — orders paid by UPI/COD rendered as card payments in admin
        // views and emails until the write path was fixed to set the method
        // explicitly. Keeping the default re-arms the trap for any future
        // writer that sets a partial paymentInfo.
      },
      status: {
        type: String,
        enum: ['initiated', 'authorized', 'pending_cod', 'pending_verification', 'paid_inventory_review', 'paid_cancelled_review', 'completed', 'failed']
        // No default — same materialization-noise class. The write path sets
        // 'initiated' explicitly, and cancel-flow consumers already tolerate
        // absence via $exists:false guards.
      },
      amount: Number,
      initiatedAt: Date,
      paidAt: Date,
      failedAt: Date,
      failureReason: String,
      // Manual UPI payment fields
      upiTransactionId: String,
      upiSubmittedAt: Date,
      verifiedAt: Date,
      verifiedBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
      },
      verificationNotes: String
    },
    shippingAddress: {
      fullName: String,
      addressLine1: String,
      addressLine2: String,
      city: String,
      state: String,
      postalCode: String,
      country: String,
      phone: String,
    },
    // Admin management fields
    orderNotes: [{
      note: {
        type: String,
        required: true
      },
      addedAt: {
        type: Date,
        default: Date.now
      },
      addedBy: {
        type: String,
        required: true
      },
      type: {
        type: String,
        enum: ['internal', 'customer', 'system'],
        default: 'internal'
      },
      isVisible: {
        type: Boolean,
        default: false // Only visible to customer if true
      }
    }],
  reviewRequestSentAt: {
    type: Date,
    default: undefined
  },
  timeline: [{
      action: {
        type: String,
        required: true
      },
      details: String,
      performedAt: {
        type: Date,
        default: Date.now
      },
      performedBy: {
        type: String,
        required: true,
        // Legacy-tolerant default: any order written outside the validated
        // paths (data migrations, manual edits) may carry timeline entries
        // with no actor. Without this default the entry makes EVERY future
        // save of the order fail validation — customer returns, admin status
        // updates, payment verification all 500 on exactly those orders.
        // Hydration fills the gap, so the first touch self-heals the data;
        // 'system' is the truthful attribution for an unrecorded actor.
        default: 'system'
      },
      oldValue: String,
      newValue: String,
      notificationSent: {
        type: Boolean,
        default: false
      }
    }],
    shippingInfo: {
      carrier: String,
      trackingNumber: String,
      trackingUrl: String,
      shippedAt: Date,
      estimatedDelivery: Date,
      actualDelivery: Date,
      shippingMethod: {
        type: String,
        enum: ['standard', 'express', 'overnight', 'international'],
        default: 'standard'
      },
      shippingCost: {
        type: Number,
        default: 0
      }
    },
    // Lease for serializing refund processing per order — concurrent refunds
    // otherwise both pass validation on stale copies and double-fire real money
    // before either ledger write lands (race class closed 2026-12-19).
    refundLockUntil: Date,
    // Lease for serializing gateway-order creation per customer order.
    // Razorpay receipt uniqueness rejects duplicate creates, but the rejection
    // does not include the existing order id; this atomic lease avoids
    // cross-process duplicate-write recovery races while the id is looked up.
    razorpayOrderLockUntil: Date,
    refundInfo: {
      amount: Number,
      reason: String,
      processedAt: Date,
      refundMethod: String,
      refundReference: String,
      // Cumulative across ALL refunds for this order — partial refunds leave
      // the order paid, so without this a second partial refund has nothing
      // to validate against and the total refunded can silently exceed the
      // order total while each individual refund overwrites the last one's
      // record.
      totalRefundedAmount: {
        type: Number,
        default: 0,
        min: 0
      },
      gatewayRefundId: String,
      partial: Boolean
    },
    // Set when money was accepted by the payment gateway but inventory could
    // not be reserved. This keeps operations from losing rare payment/inventory
    // race cases in an apparently unpaid order.
    paymentReconciliation: {
      required: {
        type: Boolean,
        default: false
      },
      reason: String,
      paymentId: String,
      detectedAt: Date,
      resolvedAt: Date,
      resolution: {
        type: String,
        enum: ['pending_refund_or_manual_fulfillment', 'refunded', 'manually_fulfilled']
        // No default — same materialization trap as cancellation.refundStatus:
        // the default wrote 'pending refund or manual fulfillment' onto orders
        // with required:false that need no reconciliation at all (104 of 115
        // orders in real data). The reconciliation write paths set the value
        // explicitly when a real race is detected.
      }
    },
    // Convenience fields for quick refund queries
    refundedAt: Date,
    refundReason: String,
    refundAmount: Number,
    // Inventory tracking
    inventoryReserved: {
      type: Boolean,
      default: false
    },
    inventoryReservedAt: Date,
    inventoryUpdated: {
      type: Boolean,
      default: false
    },
    // Customer communication preferences
    notifications: {
      email: {
        type: Boolean,
        default: true
      },
      sms: {
        type: Boolean,
        default: false
      },
      orderConfirmation: {
        type: Boolean,
        default: true
      },
      statusUpdates: {
        type: Boolean,
        default: true
      },
      shippingUpdates: {
        type: Boolean,
        default: true
      },
      deliveryConfirmation: {
        type: Boolean,
        default: true
      }
    },
    // Order modification tracking
    modifications: [{
      type: {
        type: String,
        enum: ['item_added', 'item_removed', 'quantity_changed', 'address_updated', 'shipping_changed'],
        required: true
      },
      description: String,
      performedAt: {
        type: Date,
        default: Date.now
      },
      performedBy: String,
      oldValue: mongoose.Schema.Types.Mixed,
      newValue: mongoose.Schema.Types.Mixed
    }],
    // Cancellation details
    paymentVerificationClaim: {
      type: Date,
      required: false,
    },
    cancellation: {
      reason: String,
      cancelledAt: Date,
      cancelledBy: String,
      refundStatus: {
        type: String,
        enum: ['pending', 'processed', 'failed', 'not_applicable'],
        // 'not_applicable', not 'pending': mongoose materializes subdocument
        // defaults on every new order, so a 'pending' default silently wrote
        // a refund liability onto never-cancelled unpaid orders — every noise
        // row in any surface that trusts the flag (33 of 46 'pending' rows in
        // real data were exactly this artifact). The cancellation write paths
        // set 'pending' explicitly when a paid order is cancelled, which is
        // the only time a refund obligation exists.
        default: 'not_applicable'
      },
      canCancel: {
        type: Boolean,
        default: true
      }
    },
    // Reorder functionality
    isReorder: {
      type: Boolean,
      default: false
    },
    originalOrderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Order'
    },
    // Simple Return Request
    returnRequest: {
      requested: {
        type: Boolean,
        default: false
      },
      message: String,
      requestedAt: Date,
      status: {
        type: String,
        enum: ['pending', 'approved', 'rejected', 'completed']
        // No default: mongoose materializes subdocument defaults onto every
        // new order, so a 'pending' default wrote a fake awaiting-decision
        // return onto orders that never requested one (110 of 115 orders in
        // real data). The request write path sets 'pending' explicitly, which
        // is the only time a return decision exists.
      },
      adminResponse: String,
      respondedAt: Date,
      // Set once the approved return's units have been put back into sellable
      // stock — guards against double-restocking if the status is flipped.
      restocked: {
        type: Boolean,
        default: false
      }
    },
  },
  { timestamps: true }
);

orderSchema.index({ 'paymentInfo.upiTransactionId': 1 }, { unique: true, sparse: true });

// Customer order history lookups — Order.find({ user }) sorted by recency.
orderSchema.index({ user: 1, createdAt: -1 });
// Guest order lookups by email.
orderSchema.index({ guestEmail: 1 });
// Admin order lists default-sort by creation time.
orderSchema.index({ createdAt: -1 });
// Admin filtering by fulfillment/payment state.
orderSchema.index({ status: 1, createdAt: -1 });
// The review-request sweeper scans delivered orders by delivery date hourly.
orderSchema.index({ status: 1, 'shippingInfo.actualDelivery': 1 });
// Money-honesty aggregations (revenue, segments, top-sellers, exports) all match
// on paymentStatus 'paid' alongside status; without this compound index every
// analytics query collection-scans as order volume grows.
orderSchema.index({ paymentStatus: 1, status: 1, createdAt: -1 });

const Order = mongoose.model('Order', orderSchema);

module.exports = Order;






