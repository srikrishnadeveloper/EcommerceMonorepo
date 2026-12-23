const User = require('../models/User');
const NewsletterSubscription = require('../models/NewsletterSubscription');
const Order = require('../models/Order');
const { sendEmail } = require('../utils/email');
const EmailCampaign = require('../models/EmailCampaign');
const { processEmailCampaign } = require('../utils/emailCampaignProcessor');

const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

const isNonEmptyString = (value, maxLength = 1000) => (
  typeof value === 'string' && value.trim().length > 0 && value.length <= maxLength
);

const { isValidEmail } = require('../utils/inputValidation');


function normalizeRecipients(recipients) {
  const seen = new Set();
  const normalized = [];
  for (const recipient of recipients) {
    const email = String(typeof recipient === 'string' ? recipient : recipient?.email || '').trim().toLowerCase();
    if (!isValidEmail(email) || seen.has(email)) continue;
    seen.add(email);
    normalized.push(typeof recipient === 'string'
      ? email
      : { ...recipient, email });
  }
  return normalized;
}

// Email templates
// High-value customers are defined by LIFETIME non-cancelled order value, not a
// single-order threshold: the store's average basket is a few hundred rupees, so
// the original single-order ₹50,000 bar matched literally no one (verified in the
// harness: max order ₹1,200) — a marketing segment that never segments anything.
// Cancelled orders are excluded because refunded/never-collected money is not
// value received. One shared definition feeds both the count preview and the
// actual send path — separate aggregations drifting apart would make the
// displayed count lie about the audience.
const HIGH_VALUE_LIFETIME_THRESHOLD = Number(process.env.HIGH_VALUE_LIFETIME_THRESHOLD || 5000);

async function highValueUserIds() {
  // Paid orders only: the comment above says never-collected money is not
  // value received, and the aggregation must implement it. Summing unpaid
  // orders let a customer who never paid cross the high-value threshold and
  // receive marketing treatment their actual spend never earned — the same
  // defect class fixed in customer metrics and analytics segments.
  const rows = await Order.aggregate([
    { $match: { status: { $ne: 'cancelled' }, paymentStatus: 'paid', user: { $ne: null } } },
    { $group: { _id: '$user', lifetime: { $sum: '$total' } } },
    { $match: { lifetime: { $gte: HIGH_VALUE_LIFETIME_THRESHOLD } } },
    { $project: { _id: 1 } }
  ]);
  return rows.map((r) => r._id);
}

// Newsletter audience shared by the count preview and the send path — one
// definition so the displayed count can never lie about the audience.
// Suppression-aware: a one-click-unsubscribed subscriber must not count as
// emailable even though the send-time enforcement layer would catch them —
// the count is the owner's audience expectation, and a campaign that "sent
// to 600" but really reached 540 teaches the owner the numbers are noise.
// Re-opt-in exception mirrors back-in-stock: a subscription newer than the
// unsubscribe is fresh consent.
// Mailable-user filter shared by count AND send paths: anonymized accounts
// (deleted-*@deleted.invalid) are undeliverable by construction — counting
// them inflates every audience with recipients who can never receive mail,
// and mailing them burns SendGrid quota on guaranteed bounces (verified
// 2026-12-23: 3 of 48 'all customers' were deleted accounts).
const MAILABLE_USER = {
  role: { $ne: 'admin' },
  email: { $not: /@deleted\.invalid$/ },
};

async function newsletterAudience() {
  const EmailSuppression = require('../models/EmailSuppression');
  const subs = await NewsletterSubscription.find({}).select('email createdAt').lean();
  if (subs.length === 0) return [];
  const suppressedRows = await EmailSuppression.find({
    email: { $in: subs.map((s) => s.email) },
  }).select('email unsubscribedAt').lean();
  const suppressedAt = new Map(suppressedRows.map((row) => [row.email, row.unsubscribedAt]));
  return subs.filter((sub) => {
    const unsubAt = suppressedAt.get(sub.email);
    if (!unsubAt) return true;
    return sub.createdAt && new Date(sub.createdAt) > new Date(unsubAt);
  });
}

