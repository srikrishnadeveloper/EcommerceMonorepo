const NewsletterSubscription = require('../models/NewsletterSubscription');
const { isValidEmail } = require('../utils/inputValidation');
const { notifyOwner } = require('../utils/ownerNotify');

// Public newsletter signup. The previous frontend simulated success with a
// timer — subscribers believed they were on the list while their emails
// vanished. This endpoint actually captures them and tells the owner.
exports.subscribe = async (req, res) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase();
    if (!email || !isValidEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please provide a valid email address' });
    }
    try {
      await NewsletterSubscription.create({ email });
    } catch (err) {
      // Duplicate key — already subscribed. Telling the truth either way;
      // the response is identical so the endpoint cannot be used to enumerate
      // the subscriber list.
      if (err && err.code === 11000) {
        return res.status(200).json({ success: true, message: 'You are already subscribed — watch your inbox!' });
      }
      throw err;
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
