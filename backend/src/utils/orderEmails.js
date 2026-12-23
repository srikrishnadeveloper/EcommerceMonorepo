const { sendEmail } = require('./email');
const SiteConfig = require('../models/SiteConfig');
const { escapeHtml, safeHttpUrl } = require('./htmlEscape');

// Helper function to get site branding config with fallback
const getSiteBranding = async () => {
  try {
    const siteConfig = await SiteConfig.findOne({ key: 'all' }).lean();
    if (siteConfig?.config) {
      // Extract company name from various possible sources
      let companyName = 'NutriNuts';
      
      // Try to get from branding.name or branding.siteName first
      if (siteConfig.config.branding?.name || siteConfig.config.branding?.siteName) {
        companyName = siteConfig.config.branding.name || siteConfig.config.branding.siteName;
      } 
      // Try to extract from logo alt text
      else if (siteConfig.config.branding?.logo?.alt) {
        // Extract "NutriNuts" from "NutriNuts Logo"
        companyName = siteConfig.config.branding.logo.alt.replace(/\s+Logo$/i, '').trim();
      }
      // Try to extract from footer copyright
      else if (siteConfig.config.footer?.copyright) {
        // Extract company name from copyright string like "© 2024 NutriNuts. All Rights Reserved."
        const match = siteConfig.config.footer.copyright.match(/©\s*\d{4}\s+([^.]+)\./);
        if (match && match[1]) {
          companyName = match[1].replace(/All Rights Reserved$/i, '').trim();
        }
      }
      
      return {
        companyName,
        logo: siteConfig.config.branding?.logo?.light || '',
        primaryColor: siteConfig.config.branding?.colors?.primary || '#3b82f6',
        supportEmail: siteConfig.config.company?.contact?.email || siteConfig.config.contact?.email || 'support@store.com'
      };
    }
  } catch (error) {
    // Fallback to defaults if config fetch fails
  }
  
  return {
    companyName: 'NutriNuts',
    logo: '',
    primaryColor: '#3b82f6',
    supportEmail: 'support@store.com'
  };
};

