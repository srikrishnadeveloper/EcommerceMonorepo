const { sendEmail } = require('./email');

// Operational alerts for the store owner. Several event types (orders,
// contact inquiries, reviews awaiting moderation, return requests) are
// invisible unless someone polls the admin panel — fulfillment latency and
// customer experience depended on how often anyone happened to look.
//
// Fire-and-forget by design: every caller invokes this without awaiting,
// and a broken/misconfigured mail path must degrade to a log line, never
// break the customer-facing flow that triggered it.
const notifyOwner = ({ subject, html, message }) => {
  (async () => {
    try {
      const recipient = process.env.ADMIN_NOTIFICATION_EMAIL || process.env.EMAIL_FROM || 'srikrishnawebdeveloper@gmail.com';
      if (!recipient) return;
      const result = await sendEmail({ email: recipient, subject, html, message });
      if (result && result.success === false) {
        console.error(`Owner notification not sent (${subject}):`, result.error);
      }
    } catch (error) {
      console.error(`Owner notification failed (${subject}):`, error.message);
    }
  })();
};

module.exports = { notifyOwner };
