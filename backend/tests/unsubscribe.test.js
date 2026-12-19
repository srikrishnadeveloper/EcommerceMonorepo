const test = require('node:test');
const assert = require('node:assert/strict');

// Marketing-unsubscribe compliance pins: HMAC tokens verify/forgery-proof,
// suppressed recipients are never emailed even mid-campaign, every campaign
// email carries the one-click footer.

test('unsubscribe tokens: roundtrip verifies, forgery and cross-email fail', () => {
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters';
  const { signUnsubscribeEmail, verifyUnsubscribeToken } = require('../src/utils/unsubscribe');
  const token = signUnsubscribeEmail('Buyer@Test.com');
  assert.ok(verifyUnsubscribeToken('buyer@test.com', token), 'case-insensitive roundtrip must verify');
  assert.ok(!verifyUnsubscribeToken('other@test.com', token), 'token must not transplante to another email');
  assert.ok(!verifyUnsubscribeToken('buyer@test.com', token.slice(0, -2) + '00'), 'forged token must fail');
  assert.ok(!verifyUnsubscribeToken('buyer@test.com', ''), 'empty token must fail');
});

test('campaign emails always carry the one-click unsubscribe footer', () => {
  process.env.STOREFRONT_URL = process.env.STOREFRONT_URL || 'http://localhost:5099';
  const { appendUnsubscribeFooter } = require('../src/utils/unsubscribe');
  const out = appendUnsubscribeFooter('<html><body><p>sale</p></body></html>', 'buyer@test.com');
  assert.ok(out.includes('/api/marketing/unsubscribe?e=buyer%40test.com'), 'footer carries the recipient-signed link');
  assert.ok(out.indexOf('sale') < out.indexOf('unsubscribe'), 'footer lands after the content');
  assert.ok(out.includes('</body>'), 'html structure preserved');
});

test('live: unsubscribe endpoint suppresses with a valid token and rejects forgeries', async () => {
  const base = process.env.E2E_API_URL || 'http://localhost:5099/api';
  if (!process.env.DATABASE) return;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const EmailSuppression = require('../src/models/EmailSuppression');
    const { signUnsubscribeEmail } = require('../src/utils/unsubscribe');
    const email = `unsub${Date.now().toString(36)}@test.local`;
    const token = signUnsubscribeEmail(email);

    const forged = await fetch(`${base}/marketing/unsubscribe?e=${encodeURIComponent(email)}&t=deadbeef`);
    assert.notEqual(forged.status, 200, 'forged token must not suppress');
    const absent = await EmailSuppression.findOne({ email });
    assert.equal(absent, null, 'forgery must not write a suppression');

    const valid = await fetch(`${base}/marketing/unsubscribe?e=${encodeURIComponent(email)}&t=${token}`);
    assert.equal(valid.status, 200, 'valid one-click unsubscribe must succeed');
    const present = await EmailSuppression.findOne({ email });
    assert.ok(present, 'suppression must be persisted');

    // idempotent — clicking twice is fine
    const again = await fetch(`${base}/marketing/unsubscribe?e=${encodeURIComponent(email)}&t=${token}`);
    assert.equal(again.status, 200);

    await EmailSuppression.deleteOne({ email });
  } finally {
    await mongoose.disconnect();
  }
});

test('database: campaign processor never emails suppressed recipients', async () => {
  if (!process.env.DATABASE) return;
  process.env.JWT_SECRET = process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters';
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const EmailCampaign = require('../src/models/EmailCampaign');
    const EmailSuppression = require('../src/models/EmailSuppression');
    const suffix = Date.now().toString(36);
    const suppressedEmail = `supp${suffix}@test.local`;
    const normalEmail = `norm${suffix}@test.local`;
    await EmailSuppression.create({ email: suppressedEmail });

    const campaign = await EmailCampaign.create({
      subject: 'probe', html: '<p>hi</p>', textContent: 'hi',
      recipients: [
        { email: suppressedEmail, name: 'S' },
        { email: normalEmail, name: 'N' },
      ],
      total: 2, status: 'pending',
    });

    const sentTo = [];
    const fakeSend = async ({ email }) => { sentTo.push(email); return { success: true, messageId: 'x' }; };
    const { processEmailCampaign } = require('../src/utils/emailCampaignProcessor');
    await processEmailCampaign(campaign._id, { sendEmail: fakeSend });

    assert.deepEqual(sentTo, [normalEmail], `only the unsuppressed recipient may be emailed — got ${sentTo.join(',')}`);
    const final = await EmailCampaign.findById(campaign._id);
    const states = Object.fromEntries(final.recipients.map((r) => [r.email, r.status]));
    assert.equal(states[suppressedEmail], 'suppressed');
    assert.equal(states[normalEmail], 'sent');

    await EmailCampaign.deleteOne({ _id: campaign._id });
    await EmailSuppression.deleteOne({ email: suppressedEmail });
  } finally {
    await mongoose.disconnect();
  }
});