// Storefront link resolution. Buttons in customer emails must never be dead
// href="#" placeholders: a customer who clicks and lands nowhere trusts the
// store less than one who never saw the button, so every CTA either carries a
// real URL or is omitted entirely.
const storefrontBaseUrl = () => (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');

const storefrontTrackingUrl = (order) => {
  const base = storefrontBaseUrl();
  return base ? `${base}/order-tracking/${order._id}` : '';
};

const storefrontProductUrl = (productRef) => {
  const base = storefrontBaseUrl();
  const id = String(productRef?._id || productRef || '');
  return base && id ? `${base}/product/${id}` : '';
};

// Order confirmation email
const sendOrderConfirmationEmail = async (user, order, options = {}) => {
  const branding = await getSiteBranding();
  const subject = `Order Confirmation - Order #${order._id.toString().slice(-8).toUpperCase()}`;

  // Delivery expectations mirror the checkout promise exactly: dispatch within
  // 5-7 business days. The previous version showed a single date 7 CALENDAR
  // days out labelled "estimated delivery" — both mathematically wrong
  // (business days skip weekends) and inconsistent with the store's own
  // dispatch-vs-delivery commitment.
  const isUnpaidManualUpi =
    order.paymentStatus !== 'paid' &&
    (order.paymentInfo?.method === 'manual_upi' || order.paymentInfo?.method === 'upi');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Order Confirmation</title>
    </head>
    <body style="margin: 0; padding: 0; background-color: #f4f4f4; font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;">
      <div style="max-width: 600px; margin: 0 auto; background-color: #ffffff; box-shadow: 0 4px 6px rgba(0, 0, 0, 0.1);">

        <!-- Header -->
        <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
          <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
          <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Order Confirmation</p>
        </div>

        <!-- Main Content -->
        <div style="padding: 30px 20px;">
          <h2 style="color: #333; margin: 0 0 20px 0; font-size: 24px; font-weight: 400;">Thank you for your order!</h2>
          <p style="color: #666; font-size: 16px; line-height: 1.6; margin: 0 0 25px 0;">
            Hi ${escapeHtml(user.name)},<br>
            ${isUnpaidManualUpi
              ? `We've received your order. <strong>It is not yet paid</strong> — complete the UPI payment of <strong>₹${order.total.toFixed(2)}</strong> and submit your transaction reference on the tracking page (link below). Orders are verified and processed only after payment; unpaid orders are automatically cancelled.`
              : `We've received your order and are processing it now. You'll receive a shipping confirmation email with tracking information once your order is on its way.`}
          </p>

          <!-- Order Summary Box -->
          <div style="background: #f8f9fa; border: 1px solid #e9ecef; border-radius: 8px; padding: 25px; margin: 25px 0;">
            <h3 style="color: #333; margin: 0 0 15px 0; font-size: 18px; font-weight: 500;">Order Summary</h3>
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Order Number:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 500; text-align: right;">#${order._id.toString().slice(-8).toUpperCase()}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Order Date:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 500; text-align: right;">${new Date(order.createdAt).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Order Total:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 600; font-size: 16px; text-align: right;">₹${order.total.toFixed(2)}</td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Status:</td>
                <td style="padding: 8px 0; text-align: right;">
                  <span style="background: #28a745; color: white; padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 500; text-transform: uppercase;">
                    ${order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                  </span>
                </td>
              </tr>
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Dispatch Estimate:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 500; text-align: right;">Within 5–7 business days${isUnpaidManualUpi ? ' of payment verification' : ''}</td>
              </tr>
            </table>
          </div>

          ${options.trackingUrl ? `
          <!-- Tracking Link -->
          <div style="text-align: center; margin: 25px 0;">
            <a href="${escapeHtml(options.trackingUrl)}" style="display: inline-block; background: ${branding.primaryColor}; color: white; padding: 12px 30px; border-radius: 6px; text-decoration: none; font-size: 15px; font-weight: 500;">Track Your Order</a>
            <p style="color: #999; font-size: 12px; margin: 10px 0 0 0;">Bookmark this link — it's your secure access to order updates.</p>
          </div>` : ''}

          <!-- Items Ordered -->
          <h3 style="color: #333; margin: 30px 0 20px 0; font-size: 18px; font-weight: 500;">Items Ordered</h3>
          <div style="border: 1px solid #e9ecef; border-radius: 8px; overflow: hidden;">
            ${order.items.map((item, index) => `
              <div style="padding: 20px; ${index < order.items.length - 1 ? 'border-bottom: 1px solid #e9ecef;' : ''} background: ${index % 2 === 0 ? '#ffffff' : '#f8f9fa'};">
                <div style="display: flex; align-items: center;">
                  <div style="flex: 1;">
                    <h4 style="margin: 0 0 8px 0; color: #333; font-size: 16px; font-weight: 500;">${escapeHtml(item.name)}</h4>
                    <p style="margin: 0; color: #666; font-size: 14px;">
                      Quantity: ${item.quantity} × ₹${item.price.toFixed(2)}
                    </p>
                  </div>
                  <div style="text-align: right;">
                    <p style="margin: 0; color: #333; font-weight: 600; font-size: 16px;">₹${item.itemTotal.toFixed(2)}</p>
                  </div>
                </div>
              </div>
            `).join('')}
          </div>

          <!-- Order Total Breakdown -->
          <div style="background: #f8f9fa; border: 1px solid #e9ecef; border-radius: 8px; padding: 20px; margin: 25px 0;">
            <table style="width: 100%; border-collapse: collapse;">
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Subtotal:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 500; text-align: right;">₹${order.subtotal.toFixed(2)}</td>
              </tr>
              ${order.discount > 0 ? `
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Discount${order.couponCode ? ` (${escapeHtml(order.couponCode)})` : ''}:</td>
                <td style="padding: 8px 0; color: #28a745; font-weight: 500; text-align: right;">−₹${order.discount.toFixed(2)}</td>
              </tr>` : ''}
              <tr>
                <td style="padding: 8px 0; color: #666; font-size: 14px;">Shipping:</td>
                <td style="padding: 8px 0; color: #333; font-weight: 500; text-align: right;">
                  ${order.shipping === 0 ? '<span style="color: #28a745;">FREE</span>' : '₹' + order.shipping.toFixed(2)}
                </td>
              </tr>
              <tr style="border-top: 2px solid #333;">
                <td style="padding: 15px 0 8px 0; color: #333; font-size: 16px; font-weight: 600;">Total:</td>
                <td style="padding: 15px 0 8px 0; color: #333; font-weight: 700; font-size: 18px; text-align: right;">₹${order.total.toFixed(2)}</td>
              </tr>
            </table>
          </div>

          ${order.shippingAddress ? `
          <!-- Shipping Address -->
          <div style="margin: 30px 0;">
            <h3 style="color: #333; margin: 0 0 15px 0; font-size: 18px; font-weight: 500;">Shipping Address</h3>
            <div style="background: #f8f9fa; border: 1px solid #e9ecef; border-radius: 8px; padding: 20px;">
              <p style="margin: 0; color: #333; font-size: 14px; line-height: 1.6;">
                <strong>${escapeHtml(order.shippingAddress.fullName)}</strong><br>
                ${escapeHtml(order.shippingAddress.addressLine1)}<br>
                ${order.shippingAddress.addressLine2 ? escapeHtml(order.shippingAddress.addressLine2) + '<br>' : ''}
                ${escapeHtml(order.shippingAddress.city)}, ${escapeHtml(order.shippingAddress.state)} ${escapeHtml(order.shippingAddress.postalCode)}<br>
                ${escapeHtml(order.shippingAddress.country)}<br>
                <strong>Phone:</strong> ${escapeHtml(order.shippingAddress.phone)}
              </p>
            </div>
          </div>
          ` : ''}

          <!-- Next Steps -->
          <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; border-radius: 8px; padding: 25px; margin: 30px 0; text-align: center;">
            <h3 style="margin: 0 0 15px 0; font-size: 18px; font-weight: 500;">What's Next?</h3>
            <p style="margin: 0 0 20px 0; font-size: 14px; line-height: 1.6; opacity: 0.9;">
              We're preparing your order for shipment. You'll receive an email with tracking information once your order is on its way.
            </p>
            <div style="margin: 20px 0;">
              ${(options.trackingUrl || storefrontTrackingUrl(order)) ? `<a href="${escapeHtml(options.trackingUrl || storefrontTrackingUrl(order))}" style="background: rgba(255,255,255,0.2); color: white; padding: 12px 25px; text-decoration: none; border-radius: 25px; font-weight: 500; display: inline-block; margin: 0 10px;">
                Track Your Order
              </a>` : ''}
              ${storefrontBaseUrl() ? `<a href="${escapeHtml(storefrontBaseUrl() + '/contact')}" style="background: rgba(255,255,255,0.2); color: white; padding: 12px 25px; text-decoration: none; border-radius: 25px; font-weight: 500; display: inline-block; margin: 0 10px;">
                Contact Support
              </a>` : `<a href="mailto:${escapeHtml(branding.supportEmail)}" style="background: rgba(255,255,255,0.2); color: white; padding: 12px 25px; text-decoration: none; border-radius: 25px; font-weight: 500; display: inline-block; margin: 0 10px;">
                Contact Support
              </a>`}
            </div>
          </div>

          <p style="color: #666; font-size: 14px; line-height: 1.6; margin: 30px 0 0 0; text-align: center;">
            Thank you for choosing ${branding.companyName}! If you have any questions about your order, please don't hesitate to contact our customer support team.
          </p>
        </div>

        <!-- Footer -->
        <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e9ecef;">
          <p style="margin: 0; color: #666; font-size: 12px;">
            © ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.<br>
            This email was sent to ${escapeHtml(user.email)}
          </p>
        </div>
      </div>
    </body>
    </html>
  `;
  
  const result = await sendEmail({
    email: user.email,
    subject,
    html,
    message: `Thank you for your order! Order #${order._id.toString().slice(-8).toUpperCase()} has been confirmed.`
  });

  // Customer confirmation succeeded — alert the owner. Embedded here rather
  // than at the three creation call sites so future order paths can never
  // forget it; self-isolating so an admin-copy failure can't affect the
  // customer outcome.
  await sendAdminNewOrderNotification(order);
  return result;
};

// Order status update email
const sendOrderStatusUpdateEmail = async (user, order, oldStatus, newStatus) => {
  const branding = await getSiteBranding();
  const subject = `Order Update - Order #${order._id.toString().slice(-8).toUpperCase()}`;
  
  let statusMessage = '';
  let nextSteps = '';
  
  switch (newStatus) {
    case 'processing':
      statusMessage = 'Your order is now being processed and prepared for shipment.';
      nextSteps = 'We\'ll notify you when your order ships.';
      break;
    case 'shipped':
      statusMessage = 'Great news! Your order has been shipped.';
      nextSteps = order.shippingInfo?.trackingNumber 
        ? `Track your package: ${escapeHtml(order.shippingInfo.trackingNumber)}`
        : 'You\'ll receive tracking information soon.';
      break;
    case 'delivered':
      statusMessage = 'Your order has been delivered!';
      nextSteps = 'We hope you love your purchase. Please consider leaving a review.';
      break;
    case 'cancelled':
      statusMessage = 'Your order has been cancelled.';
      nextSteps = 'If you have any questions, please contact our support team.';
      break;
    default:
      statusMessage = `Your order status has been updated to ${newStatus}.`;
  }
  
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
        <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Order Status Update</p>
      </div>
      
      <div style="padding: 30px 20px;">
        <h2 style="color: #333;">Order Status Update</h2>
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>${statusMessage}</p>
        
        <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <h3>Order #${order._id.toString().slice(-8).toUpperCase()}</h3>
          <p><strong>Status:</strong> ${newStatus.charAt(0).toUpperCase() + newStatus.slice(1)}</p>
          <p><strong>Total:</strong> ₹${order.total.toFixed(2)}</p>
          ${order.shippingInfo?.trackingNumber ? `<p><strong>Tracking Number:</strong> ${escapeHtml(order.shippingInfo.trackingNumber)}</p>` : ''}
        </div>
        
        <p>${nextSteps}</p>
        <p>Thank you for shopping with ${branding.companyName}!</p>
      </div>
      
      <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e9ecef;">
        <p style="margin: 0; color: #666; font-size: 12px;">
          © ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.<br>
          This email was sent to ${escapeHtml(user.email)}
        </p>
      </div>
    </div>
  `;
  
  return await sendEmail({
    email: user.email,
    subject,
    html,
    message: `Order #${order._id.toString().slice(-8).toUpperCase()} status updated to ${newStatus}.`
  });
};

