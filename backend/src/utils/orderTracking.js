function buildOrderTrackingPayload(order) {
  const trackingTimeline = [];

  trackingTimeline.push({
    status: 'pending',
    title: 'Order Placed',
    description: 'Your order has been received and is being processed',
    date: order.createdAt,
    completed: true
  });

  const processingEntry = order.timeline?.find(entry => entry.newValue === 'processing');
  trackingTimeline.push({
    status: 'processing',
    title: 'Processing',
    description: 'Your order is being prepared for shipment',
    date: processingEntry?.performedAt,
    completed: ['processing', 'shipped', 'delivered'].includes(order.status)
  });

  const shippedEntry = order.timeline?.find(entry => entry.newValue === 'shipped');
  trackingTimeline.push({
    status: 'shipped',
    title: 'Shipped',
    description: order.shippingInfo?.trackingNumber
      ? `Shipped via ${order.shippingInfo.carrier || 'carrier'} - Tracking: ${order.shippingInfo.trackingNumber}`
      : 'Your order has been shipped',
    date: shippedEntry?.performedAt || order.shippingInfo?.shippedAt,
    completed: ['shipped', 'delivered'].includes(order.status),
    trackingNumber: order.shippingInfo?.trackingNumber,
    trackingUrl: order.shippingInfo?.trackingUrl,
    estimatedDelivery: order.shippingInfo?.estimatedDelivery
  });

  const deliveredEntry = order.timeline?.find(entry => entry.newValue === 'delivered');
  trackingTimeline.push({
    status: 'delivered',
    title: 'Delivered',
    description: 'Your order has been delivered',
    date: deliveredEntry?.performedAt || order.shippingInfo?.actualDelivery,
    completed: order.status === 'delivered'
  });

  return {
    order: {
      _id: order._id,
      status: order.status,
      total: order.total,
      createdAt: order.createdAt,
      items: order.items,
      shippingAddress: order.shippingAddress,
      returnRequest: order.returnRequest,
      // Payment state is the customer's own data and the single biggest source
      // of tracking-page confusion: a UPI payer whose transfer is awaiting
      // admin verification would otherwise just read "unpaid" and assume the
      // payment failed. Only non-sensitive fields — never transaction ids.
      paymentStatus: order.paymentStatus,
      paymentMethod: order.paymentInfo?.method || null,
      paymentSubmitted: Boolean(order.paymentInfo?.upiTransactionId),
      // Verification outcome — without it a rejected payment renders as
      // "verification in progress" forever (paymentSubmitted keys off UTR
      // presence, which rejection does not clear). The admin console tells
      // the operator "the customer sees this reason" and the rejection email
      // already discloses it, so exposing it here is consistent, not a leak.
      paymentVerificationStatus: order.paymentInfo?.status || null,
      paymentFailureReason: order.paymentInfo?.status === 'failed'
        ? (order.paymentInfo?.failureReason || 'Payment verification failed')
        : null,
      // Invoice fields — the customer's own order data, needed for the
      // printable invoice on the tracking page.
      subtotal: order.subtotal,
      shipping: order.shipping,
      discount: order.discount,
      couponCode: order.couponCode,
    },
    tracking: trackingTimeline,
    shippingInfo: order.shippingInfo
  };
}

module.exports = { buildOrderTrackingPayload };
