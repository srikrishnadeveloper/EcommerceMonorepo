const EmailCampaign = require('../models/EmailCampaign');
const EmailSuppression = require('../models/EmailSuppression');
const { appendUnsubscribeFooter } = require('./unsubscribe');
const { sendEmail } = require('./email');
const { escapeHtml } = require('./htmlEscape');
const crypto = require('crypto');

const BATCH_SIZE = 10;
const DELAY_BETWEEN_BATCHES_MS = 1000;
const PROCESSING_LEASE_MS = 15 * 60 * 1000;
const EMAIL_SEND_TIMEOUT_MS = 60 * 1000;

function withTimeout(promise, timeoutMs, message) {
  let timeout;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout));
}

function leaseExpiryFromNow() {
  return new Date(Date.now() + PROCESSING_LEASE_MS);
}

async function claimCampaign(campaignId, owner, campaign) {
  const now = new Date();
  const update = {
    $set: {
      status: 'processing',
      processingOwner: owner,
      processingLeaseExpiresAt: leaseExpiryFromNow(),
    },
  };
  if (!campaign.startedAt) update.$set.startedAt = now;
  const result = await EmailCampaign.updateOne({
    _id: campaignId,
    status: { $in: ['pending', 'processing'] },
    $or: [
      { status: 'pending' },
      { processingLeaseExpiresAt: { $exists: false } },
      { processingLeaseExpiresAt: { $lte: now } },
    ],
  }, update);
  return result.modifiedCount !== 0;
}

async function renewCampaignLease(campaignId, owner) {
  const result = await EmailCampaign.updateOne(
    { _id: campaignId, processingOwner: owner },
    { $set: { processingLeaseExpiresAt: leaseExpiryFromNow() } }
  );
  return result.modifiedCount !== 0;
}

function recipientErrorMessage(error) {
  return String(error?.message || error || 'Unknown email error').slice(0, 500);
}

async function markRecipient(campaignId, email, update) {
  const fields = {};
  const unsetFields = {};
  for (const [key, value] of Object.entries(update)) {
    if (value === undefined) unsetFields[`recipients.$.${key}`] = '';
    else fields[`recipients.$.${key}`] = value;
  }
  const mongoUpdate = {};
  if (Object.keys(fields).length) mongoUpdate.$set = fields;
  if (Object.keys(unsetFields).length) mongoUpdate.$unset = unsetFields;
  if (update.status === 'sent') mongoUpdate.$inc = { sent: 1 };
  if (update.status === 'failed') mongoUpdate.$inc = { failed: 1 };
  await EmailCampaign.updateOne(
    { _id: campaignId, 'recipients.email': email },
    mongoUpdate
  );
}

async function refreshCampaignCounts(campaignId) {
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) return null;
  campaign.sent = campaign.recipients.filter((recipient) => recipient.status === 'sent').length;
  campaign.failed = campaign.recipients.filter((recipient) => recipient.status === 'failed').length;
  campaign.total = campaign.recipients.length;
  return campaign;
}