// Shipping notification email
const sendShippingNotificationEmail = async (user, order) => {
  const branding = await getSiteBranding();
  const subject = `Your Order Has Shipped - Order #${order._id.toString().slice(-8).toUpperCase()}`;
  
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
        <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Your Order Has Shipped!</p>
      </div>
      
      <div style="padding: 30px 20px;">
        <h2 style="color: #333;">Your Order Has Shipped!</h2>
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>Great news! Your order is on its way to you.</p>
        
        <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <h3>Order #${order._id.toString().slice(-8).toUpperCase()}</h3>
          <p><strong>Shipped Date:</strong> ${new Date(order.shippingInfo.shippedAt).toLocaleDateString()}</p>
          ${order.shippingInfo.carrier ? `<p><strong>Carrier:</strong> ${escapeHtml(order.shippingInfo.carrier)}</p>` : ''}
          ${order.shippingInfo.trackingNumber ? `<p><strong>Tracking Number:</strong> ${escapeHtml(order.shippingInfo.trackingNumber)}</p>` : ''}
          ${order.shippingInfo.estimatedDelivery ? `<p><strong>Estimated Delivery:</strong> ${new Date(order.shippingInfo.estimatedDelivery).toLocaleDateString()}</p>` : ''}
        </div>
        
        ${order.shippingInfo.trackingUrl && safeHttpUrl(order.shippingInfo.trackingUrl) ? `<p><a href="${escapeHtml(safeHttpUrl(order.shippingInfo.trackingUrl))}" style="background: ${branding.primaryColor}; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px;">Track Your Package</a></p>` : ''}
        
        <p>Your package will be delivered to:</p>
        <div style="background: #f0f0f0; padding: 15px; border-radius: 5px;">
          <p>${escapeHtml(order.shippingAddress.fullName)}<br>
          ${escapeHtml(order.shippingAddress.addressLine1)}<br>
          ${order.shippingAddress.addressLine2 ? escapeHtml(order.shippingAddress.addressLine2) + '<br>' : ''}
          ${escapeHtml(order.shippingAddress.city)}, ${escapeHtml(order.shippingAddress.state)} ${escapeHtml(order.shippingAddress.postalCode)}</p>
        </div>
        
        <p>Thank you for choosing ${branding.companyName}!</p>
      </div>
      
      <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e9ecef;">
        <p style="margin: 0; color: #666; font-size: 12px;">
          © ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.<br>
          This email was sent to ${escapeHtml(user.email)}
        </p>
      </div>
    </div>
  `;
  
  return await sendEmail({
    email: user.email,
    subject,
    html,
    message: `Your order #${order._id.toString().slice(-8).toUpperCase()} has shipped!`
  });
};