const emailTemplates = {
  promotional: {
    name: 'Promotional',
    description: 'General promotional emails for sales and offers',
    subject: '🎉 Special Offer Just for You!',
    template: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">{{title}}</h1>
        <div style="padding: 20px; background: #f5f5f5; border-radius: 8px;">
          {{content}}
        </div>
        <p style="color: #666; font-size: 14px; margin-top: 20px;">
          Best regards,<br>The E-Commerce Team
        </p>
      </div>
    `
  },
  newsletter: {
    name: 'Newsletter',
    description: 'Regular newsletter updates',
    subject: '📰 Your Weekly Newsletter',
    template: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #2563eb;">{{title}}</h1>
        <div style="padding: 20px;">
          {{content}}
        </div>
        <hr style="border: none; border-top: 1px solid #eee; margin: 20px 0;">
        <p style="color: #888; font-size: 12px;">
          You're receiving this email because you subscribed to our newsletter.
        </p>
      </div>
    `
  },
  announcement: {
    name: 'Announcement',
    description: 'Important announcements and updates',
    subject: '📢 Important Announcement',
    template: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <div style="background: #2563eb; color: white; padding: 20px; border-radius: 8px 8px 0 0;">
          <h1 style="margin: 0;">{{title}}</h1>
        </div>
        <div style="padding: 20px; border: 1px solid #eee; border-top: none; border-radius: 0 0 8px 8px;">
          {{content}}
        </div>
      </div>
    `
  },
  orderUpdate: {
    name: 'Order Update',
    description: 'Order-related notifications',
    subject: '📦 Order Update',
    template: `
      <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
        <h1 style="color: #333;">{{title}}</h1>
        <div style="padding: 20px; background: #f0fdf4; border-left: 4px solid #22c55e;">
          {{content}}
        </div>
      </div>
    `
  },
  custom: {
    name: 'Custom',
    description: 'Fully custom email content',
    subject: '{{subject}}',
    template: `{{content}}`
  }
};

// Get email templates
exports.getTemplates = async (req, res) => {
  try {
    const templates = Object.entries(emailTemplates).map(([key, value]) => ({
      id: key,
      name: value.name,
      description: value.description,
      defaultSubject: value.subject
    }));

    res.status(200).json({
      status: 'success',
      data: templates
    });
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

// Get recipient groups/segments
exports.getRecipientGroups = async (req, res) => {
  try {
    const totalUsers = await User.countDocuments({ ...MAILABLE_USER });
    
    // Get recent active users (made order in last 30 days)
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
    const recentOrders = await Order.distinct('user', { createdAt: { $gte: thirtyDaysAgo }, user: { $ne: null } });
    
    // Get users with pending orders
    const pendingOrderUsers = await Order.distinct('user', { status: 'pending', user: { $ne: null } });
    
    // Users whose lifetime non-cancelled order value crosses the threshold —
    // same shared definition the send path uses.
    const highValueUsers = await highValueUserIds();

    // Counts must count what the send path resolves — actual user documents —
    // not order-history id lists. Order-distinct ids include staff and
    // deleted/anonymized accounts forever; neither can receive the campaign.
    const audienceCount = (ids) => User.countDocuments({ ...MAILABLE_USER, _id: { $in: ids } });
    
    const groups = [
      {
        id: 'all',
        name: 'All Customers',
        description: 'All registered customers (staff excluded)',
        count: totalUsers
      },
      {
        id: 'recent_active',
        name: 'Recently Active',
        description: 'Customers who ordered in the last 30 days',
        count: await audienceCount(recentOrders)
      },
      {
        id: 'pending_orders',
        name: 'Pending Orders',
        description: 'Customers with pending orders',
        count: await audienceCount(pendingOrderUsers)
      },
      {
        id: 'high_value',
        name: 'High-Value Customers',
        description: `Customers whose lifetime order value exceeds ₹${HIGH_VALUE_LIFETIME_THRESHOLD.toLocaleString('en-IN')} (cancelled orders excluded)`,
        count: await audienceCount(highValueUsers)
      },
      {
        id: 'newsletter',
        name: 'Newsletter Subscribers',
        description: 'Everyone who subscribed in the footer — includes guests, who have no account',
        count: (await newsletterAudience()).length
      }
    ];

    res.status(200).json({
      status: 'success',
      data: groups
    });
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

// Preview email with template
exports.previewEmail = async (req, res) => {
  try {
    const { templateId, title, subject, content } = req.body;
    
    const templateKey = templateId || 'custom';
    const template = emailTemplates[templateKey] || emailTemplates.custom;
    
    let html = template.template.replace(/{{content}}/g, content || 'Email content goes here...');
    html = html
      .replace(/{{title}}/g, title || 'Email Title')
      .replace(/{{subject}}/g, subject || template.subject);

    res.status(200).json({
      status: 'success',
      data: {
        subject: subject || template.subject.replace(/{{title}}/g, title || 'Email'),
        html
      }
    });
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

// Send bulk emails
exports.sendBulkEmail = async (req, res) => {
  try {
    const { 
      templateId, 
      recipientGroup, 
      customEmails, 
      subject, 
      title, 
      content,
      scheduledAt 
    } = req.body;

    // Validate required fields and scalar types before using them in email bodies or queries.
    if (!isNonEmptyString(content, 50000)) {
      return res.status(400).json({
        status: 'error',
        message: 'Email content must be a non-empty string under 50000 characters'
      });
    }
    if ((title !== undefined && title !== null && typeof title !== 'string') ||
        (subject !== undefined && subject !== null && (typeof subject !== 'string' || subject.length > 300)) ||
        (recipientGroup !== undefined && typeof recipientGroup !== 'string') ||
        (customEmails !== undefined && (!Array.isArray(customEmails) || customEmails.length > 1000))) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid bulk email input types'
      });
    }

    // Get template (default to custom when omitted)
    const templateKey = templateId || 'custom';
    const template = emailTemplates[templateKey] || emailTemplates.custom;
    
    // Build final subject
    const finalSubject = subject || template.subject.replace(/{{title}}/g, title || 'Update');
    
    // Build HTML content
    let html = template.template.replace(/{{content}}/g, content);
    html = html
      .replace(/{{title}}/g, title || '')
      .replace(/{{subject}}/g, finalSubject);

    // Get recipients
    let recipients = [];
    
    if (customEmails && customEmails.length > 0) {
      // Custom email list provided
      recipients = customEmails.filter(isValidEmail);
    } else {
      // Get recipients based on group
      let userQuery = {};
      
      switch (recipientGroup) {
        case 'all':
          // All users
          break;
          
        case 'recent_active': {
          const thirtyDaysAgo = new Date();
          thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
          const recentUsers = await Order.distinct('user', { createdAt: { $gte: thirtyDaysAgo }, user: { $ne: null } });
          userQuery._id = { $in: recentUsers };
          break;
        }
        
        case 'pending_orders': {
          const pendingUsers = await Order.distinct('user', { status: 'pending', user: { $ne: null } });
          userQuery._id = { $in: pendingUsers };
          break;
        }
        
        case 'high_value': {
          userQuery._id = { $in: await highValueUserIds() };
          break;
        }
        
        case 'newsletter': {
          // Newsletter subscribers are not users — most are guests with no
          // account at all. Resolve straight from the subscription list.
          const subs = await newsletterAudience();
          recipients = subs.map(sub => ({ email: sub.email, name: sub.email.split('@')[0] }));
          break;
        }

        default:
          return res.status(400).json({
            status: 'error',
            message: 'Invalid recipient group'
          });
      }

      if (recipientGroup !== 'newsletter') {
        // staff excluded everywhere: the admin's own account is not a marketing recipient
        const users = await User.find({ ...MAILABLE_USER, ...userQuery }).select('email name');
        recipients = users.map(u => ({ email: u.email, name: u.name }));
      }
    }

    recipients = normalizeRecipients(recipients);

    if (recipients.length === 0) {
      return res.status(400).json({
        status: 'error',
        message: 'No recipients found for the selected criteria'
      });
    }

    const maxRecipients = Number.parseInt(process.env.BULK_EMAIL_MAX_RECIPIENTS || '5000', 10);
    if (recipients.length > maxRecipients) {
      return res.status(413).json({
        status: 'error',
        message: `Too many recipients for one campaign (${recipients.length}). Maximum is ${maxRecipients}; split the campaign or raise BULK_EMAIL_MAX_RECIPIENTS.`
      });
    }

    const recipientDocs = recipients.map((recipient) => typeof recipient === 'string'
      ? { email: recipient, name: '' }
      : { email: recipient.email, name: recipient.name || '' });

    const campaign = await EmailCampaign.create({
      createdBy: req.admin?._id || req.admin?.id || undefined,
      templateKey,
      subject: finalSubject,
      title: title || '',
      html,
      textContent: content,
      recipients: recipientDocs,
      total: recipientDocs.length,
    });

    if (req.body.background === true) {
      processEmailCampaign(campaign._id).catch((error) => {
        console.error(`Background email campaign ${campaign._id} failed:`, error);
      });
      // Honest parking disclosure: without SMTP credentials the campaign will
      // not move until email is configured — saying merely "queued" implies
      // progress that cannot happen. The campaign IS durable and will resume
      // once configured, so disclose exactly that.
      const emailConfigured = !!process.env.SENDGRID_API_KEY;
      return res.status(202).json({
        status: 'success',
        message: emailConfigured
          ? 'Email campaign queued'
          : 'Campaign saved but email is not configured (SENDGRID_API_KEY missing) — it will not send until configured, then resumes automatically',
        data: {
          campaignId: campaign._id,
          status: emailConfigured ? 'processing' : 'pending',
          emailConfigured,
          total: campaign.total,
          sent: 0,
          failed: 0,
          errors: []
        }
      });
    }

    const finalCampaign = await processEmailCampaign(campaign._id);
    const failedRecipients = finalCampaign.recipients.filter((recipient) => recipient.status === 'failed');

    // Log the email campaign
    console.log(`Bulk email campaign ${finalCampaign._id}: ${finalCampaign.sent}/${finalCampaign.total} successful`);

    res.status(200).json({
      status: 'success',
      message: `Email campaign completed`,
      data: {
        campaignId: finalCampaign._id,
        status: finalCampaign.status,
        total: finalCampaign.total,
        sent: finalCampaign.sent,
        failed: finalCampaign.failed,
        errors: failedRecipients.slice(0, 10).map((recipient) => ({
          email: recipient.email,
          error: recipient.error
        })) // Only return first 10 errors
      }
    });
  } catch (error) {
    console.error('Bulk email error:', error);
    // The pre-flight config refusal must reach the admin intact — a campaign
    // parked 'pending' because SENDGRID_API_KEY is missing is deliberately
    // preserved for the first run after configuration, and the generic 500
    // hid exactly that state behind what looked like a crash (verified
    // 2026-12-23: admins could not tell a dead campaign from a parked one).
    const errText = String(error.message);
    if (/not configured/i.test(errText)) {
      // Fixed honest copy, NOT error.message verbatim — echoing raw internal
      // error text is the exact leak class the error-leak pin forbids; the
      // disclosure must be controlled wording.
      return res.status(503).json({
        status: 'error',
        message: 'Email is not configured on the server (SENDGRID_API_KEY missing) — the campaign is saved and will send automatically once email is configured'
      });
    }
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};


// Get one campaign's durable processing state
exports.getCampaignStatus = async (req, res) => {
  try {
    if (!/^[a-fA-F0-9]{24}$/.test(String(req.params.id || ''))) {
      return res.status(400).json({
        status: 'error',
        message: 'Invalid campaign id'
      });
    }
    const campaign = await EmailCampaign.findById(req.params.id)
      .select('subject title status total sent failed createdAt startedAt completedAt recipients');
    if (!campaign) {
      return res.status(404).json({
        status: 'error',
        message: 'Campaign not found'
      });
    }
    const failedRecipients = campaign.recipients.filter((recipient) => recipient.status === 'failed');
    res.status(200).json({
      status: 'success',
      data: {
        campaignId: campaign._id,
        subject: campaign.subject,
        title: campaign.title,
        status: campaign.status,
        total: campaign.total,
        sent: campaign.sent,
        failed: campaign.failed,
        createdAt: campaign.createdAt,
        startedAt: campaign.startedAt,
        completedAt: campaign.completedAt,
        errors: failedRecipients.slice(0, 50).map((recipient) => ({
          email: recipient.email,
          error: recipient.error
        }))
      }
    });
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

// Get email campaign history (for future implementation with logging)
exports.getCampaignHistory = async (req, res) => {
  try {
    const campaigns = await EmailCampaign.find()
      .sort({ createdAt: -1 })
      .limit(20)
      .select('subject title status total sent failed createdAt startedAt completedAt');
    res.status(200).json({
      status: 'success',
      data: campaigns
    });
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

// Test email connection
exports.testEmailConnection = async (req, res) => {
  try {
    const { testEmail } = req.body;
    
    if (!isValidEmail(testEmail)) {
      return res.status(400).json({
        status: 'error',
        message: 'A valid test email address is required'
      });
    }

    const result = await sendEmail({
      email: testEmail,
      subject: '✅ Email Configuration Test',
      html: `
        <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto;">
          <h1 style="color: #22c55e;">Email Configuration Working!</h1>
          <p>This is a test email to verify your email configuration is working correctly.</p>
          <p style="color: #666; font-size: 14px;">Sent at: ${new Date().toISOString()}</p>
        </div>
      `,
      message: 'Email configuration test - This is a test email to verify your email configuration is working correctly.'
    });

    if (result.success) {
      res.status(200).json({
        status: 'success',
        message: 'Test email sent successfully',
        data: { messageId: result.messageId }
      });
    } else {
      res.status(500).json({
        status: 'error',
        message: 'Failed to send test email',
        error: result.error
      });
    }
  } catch (error) {
    console.error('bulkEmailController error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Bulk email request failed'
    });
  }
};

exports._normalizeRecipients = normalizeRecipients;