async function processEmailCampaign(campaignId, options = {}) {
  const deliverEmail = options.sendEmail || sendEmail;
  const campaign = await EmailCampaign.findById(campaignId);
  if (!campaign) throw new Error('Email campaign not found');
  // Pre-flight: with no SMTP credentials every recipient would churn to
  // terminal 'failed' — the campaign destroyed without a single email leaving.
  // Refuse honestly instead; the campaign stays intact for the first run
  // after email is configured. Injected senders (tests) bypass the check.
  if (!options.sendEmail && !process.env.SENDGRID_API_KEY) {
    throw new Error('Email is not configured (SENDGRID_API_KEY missing) — campaign left intact');
  }
  if (campaign.status === 'completed' || campaign.status === 'completed_with_errors') {
    return campaign;
  }

  const processingOwner = crypto.randomUUID();
  const claimed = await claimCampaign(campaignId, processingOwner, campaign);
  if (!claimed) {
    // Another worker owns the active lease. Do not send the same campaign twice.
    return campaign;
  }
  campaign.status = 'processing';
  campaign.startedAt = campaign.startedAt || new Date();

  try {
    for (let index = 0; index < campaign.recipients.length; index += BATCH_SIZE) {
      if (!(await renewCampaignLease(campaignId, processingOwner))) {
        throw new Error('Email campaign processing lease was lost');
      }
      const batch = campaign.recipients
        .slice(index, index + BATCH_SIZE)
        .filter((recipient) => recipient.status === 'pending');

      // Suppression enforcement at send time — the non-bypassable layer.
      // Even if a campaign was created before someone unsubscribed, they must
      // never receive the blast.
      const batchEmails = batch.map((recipient) => recipient.email);
      const findSuppressions = options.findSuppressions || (
        async (emails) => EmailSuppression.find({ email: { $in: emails } }).select('email').lean()
      );
      const suppressedRows = batchEmails.length ? await findSuppressions(batchEmails) : [];
      const suppressed = new Set(suppressedRows.map((row) => row.email));

      await Promise.all(batch.map(async (recipient) => {
        if (suppressed.has(recipient.email)) {
          recipient.status = 'suppressed';
          recipient.error = undefined;
          // fall through to markRecipient — the suppression must be persisted
          // or a resumed campaign reprocesses this recipient forever
        } else {
        recipient.attempts += 1;
        try {
          let personalizedHtml = campaign.html;
          if (recipient.name) {
            personalizedHtml = personalizedHtml.replace(/{{name}}/g, escapeHtml(recipient.name));
          }
          personalizedHtml = appendUnsubscribeFooter(personalizedHtml, recipient.email);

          const result = await withTimeout(deliverEmail({
            email: recipient.email,
            subject: campaign.subject,
            html: personalizedHtml,
            message: campaign.textContent,
          }), EMAIL_SEND_TIMEOUT_MS, 'Email send timed out');

          if (result.success) {
            recipient.status = 'sent';
            recipient.sentAt = new Date();
            recipient.error = undefined;
            recipient.messageId = result.messageId;
          } else {
            recipient.status = 'failed';
            recipient.error = recipientErrorMessage(result.error);
          }
        } catch (error) {
          recipient.status = 'failed';
          recipient.error = recipientErrorMessage(error);
        }
        }

        await markRecipient(campaignId, recipient.email, {
          status: recipient.status,
          attempts: recipient.attempts,
          error: recipient.error,
          messageId: recipient.messageId,
          sentAt: recipient.sentAt,
        });
      }));

      if (index + BATCH_SIZE < campaign.recipients.length) {
        await new Promise((resolve) => setTimeout(resolve, DELAY_BETWEEN_BATCHES_MS));
      }
    }

    const finalCampaign = await refreshCampaignCounts(campaignId);
    if (!finalCampaign) throw new Error('Email campaign disappeared during processing');
    finalCampaign.failed = finalCampaign.recipients.filter((recipient) => recipient.status === 'failed').length;
    finalCampaign.sent = finalCampaign.recipients.filter((recipient) => recipient.status === 'sent').length;
    // suppressed recipients are deliberately unsent, not failures — a campaign
    // whose entire list unsubscribed is completed, not failed
    const suppressedCount = finalCampaign.recipients.filter((recipient) => recipient.status === 'suppressed').length;
    finalCampaign.status = finalCampaign.sent === 0 && suppressedCount === 0 && finalCampaign.total > 0
      ? 'failed'
      : finalCampaign.failed > 0
        ? 'completed_with_errors'
        : 'completed';
    finalCampaign.completedAt = new Date();
    finalCampaign.processingOwner = undefined;
    finalCampaign.processingLeaseExpiresAt = undefined;
    await finalCampaign.save();
    await EmailCampaign.updateOne(
      { _id: campaignId, processingOwner },
      { $unset: { processingOwner: '', processingLeaseExpiresAt: '' } }
    );
    return finalCampaign;
  } catch (error) {
    // Keep the campaign in processing/pending durable state with per-recipient
    // progress. A restart can resume remaining pending recipients instead of
    // silently losing the campaign or restarting from zero.
    console.error('Email campaign processing interrupted:', error);
    throw error;
  }
}

async function resumeInterruptedCampaigns(limit = 3) {
  const now = new Date();
  const campaigns = await EmailCampaign.find({
    status: { $in: ['pending', 'processing'] },
    $or: [
      { status: 'pending' },
      { processingLeaseExpiresAt: { $exists: false } },
      { processingLeaseExpiresAt: { $lte: now } },
    ],
  }).sort({ createdAt: 1 }).limit(limit).select('_id');

  for (const campaign of campaigns) {
    try {
      await processEmailCampaign(campaign._id);
    } catch (error) {
      console.error(`Failed to resume email campaign ${campaign._id}:`, error.message);
    }
  }
}

module.exports = {
  processEmailCampaign,
  resumeInterruptedCampaigns,
};