// Order cancellation email
const sendOrderCancellationEmail = async (user, order, reason) => {
  const branding = await getSiteBranding();
  const subject = `Order Cancelled - Order #${order._id.toString().slice(-8).toUpperCase()}`;
  
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
        <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Order Cancellation</p>
      </div>
      
      <div style="padding: 30px 20px;">
        <h2 style="color: #333;">Order Cancellation</h2>
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>Your order has been cancelled.</p>
        
        <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <h3>Order #${order._id.toString().slice(-8).toUpperCase()}</h3>
          <p><strong>Cancelled Date:</strong> ${new Date().toLocaleDateString()}</p>
          <p><strong>Total:</strong> ₹${order.total.toFixed(2)}</p>
          ${reason ? `<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>` : ''}
        </div>
        
        <p>If you paid for this order, the refund will be processed within 7 to 14 business days, per our refund policy.</p>
        <p>If you have any questions, please contact our support team.</p>
        <p>Thank you for your understanding.</p>
      </div>
      
      <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e9ecef;">
        <p style="margin: 0; color: #666; font-size: 12px;">
          © ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.<br>
          This email was sent to ${escapeHtml(user.email)}
        </p>
      </div>
    </div>
  `;
  
  return await sendEmail({
    email: user.email,
    subject,
    html,
    message: `Order #${order._id.toString().slice(-8).toUpperCase()} has been cancelled.`
  });
};

