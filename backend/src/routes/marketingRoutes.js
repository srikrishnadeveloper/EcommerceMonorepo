const express = require('express');
const router = express.Router();
const EmailSuppression = require('../models/EmailSuppression');
const { verifyUnsubscribeToken } = require('../utils/unsubscribe');

const page = (title, message) => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="font-family: Arial, sans-serif; max-width: 480px; margin: 80px auto; padding: 0 20px; text-align: center; color: #333;">
<h2 style="color: #2d5a27;">${title}</h2><p style="color: #666; line-height: 1.6;">${message}</p>
</body></html>`;

// One-click marketing unsubscribe. No login, no confirmation step — the link
// itself is the proof of ownership (HMAC of the email under the server secret).
// Gmail/Yahoo bulk-sender rules require exactly this shape.
router.get('/unsubscribe', async (req, res) => {
  try {
    const email = String(req.query.e || '').trim().toLowerCase();
    const token = String(req.query.t || '');
    if (!email || !verifyUnsubscribeToken(email, token)) {
      return res.status(400).type('html').send(page(
        'Invalid unsubscribe link',
        'This unsubscribe link is invalid or malformed. If you keep receiving unwanted emails, contact the store directly.'
      ));
    }
    await EmailSuppression.updateOne(
      { email },
      { $setOnInsert: { email, unsubscribedAt: new Date() } },
      { upsert: true }
    );
    return res.status(200).type('html').send(page(
      'You are unsubscribed',
      `${email} will no longer receive marketing emails from us. Order confirmations and receipts for any future orders are unaffected.`
    ));
  } catch (error) {
    console.error('Unsubscribe error:', error);
    return res.status(500).type('html').send(page('Something went wrong', 'Please try again later.'));
  }
});

module.exports = router;
