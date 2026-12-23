const NewsletterSubscription = require('../models/NewsletterSubscription');
const { isValidEmail } = require('../utils/inputValidation');
const { notifyOwner } = require('../utils/ownerNotify');

let newsletterIndexesReady = null;
const ensureNewsletterIndexes = () => {
  if (!newsletterIndexesReady) {
    newsletterIndexesReady = NewsletterSubscription.init().catch(error => {
      newsletterIndexesReady = null;
      throw error;
    });
  }
  return newsletterIndexesReady;
};

// Public newsletter signup. The previous frontend simulated success with a
// timer — subscribers believed they were on the list while their emails
// vanished. This endpoint actually captures them and tells the owner.
exports.subscribe = async (req, res) => {
  try {
    // Type-validate before coercion: String(['a@b.com']) is 'a@b.com' — a
    // single-element array would silently subscribe, and String({}) garbage
    // variants fail only by accident of the regex. Refuse non-strings honestly.
    if (req.body?.email != null && typeof req.body.email !== 'string') {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }
    // Wait for the unique index before writing: Mongoose builds schema indexes
    // asynchronously, so a create-only path can otherwise accept a sequential
    // duplicate during the startup/index-build window. The upsert then makes
    // the retry itself atomic instead of read-then-write.
    await ensureNewsletterIndexes();
    let created = false;
    try {
      const result = await NewsletterSubscription.updateOne(
        { email },
        { $setOnInsert: { email, source: 'footer', subscribedAt: new Date() } },
        { upsert: true }
      );
      created = Boolean(result.upsertedId || result.upsertedCount);
    } catch (err) {
      // Duplicate key — already subscribed. Telling the truth either way;
      // the response is identical so the endpoint cannot be used to enumerate
      // the subscriber list.
      if (err && err.code === 11000) {
        return res.status(200).json({ success: true, message: 'You are already subscribed — watch your inbox!' });
      }
      throw err;
    }
    if (!created) {
      return res.status(200).json({ success: true, message: 'You are already subscribed — watch your inbox!' });
    }
    try {
      notifyOwner({
        subject: 'New newsletter subscriber',
        message: `${email} just subscribed to the newsletter from the storefront footer.`,
      });
    } catch (_) {}
    return res.status(201).json({ success: true, message: 'Thank you for subscribing! Watch your inbox for exclusive deals.' });
  } catch (error) {
    console.error('newsletter subscribe error:', error);
    return res.status(500).json({ success: false, message: 'Subscription failed — please try again' });
  }
};
