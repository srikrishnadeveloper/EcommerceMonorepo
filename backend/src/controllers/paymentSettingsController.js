const PaymentSettings = require('../models/PaymentSettings');
const Order = require('../models/Order');
const { escapeHtml } = require('../utils/htmlEscape');
const { ensureProcessingReservation } = require('../utils/orderInventory');
const { guestAccessTokenMatches } = require('../utils/guestAccess');
const { isNonEmptyString, isObjectIdString } = require('../utils/inputValidation');
const { sendEmail } = require('../utils/email');

// @desc    Get payment settings (public - for frontend to know which mode)
// @route   GET /api/payment-settings/mode
// @access  Public
const getPaymentMode = async (req, res) => {
  try {
    const settings = await PaymentSettings.getSettings();
    
    res.status(200).json({
      success: true,
      data: {
        paymentMode: settings.paymentMode,
        // The UPI payment page displays the payment deadline to shoppers —
        // serving the configured value keeps that copy honest if the owner
        // retunes the reservation window, instead of drifting stale.
        inventoryReservationMinutes: parseInt(process.env.ORDER_INVENTORY_RESERVATION_MINUTES || '120', 10),
        upiSettings: settings.paymentMode === 'manual_upi' ? {
          qrCodeImage: settings.upiSettings.qrCodeImage,
          upiId: settings.upiSettings.upiId,
          merchantName: settings.upiSettings.merchantName,
          instructions: settings.upiSettings.instructions
        } : null
      }
    });
  } catch (error) {
    console.error('Get payment mode error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Get full payment settings (admin only)
// @route   GET /api/payment-settings
// @access  Private/Admin
const getPaymentSettings = async (req, res) => {
  try {
    const settings = await PaymentSettings.getSettings();
    
    res.status(200).json({
      success: true,
      data: settings
    });
  } catch (error) {
    console.error('Get payment settings error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// QR images are served to every customer reaching the payment page — validate
// shape and size centrally so neither write path can persist junk.
const QR_IMAGE_MAX_LENGTH = 2 * 1024 * 1024;
const isValidQrImageValue = (value) => {
  if (typeof value !== 'string' || value.length === 0) return true; // empty means "not configured"
  if (value.length > QR_IMAGE_MAX_LENGTH) return false;
  return /^data:image\/(png|jpe?g|webp|gif|svg\+xml);base64,[a-zA-Z0-9+/=\s]+$/.test(value)
    || /^https?:\/\/.{1,2000}$/.test(value)
    || /^\/[a-zA-Z0-9._\/-]{1,500}$/.test(value);
};

// @desc    Update payment settings
// @route   PUT /api/payment-settings
// @access  Private/Admin
const updatePaymentSettings = async (req, res) => {
  try {
    const { paymentMode, upiSettings } = req.body;
    
    let settings = await PaymentSettings.getSettings();
    
    if (paymentMode) {
      settings.paymentMode = paymentMode;
    }
    
    if (upiSettings) {
      // Validate the UPI ID format when one is being set — this is the
      // money-in path: a typo'd ID means customer payments go nowhere (or
      // worse, to a wrong account) with no visible error until reconciliation.
      // UPI VPAs are handle@bankshape: alphanumeric plus .-_ before the @.
      if (typeof upiSettings.upiId === 'string' && upiSettings.upiId.trim() !== '') {
        const upiId = upiSettings.upiId.trim();
        if (!/^[a-zA-Z0-9._-]{2,256}@[a-zA-Z][a-zA-Z0-9]{1,64}$/.test(upiId) || upiId.length > 320) {
          return res.status(400).json({
            success: false,
            message: 'Invalid UPI ID format — expected shape is username@bankhandle (e.g. shop@okhdfcbank). Customer payments depend on this being exactly right.'
          });
        }
        upiSettings.upiId = upiId;
      }
      // Only known keys may merge — spreading the raw body would let typos in
      // key names silently persist junk into the money configuration.
      // Blank-UPI guard (2026-12-23): the format check above only fires on
      // truthy values, so an empty string used to save silently — the single
      // most dangerous manual-UPI config, stranding every customer at payment
      // with an empty pa= link. In manual_upi mode a blank UPI ID is never a
      // valid state; refuse it honestly. (Verified live: saved with 200.)
      const effectiveMode = paymentMode || settings.paymentMode;
      const resultingUpiId = upiSettings.upiId !== undefined ? String(upiSettings.upiId).trim() : String(settings.upiSettings?.upiId || '').trim();
      if (effectiveMode === 'manual_upi' && resultingUpiId === '') {
        return res.status(400).json({
          success: false,
          message: 'UPI ID cannot be blank in manual UPI mode — customers would have nowhere to pay. Enter your UPI ID or switch payment mode first.'
        });
      }
      if (upiSettings.qrCodeImage !== undefined && !isValidQrImageValue(upiSettings.qrCodeImage)) {
        return res.status(400).json({
          success: false,
          message: 'QR code must be a data:image URI, an http(s) URL, or a server path, under 2MB'
        });
      }
      const allowedUpiKeys = ['qrCodeImage', 'upiId', 'merchantName', 'instructions'];
      const cleanUpiSettings = {};
      for (const key of allowedUpiKeys) {
        if (upiSettings[key] !== undefined) cleanUpiSettings[key] = upiSettings[key];
      }
      settings.upiSettings = {
        ...settings.upiSettings,
        ...cleanUpiSettings
      };
    }
    
    // Use req.admin (from protectAdmin middleware) instead of req.user
    settings.updatedBy = req.admin?._id || req.admin?.id || null;
    await settings.save();
    
    res.status(200).json({
      success: true,
      message: 'Payment settings updated successfully',
      data: settings
    });
  } catch (error) {
    console.error('Update payment settings error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Upload QR code image
// @route   POST /api/payment-settings/upload-qr
// @access  Private/Admin
const uploadQRCode = async (req, res) => {
  try {
    const { qrCodeImage } = req.body; // Base64 or URL
    
    if (!qrCodeImage || typeof qrCodeImage !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'QR code image is required'
      });
    }

    if (!isValidQrImageValue(qrCodeImage)) {
      return res.status(400).json({
        success: false,
        message: 'QR code must be a data:image URI, an http(s) URL, or a server path, under 2MB'
      });
    }

    let settings = await PaymentSettings.getSettings();
    settings.upiSettings.qrCodeImage = qrCodeImage;
    // Use req.admin (from protectAdmin middleware) instead of req.user
    settings.updatedBy = req.admin?._id || req.admin?.id || null;
    await settings.save();
    
    res.status(200).json({
      success: true,
      message: 'QR code uploaded successfully',
      data: {
        qrCodeImage: settings.upiSettings.qrCodeImage
      }
    });
  } catch (error) {
    console.error('Upload QR code error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};


const orderCustomerContact = (order) => ({
  email: order?.user?.email || order?.guestEmail || '',
  name: order?.user?.name || order?.guestName || 'Customer',
});

// @desc    Submit UPI transaction ID (user submits after payment)
// @route   POST /api/payment-settings/submit-upi
// @access  Private
const submitUPITransaction = async (req, res) => {
  try {
    const { orderId, upiTransactionId, guestEmail = '', guestAccessToken = '' } = req.body;

    if (!isObjectIdString(orderId) || typeof upiTransactionId !== 'string' ||
        (guestEmail !== '' && !isNonEmptyString(guestEmail, 254)) ||
        (guestAccessToken !== '' && !isNonEmptyString(guestAccessToken, 500))) {
      return res.status(400).json({
        success: false,
        message: 'Valid order ID and UPI Transaction ID are required'
      });
    }

    const cleanTransactionId = String(upiTransactionId).trim().toUpperCase();
    if (!/^[A-Za-z0-9]{10,35}$/.test(cleanTransactionId)) {
      return res.status(400).json({
        success: false,
        message: 'UPI Transaction ID must be 10-35 alphanumeric characters'
      });
    }

    // Signed-in customers are constrained to their own orders. Guests prove
    // possession of the high-entropy access token returned at order creation;
    // guest email remains only as a legacy fallback for pre-token orders.
    const query = req.user?.id ? { _id: orderId, user: req.user.id } : { _id: orderId };
    const order = await Order.findOne(query).select('+guestAccessTokenHash');

    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }

    if (!req.user?.id) {
      const legacyEmailMatches = order.guestEmail &&
        String(order.guestEmail).trim().toLowerCase() === String(guestEmail).trim().toLowerCase();
      if (!guestAccessTokenMatches(order, guestAccessToken) && !legacyEmailMatches) {
        return res.status(404).json({
          success: false,
          message: 'Order not found'
        });
      }
    }

    if (order.status === 'cancelled') {
      return res.status(409).json({
        success: false,
        message: 'Cancelled orders cannot submit payment proofs'
      });
    }

    if (order.paymentStatus === 'paid') {
      return res.status(400).json({
        success: false,
        message: 'Order is already paid'
      });
    }

    const duplicateTransaction = await Order.findOne({
      _id: { $ne: order._id },
      'paymentInfo.method': 'manual_upi',
      'paymentInfo.upiTransactionId': cleanTransactionId
    }).select('_id');
    if (duplicateTransaction) {
      return res.status(409).json({
        success: false,
        message: 'This UPI transaction ID has already been submitted for another order'
      });
    }

    // Update order with UPI transaction details
    order.paymentInfo = {
      ...order.paymentInfo,
      method: 'manual_upi',
      status: 'pending_verification',
      upiTransactionId: cleanTransactionId,
      upiSubmittedAt: new Date(),
      amount: order.total
    };

    // Add to timeline
    order.timeline.push({
      action: 'UPI Payment Submitted',
      details: `Transaction ID: ${cleanTransactionId}`,
      performedAt: new Date(),
      performedBy: 'Customer'
    });

    await order.save();

    // Notify the owner immediately — a submitted UPI reference starts the
    // verification race against the inventory-reservation expiry, and
    // discovering it by polling the admin panel means orders die unverified.
    try {
      const { notifyOwner } = require('../utils/ownerNotify');
      const { escapeHtml } = require('../utils/htmlEscape');
      const orderNumber = order._id.toString().slice(-8).toUpperCase();
      const customerLabel = order.user?.name || order.guestName || order.guestEmail || 'Customer';
      notifyOwner({
        subject: `Payment to verify — order #${orderNumber} (₹${order.total.toFixed(2)})`,
        html: `
          <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
            <h2 style="color: #333;">UPI payment awaiting verification</h2>
            <p style="color: #666; font-size: 14px;">${escapeHtml(String(customerLabel))} submitted a transaction reference for order <strong>#${orderNumber}</strong>.</p>
            <div style="background: #f8f8f8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 14px;">
              <p style="margin: 4px 0;"><strong>Amount:</strong> ₹${order.total.toFixed(2)}</p>
              <p style="margin: 4px 0;"><strong>Transaction ID:</strong> <code style="background: #eee; padding: 2px 6px; border-radius: 4px;">${escapeHtml(cleanTransactionId)}</code></p>
            </div>
            <p style="color: #888; font-size: 13px;">Verify it in your UPI app, then confirm in the admin panel — the inventory reservation expires if the order stays unverified.</p>
          </div>
        `,
        message: `UPI payment submitted for verification — order #${orderNumber}`
      });
    } catch (_) {}

    res.status(200).json({
      success: true,
      message: 'UPI transaction ID submitted successfully. Your payment is pending verification.',
      data: {
        orderId: order._id,
        upiTransactionId: cleanTransactionId,
        status: 'pending_verification'
      }
    });
  } catch (error) {
    if (error?.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'This UPI transaction ID has already been submitted for another order'
      });
    }
    console.error('Submit UPI transaction error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Get orders pending UPI verification (admin)
// @route   GET /api/payment-settings/pending-verifications
// @access  Private/Admin
const getPendingVerifications = async (req, res) => {
  try {
    // Cancelled orders with unverified payments are excluded from the actionable
    // queue: they can never be verified (verification refuses them), so listing
    // them as "pending" makes operators click through dead rows. They are counted
    // and disclosed so nothing is silently hidden — the full record stays in
    // Order Management either way.
    const baseQuery = {
      'paymentInfo.method': 'manual_upi',
      'paymentInfo.status': 'pending_verification'
    };
    const [orders, cancelledCount] = await Promise.all([
      Order.find({ ...baseQuery, status: { $ne: 'cancelled' } })
        .populate('user', 'name email')
        .sort({ 'paymentInfo.upiSubmittedAt': -1 }),
      Order.countDocuments({ ...baseQuery, status: 'cancelled' })
    ]);

    res.status(200).json({
      success: true,
      count: orders.length,
      cancelledCount,
      data: orders
    });
  } catch (error) {
    console.error('Get pending verifications error:', error);
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

// @desc    Verify UPI payment (admin action)
// @route   POST /api/payment-settings/verify-payment
// @access  Private/Admin
const verifyUPIPayment = async (req, res) => {
  let claimOwned = false;
  try {
    const { orderId, verified, notes } = req.body;

    if (!isObjectIdString(orderId)) {
      return res.status(400).json({
        success: false,
        message: 'A valid order ID is required'
      });
    }

    // verified must be an explicit boolean. Before this guard, a malformed or
    // typo'd request ({approved: true}, or a missing key) fell through to the
    // REJECTION branch and permanently consumed the order's pending_verification
    // state — verified live 2026-12-19: one wrong-key call rejected a real
    // payment, and every subsequent legitimate verify bounced off 'not pending
    // verification'. A typo must never move real money.
    if (typeof verified !== 'boolean') {
      return res.status(400).json({
        success: false,
        message: 'The verified flag is required and must be a boolean (true to approve, false to reject)'
      });
    }
    
    const order = await Order.findById(orderId).populate('user', 'name email');
    
    if (!order) {
      return res.status(404).json({
        success: false,
        message: 'Order not found'
      });
    }
    
    if (order.status === 'cancelled') {
      return res.status(409).json({
        success: false,
        message: 'Cancelled orders cannot be reactivated through payment verification'
      });
    }

    if (order.paymentInfo.status !== 'pending_verification') {
      return res.status(400).json({
        success: false,
        message: 'This order is not pending verification'
      });
    }

    // Atomically claim the verification. Without this, two concurrent
    // verifies (double-click, two admins) both pass the status check before
    // either saves, and inventory gets reserved TWICE for the same order.
    // The claim lives in a dedicated field rather than paymentInfo.status:
    // 'verifying' is not in the schema enum, so a crash mid-claim would leave
    // the document impossible to save through validation ever again. Claims
    // older than 5 minutes are stealable — a crashed verification must not
    // lock the order forever.
    const claimed = await Order.findOneAndUpdate(
      {
        _id: orderId,
        status: { $ne: 'cancelled' },
        'paymentInfo.status': 'pending_verification',
        $or: [
          { paymentVerificationClaim: { $exists: false } },
          { paymentVerificationClaim: null },
          { paymentVerificationClaim: { $lt: new Date(Date.now() - 5 * 60 * 1000) } },
        ],
      },
      { $set: { paymentVerificationClaim: new Date() } },
      { new: true }
    ).populate('user', 'name email');
    if (!claimed) {
      return res.status(409).json({
        success: false,
        message: 'This order was just verified or rejected by another request — refresh to see the current state'
      });
    }
    claimOwned = true;
    
    if (verified) {
      try {
        await ensureProcessingReservation(order);
      } catch (inventoryError) {
        // Release the claim — the admin must be able to retry after restocking.
        await Order.updateOne(
          { _id: orderId },
          { $unset: { paymentVerificationClaim: 1 } }
        ).catch(() => {});
        claimOwned = false;
        return res.status(409).json({
          success: false,
          message: `Payment cannot be verified because inventory is insufficient: ${inventoryError.message}`
        });
      }

      // Mark payment as completed
      order.paymentStatus = 'paid';
      order.status = 'processing';
      order.paymentInfo.status = 'completed';
      order.paymentInfo.verifiedAt = new Date();
      order.paymentInfo.verifiedBy = req.admin?._id || req.admin?.id || null;
      order.paymentInfo.verificationNotes = notes || 'Payment verified';
      order.paymentInfo.paidAt = new Date();
      
      await order.save();
      // Release the atomic verification claim — assigning undefined on the
      // loaded doc does not unset it in mongoose, so do it explicitly.
      Order.updateOne({ _id: orderId }, { $unset: { paymentVerificationClaim: 1 } }).catch(() => {});
      
      // Send confirmation email to customer
      let emailResult = null;
      try {
        const orderItems = order.items.map(item => 
          `<tr>
            <td style="padding: 12px; border-bottom: 1px solid #e5e7eb;">${escapeHtml(item.name)}</td>
            <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; text-align: center;">${item.quantity}</td>
            <td style="padding: 12px; border-bottom: 1px solid #e5e7eb; text-align: right;">₹${(item.itemTotal ?? (item.price || 0) * (item.quantity || 1)).toFixed(2)}</td>
          </tr>`
        ).join('');

        const customer = orderCustomerContact(order);
        if (customer.email) emailResult = await sendEmail({
          email: customer.email,
          subject: `Order Confirmed - #${order._id.toString().slice(-8).toUpperCase()}`,
          html: `
            <div style="font-family: 'Arial', sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
              <div style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 40px 20px; text-align: center;">
                <h1 style="color: white; margin: 0; font-size: 28px;">✓ Payment Verified!</h1>
                <p style="color: rgba(255,255,255,0.9); margin-top: 10px;">Your order has been confirmed</p>
              </div>
              
              <div style="padding: 30px;">
                <p style="font-size: 16px; color: #374151;">Hi ${escapeHtml(customer.name)},</p>
                <p style="font-size: 16px; color: #374151;">Great news! Your UPI payment has been verified and your order is now being processed.</p>
                
                <div style="background: #f9fafb; border-radius: 12px; padding: 20px; margin: 20px 0;">
                  <h3 style="margin: 0 0 15px 0; color: #111827;">Order Details</h3>
                  <p style="margin: 5px 0; color: #6b7280;"><strong>Order ID:</strong> #${order._id.toString().slice(-8).toUpperCase()}</p>
                  <p style="margin: 5px 0; color: #6b7280;"><strong>Transaction ID:</strong> ${escapeHtml(order.paymentInfo.upiTransactionId)}</p>
                  <p style="margin: 5px 0; color: #6b7280;"><strong>Payment Method:</strong> UPI</p>
                  <p style="margin: 5px 0; color: #6b7280;"><strong>Amount Paid:</strong> ₹${order.total.toFixed(2)}</p>
                </div>
                
                <table style="width: 100%; border-collapse: collapse; margin: 20px 0;">
                  <thead>
                    <tr style="background: #f3f4f6;">
                      <th style="padding: 12px; text-align: left;">Item</th>
                      <th style="padding: 12px; text-align: center;">Qty</th>
                      <th style="padding: 12px; text-align: right;">Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${orderItems}
                  </tbody>
                  <tfoot>
                    <tr style="background: #111827; color: white;">
                      <td colspan="2" style="padding: 12px; font-weight: bold;">Grand Total</td>
                      <td style="padding: 12px; text-align: right; font-weight: bold;">₹${order.total.toFixed(2)}</td>
                    </tr>
                  </tfoot>
                </table>
                
                <p style="font-size: 14px; color: #6b7280;">We'll send you another email when your order ships.</p>
              </div>
              
              <div style="background: #f9fafb; padding: 20px; text-align: center; border-top: 1px solid #e5e7eb;">
                <p style="margin: 0; color: #6b7280; font-size: 14px;">Thank you for shopping with us!</p>
              </div>
            </div>
          `
        });
      } catch (emailError) {
        console.error('Failed to send confirmation email:', emailError);
      }

      // Honest notification accounting: the email layer no-ops (successfully,
      // without error) when SendGrid is unconfigured, so "notified" must derive
      // from the send result — never from the attempt. The timeline entry is
      // written only now that the outcome is known.
      const emailSent = !!(emailResult && emailResult.success !== false);
      order.timeline.push({
        action: 'Payment Verified',
        details: `UPI payment verified. Transaction ID: ${escapeHtml(order.paymentInfo.upiTransactionId)}`,
        performedAt: new Date(),
        performedBy: req.admin?.username || req.admin?.name || 'Admin',
        notificationSent: emailSent
      });
      await order.save();

      res.status(200).json({
        success: true,
        message: emailSent
          ? 'Payment verified successfully. Order confirmed and customer notified.'
          : 'Payment verified successfully. Order confirmed — notification email not sent (check email configuration).',
        data: order,
        emailSent
      });
    } else {
      // Mark payment as failed. The reservation placed at checkout must be
      // released: the customer is told to reorder, so this order is dead
      // weight — before this fix every rejected payment leaked its inventory
      // reservation forever, shrinking sellable stock exactly like the
      // return-restock bug class.
      // Claim-first release, same as cancellation: releasing before clearing
      // the flag means a process death in between leaves the units released
      // while the order still claims a reservation — and rejected orders are
      // exactly what the stale-reservation sweeper picks up, so the sweep
      // would release the SAME units a second time and inflate sellable stock.
      const hadReservation = !!order.inventoryReserved;
      const { releaseReservationForCancelledOrder } = require('../utils/orderInventory');
      const released = await releaseReservationForCancelledOrder(order);
      order.inventoryReserved = false;
      order.inventoryReservedAt = undefined;
      if (hadReservation && !released) {
        // A release failure must not block the rejection itself — the order
        // timeline records it for manual cleanup.
        order.timeline.push({
          action: 'Inventory Release Failed',
          details: 'Automatic reservation release after payment rejection did not complete — manual stock reconciliation required.',
          performedAt: new Date(),
          performedBy: 'system',
          notificationSent: false
        });
      }

      order.paymentInfo.status = 'failed';
      order.paymentInfo.failedAt = new Date();
      order.paymentInfo.failureReason = notes || 'Payment verification failed';
      order.paymentInfo.verifiedBy = req.admin?._id || req.admin?.id || null;
      
      await order.save();
      Order.updateOne({ _id: orderId }, { $unset: { paymentVerificationClaim: 1 } }).catch(() => {});
      
      // Send rejection email to customer
      let rejectionEmailResult = null;
      try {
        const customer = orderCustomerContact(order);
        if (customer.email) rejectionEmailResult = await sendEmail({
          email: customer.email,
          subject: `Payment Verification Failed - Order #${order._id.toString().slice(-8).toUpperCase()}`,
          html: `
            <div style="font-family: 'Arial', sans-serif; max-width: 600px; margin: 0 auto; background: #ffffff;">
              <div style="background: linear-gradient(135deg, #ef4444 0%, #dc2626 100%); padding: 40px 20px; text-align: center;">
                <h1 style="color: white; margin: 0; font-size: 28px;">Payment Verification Failed</h1>
              </div>
              
              <div style="padding: 30px;">
                <p style="font-size: 16px; color: #374151;">Hi ${escapeHtml(customer.name)},</p>
                <p style="font-size: 16px; color: #374151;">Unfortunately, we couldn't verify your UPI payment for order #${order._id.toString().slice(-8).toUpperCase()}.</p>
                
                <div style="background: #fef2f2; border-radius: 12px; padding: 20px; margin: 20px 0; border-left: 4px solid #ef4444;">
                  <p style="margin: 0; color: #991b1b;"><strong>Reason:</strong> ${escapeHtml(notes || 'Transaction ID could not be verified')}</p>
                </div>
                
                <p style="font-size: 16px; color: #374151;">Please try placing your order again with the correct transaction details, or contact our support team for assistance.</p>
              </div>
              
              <div style="background: #f9fafb; padding: 20px; text-align: center; border-top: 1px solid #e5e7eb;">
                <p style="margin: 0; color: #6b7280; font-size: 14px;">Need help? Contact us at support@techcart.com</p>
              </div>
            </div>
          `
        });
      } catch (emailError) {
        console.error('Failed to send rejection email:', emailError);
      }

      // Same honest accounting as the verification path above.
      const rejectionEmailSent = !!(rejectionEmailResult && rejectionEmailResult.success !== false);
      order.timeline.push({
        action: 'Payment Rejected',
        details: notes || 'Payment could not be verified',
        performedAt: new Date(),
        performedBy: req.admin?.username || req.admin?.name || 'Admin',
        notificationSent: rejectionEmailSent
      });
      await order.save();

      res.status(200).json({
        success: true,
        message: rejectionEmailSent
          ? 'Payment rejected. Customer has been notified.'
          : 'Payment rejected — notification email not sent (check email configuration).',
        data: order,
        emailSent: rejectionEmailSent
      });
    }
  } catch (error) {
    console.error('Verify UPI payment error:', error);
    if (claimOwned) {
      // Something failed after the atomic claim but before the final save —
      // never leave the order stranded in the transient 'verifying' state.
      try {
        const { orderId } = req.body || {};
        if (orderId) await Order.updateOne(
          { _id: orderId },
          { $unset: { paymentVerificationClaim: 1 } }
        );
      } catch (releaseError) {
        console.error('Failed to release verification claim:', releaseError.message);
      }
    }
    res.status(500).json({
      success: false,
      message: 'Server Error'
    });
  }
};

module.exports = {
  orderCustomerContact,
  getPaymentMode,
  getPaymentSettings,
  updatePaymentSettings,
  uploadQRCode,
  submitUPITransaction,
  getPendingVerifications,
  verifyUPIPayment
};