// Delivery confirmation email
const sendDeliveryConfirmationEmail = async (user, order) => {
  const branding = await getSiteBranding();
  const subject = `Order Delivered - Order #${order._id.toString().slice(-8).toUpperCase()}`;
  
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
        <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Order Delivered!</p>
      </div>
      
      <div style="padding: 30px 20px;">
        <h2 style="color: #333;">Order Delivered!</h2>
        <p>Hi ${escapeHtml(user.name)},</p>
        <p>Great news! Your order has been successfully delivered.</p>
        
        <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <h3>Order #${order._id.toString().slice(-8).toUpperCase()}</h3>
          <p><strong>Delivered Date:</strong> ${new Date(order.shippingInfo.actualDelivery || new Date()).toLocaleDateString()}</p>
          <p><strong>Total:</strong> ₹${order.total.toFixed(2)}</p>
        </div>
        
        <p>We hope you love your purchase! Please consider leaving a review to help other customers.</p>
        ${(() => {
          const reviewLinks = (order.items || [])
            .map((item) => ({ name: item.name || 'your purchase', url: storefrontProductUrl(item.product) }))
            .filter((entry) => entry.url)
            .slice(0, 3);
          if (!reviewLinks.length) return '';
          return reviewLinks.map((entry) => `<p><a href="${escapeHtml(entry.url)}" style="background: ${branding.primaryColor}; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; display: inline-block;">Review ${escapeHtml(String(entry.name).slice(0, 40))}</a></p>`).join('');
        })()}
        
        <p>Thank you for choosing ${branding.companyName}!</p>
      </div>
      
      <div style="background: #f8f9fa; padding: 20px; text-align: center; border-top: 1px solid #e9ecef;">
        <p style="margin: 0; color: #666; font-size: 12px;">
          © ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.<br>
          This email was sent to ${escapeHtml(user.email)}
        </p>
      </div>
    </div>
  `;
  
  return await sendEmail({
    email: user.email,
    subject,
    html,
    message: `Your order #${order._id.toString().slice(-8).toUpperCase()} has been delivered!`
  });
};

