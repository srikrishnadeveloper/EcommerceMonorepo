const test = require('node:test');
const assert = require('node:assert');

// Newsletter signup is the storefront footer's only capture surface — the
// endpoint production customers hit today (broken pre-deploy). These oracles
// pin the contracts that make it trustworthy: emails actually persist,
// duplicates never enumerate the subscriber list, and junk never writes.

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

test('newsletter subscribe rejects invalid emails without writing', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const NewsletterSubscription = require('../src/models/NewsletterSubscription');
    const { subscribe } = require('../src/controllers/newsletterController');
    const before = await NewsletterSubscription.countDocuments({});
    for (const bad of ['', 'not-an-email', 'a@', '@b.com', null, undefined]) {
      const res = mockRes();
      await subscribe({ body: { email: bad } }, res);
      assert.equal(res.statusCode, 400, `junk email ${JSON.stringify(bad)} must be 400`);
      assert.equal(res.body.success, false);
    }
    const after = await NewsletterSubscription.countDocuments({});
    assert.equal(after, before, 'no junk email may persist a row');
  } finally {
    await mongoose.disconnect();
  }
});

test('newsletter subscribe persists a valid email and duplicate signup stays indistinguishable', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const NewsletterSubscription = require('../src/models/NewsletterSubscription');
    const { subscribe } = require('../src/controllers/newsletterController');
    const email = `oracle-${Date.now()}@example.com`;
    try {
      const first = mockRes();
      await subscribe({ body: { email } }, first);
      assert.equal(first.statusCode, 201);
      assert.equal(first.body.success, true);
      const row = await NewsletterSubscription.findOne({ email });
      assert.ok(row, 'the email must actually persist — the pre-fix frontend faked success');

      const dupe = mockRes();
      await subscribe({ body: { email } }, dupe);
      // Enumeration-resistance contract: the duplicate path must report success
      // with a 2xx so the endpoint cannot be used to probe the subscriber list.
      assert.equal(dupe.body.success, true, 'duplicate signup must still report success');
      assert.ok(dupe.statusCode === 200 || dupe.statusCode === 201);
      const count = await NewsletterSubscription.countDocuments({ email });
      assert.equal(count, 1, 'duplicate signup must not write a second row');
    } finally {
      await NewsletterSubscription.deleteMany({ email });
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('newsletter subscribe normalizes case and whitespace before dedupe', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const NewsletterSubscription = require('../src/models/NewsletterSubscription');
    const { subscribe } = require('../src/controllers/newsletterController');
    const stamp = Date.now();
    const email = `oracle-case-${stamp}@example.com`;
    try {
      const messy = mockRes();
      await subscribe({ body: { email: `  Oracle-Case-${stamp}@EXAMPLE.com  ` } }, messy);
      assert.equal(messy.statusCode, 201);
      const row = await NewsletterSubscription.findOne({ email });
      assert.ok(row, 'normalized lowercase row must exist');
    } finally {
      await NewsletterSubscription.deleteMany({ email });
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('newsletter concurrent duplicate signups collapse to one row', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const NewsletterSubscription = require('../src/models/NewsletterSubscription');
    const { subscribe } = require('../src/controllers/newsletterController');
    const email = `oracle-concurrent-${Date.now()}@example.com`;
    try {
      const responses = await Promise.all(Array.from({ length: 5 }, () => {
        const res = mockRes();
        return subscribe({ body: { email } }, res).then(() => res);
      }));
      assert.ok(responses.every(res => res.body?.success === true), 'every concurrent duplicate must report success');
      const count = await NewsletterSubscription.countDocuments({ email });
      assert.equal(count, 1, 'concurrent duplicate signups must write exactly one row');
    } finally {
      await NewsletterSubscription.deleteMany({ email });
    }
  } finally {
    await mongoose.disconnect();
  }
});