// Customer-facing return decision notice. Without it the only way a customer
// learned their return was approved or rejected was re-checking the tracking
// page — a customer waiting on money is exactly the one who must not be left
// guessing. Failures are swallowed by callers (email errors must never fail
// the admin's decision), matching every other notification path.
const sendReturnDecisionEmail = async (user, order, status, adminResponse) => {
  const branding = await getSiteBranding();
  const orderNumber = order._id.toString().slice(-8).toUpperCase();
  const approved = status === 'approved';
  const itemList = (order.items || []).map((item) => `${escapeHtml(item.name)} × ${item.quantity}`).join(', ');
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, ${branding.primaryColor} 0%, #764ba2 100%); color: white; padding: 30px 20px; text-align: center;">
        <h1 style="margin: 0; font-size: 28px; font-weight: 300;">${branding.companyName}</h1>
        <p style="margin: 10px 0 0 0; font-size: 16px; opacity: 0.9;">Return ${approved ? 'Approved' : 'Update'}</p>
      </div>
      <div style="padding: 30px 20px;">
        <h2 style="color: #333;">Your return request has been ${approved ? 'approved' : 'reviewed'}</h2>
        <p>Hi ${escapeHtml(user.name || 'there')},</p>
        ${approved
          ? '<p>Good news — your return request has been <strong>approved</strong>. Your items have been logged back and any applicable refund will follow your original payment method.</p>'
          : '<p>Your return request has been reviewed and unfortunately could not be approved. If you believe this is a mistake, just reply to this email or reach us through the contact page.</p>'}
        <div style="background: #f9f9f9; padding: 20px; border-radius: 8px; margin: 20px 0;">
          <h3 style="margin-top: 0;">Order #${orderNumber}</h3>
          <p style="margin: 6px 0;"><strong>Items:</strong> ${itemList || 'your items'}</p>
          <p style="margin: 6px 0;"><strong>Decision:</strong> ${approved ? 'Approved' : 'Not approved'}</p>
          ${adminResponse ? `<p style="margin: 6px 0;"><strong>Note from our team:</strong> ${escapeHtml(String(adminResponse).slice(0, 500))}</p>` : ''}
        </div>
        <p style="color: #666; font-size: 14px;">Thank you for shopping with ${branding.companyName}.</p>
      </div>
    </div>
  `;
  return await sendEmail({
    email: user.email,
    subject: `Return ${approved ? 'approved' : 'update'} — order #${orderNumber}`,
    html,
    message: `Your return request for order #${orderNumber} has been ${status}`
  });
};

// Operational alert for the owner. Without this the only way to discover a
// new order was polling the admin panel — fulfillment latency depended on how
// often someone happened to look. Recipient is ADMIN_NOTIFICATION_EMAIL, or
// the sender mailbox itself as a sensible single-owner fallback. Failures are
// logged and swallowed: a customer must never lose their confirmation because
// the admin copy broke.
const sendAdminNewOrderNotification = async (order) => {
  // Falls back to the same default sender mailbox email.js uses, so the
  // notification can't silently never send on an unconfigured deployment.
  const recipient = process.env.ADMIN_NOTIFICATION_EMAIL || process.env.EMAIL_FROM || 'srikrishnawebdeveloper@gmail.com';
  if (!recipient) return;
  const orderNumber = order._id.toString().slice(-8).toUpperCase();
  const itemRows = (order.items || []).map((item) =>
    `<tr>
      <td style="padding: 6px 8px; border-bottom: 1px solid #eee; font-size: 14px;">${escapeHtml(item.name)}</td>
      <td style="padding: 6px 8px; border-bottom: 1px solid #eee; font-size: 14px; text-align: center;">${item.quantity}</td>
      <td style="padding: 6px 8px; border-bottom: 1px solid #eee; font-size: 14px; text-align: right;">\u20B9${(item.itemTotal || item.price * item.quantity).toFixed(2)}</td>
    </tr>`
  ).join('');
  const customerName = order.user?.name || order.guestName || order.guestInfo?.name || 'Guest';
  const customerEmail = order.user?.email || order.guestEmail || order.guestInfo?.email || '';
  try {
    // Everything inside the try, template construction included: a malformed
    // order shape must degrade to a log line, never break the caller.
    await sendEmail({
      email: recipient,
      subject: `New order #${orderNumber} — \u20B9${order.total.toFixed(2)} (${(order.items || []).length} item${(order.items || []).length === 1 ? '' : 's'})`,
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h2 style="color: #333;">New order received</h2>
          <p style="color: #666; font-size: 14px;">
            <strong>#${orderNumber}</strong> &middot; ${escapeHtml(customerName)}${customerEmail ? ` &middot; ${escapeHtml(customerEmail)}` : ''}
            &middot; ${new Date(order.createdAt || Date.now()).toLocaleString('en-IN')}
          </p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0;">
            ${itemRows}
            <tr>
              <td colspan="2" style="padding: 10px 8px; font-weight: 600; font-size: 15px;">Total</td>
              <td style="padding: 10px 8px; font-weight: 600; font-size: 15px; text-align: right;">\u20B9${order.total.toFixed(2)}</td>
            </tr>
          </table>
          <p style="color: #666; font-size: 14px;">Payment: ${escapeHtml(order.paymentInfo?.method || 'pending')} &middot; Status: ${escapeHtml(order.status || 'pending')}</p>
        </div>
      `,
      message: `New order #${orderNumber}`
    });
  } catch (error) {
    console.error(`Admin order notification failed for #${orderNumber}:`, error.message);
  }
};


// Payment confirmation email — used when payment is marked received outside
// the standard verification flow (e.g. admin confirms a phone-verified UPI
// payment). Keeps the customer informed even when the quick path is used.
const sendPaymentReceivedEmail = async (user, order) => {
  const branding = await getSiteBranding();
  const orderNumber = order._id.toString().slice(-8).toUpperCase();
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
      <div style="background: linear-gradient(135deg, #10b981 0%, #059669 100%); padding: 30px 20px; text-align: center;">
        <h1 style="color: white; margin: 0; font-size: 24px;">Payment Received</h1>
      </div>
      <div style="padding: 24px;">
        <p style="color: #374151;">Hi ${escapeHtml(user.name || 'there')},</p>
        <p style="color: #374151;">We've received the payment for your order <strong>#${orderNumber}</strong> (₹${(order.total || 0).toFixed(2)}) and it is now being processed.</p>
        <p style="color: #374151;">You'll get another update when it ships.</p>
      </div>
      <div style="background: #f8f9fa; padding: 16px; text-align: center; border-top: 1px solid #e9ecef;">
        <p style="margin: 0; color: #666; font-size: 12px;">© ${new Date().getFullYear()} ${branding.companyName}. All rights reserved.</p>
      </div>
    </div>
  `;
  return await sendEmail({
    email: user.email,
    subject: `Payment received — order #${orderNumber}`,
    html,
    message: `Payment received for order #${orderNumber}`
  });
};

module.exports = {
  getSiteBranding,
  sendOrderConfirmationEmail,
  sendOrderStatusUpdateEmail,
  sendShippingNotificationEmail,
  sendOrderCancellationEmail,
  sendDeliveryConfirmationEmail,
  sendAdminNewOrderNotification,
  sendReturnDecisionEmail,
  sendPaymentReceivedEmail
};
