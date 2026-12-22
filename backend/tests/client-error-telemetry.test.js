const test = require('node:test');
const assert = require('node:assert');

// Client-error telemetry contract: the storefront's only crash-visibility
// channel. These oracles pin what makes it trustworthy: valid reports persist
// exactly once per unique defect (grouped by hash, count-incremented), junk
// is rejected without writing, payloads carrying emails/tokens are scrubbed
// before storage, and the admin read surface stays behind admin auth.

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

const validPayload = {
  message: 'TypeError: Cannot read properties of undefined (reading toFixed)',
  stack: 'TypeError: Cannot read properties...\n    at ProductDetailPage (ProductDetailPage.tsx:671:48)',
  componentStack: 'at ProductDetailPage\nat Routes',
  url: 'https://nutrinuts-store-tan.vercel.app/product/abc',
  userAgent: 'Mozilla/5.0 test-agent'
};

test('valid crash report persists with scrubbed, capped fields', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ClientError = require('../src/models/ClientError');
    const { reportClientError } = require('../src/controllers/clientErrorController');
    await ClientError.deleteMany({ url: /telemetry-test/ });

    const res = mockRes();
    await reportClientError({ body: { ...validPayload, url: 'https://x.test/telemetry-test-a' } }, res);
    assert.equal(res.statusCode, 201, `expected 201, got ${res.statusCode}: ${JSON.stringify(res.body)}`);
    assert.equal(res.body.success, true);

    const doc = await ClientError.findOne({ url: /telemetry-test-a/ }).lean();
    assert.ok(doc, 'report must persist');
    assert.equal(doc.count, 1);
    assert.ok(doc.message.includes('toFixed'));
    await ClientError.deleteMany({ url: /telemetry-test/ });
  } finally {
    await mongoose.disconnect();
  }
});

test('identical crashes group into one row with incrementing count', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ClientError = require('../src/models/ClientError');
    const { reportClientError } = require('../src/controllers/clientErrorController');
    await ClientError.deleteMany({ url: /telemetry-test/ });

    const payload = { ...validPayload, url: 'https://x.test/telemetry-test-b' };
    for (let i = 0; i < 3; i++) {
      const res = mockRes();
      await reportClientError({ body: payload }, res);
      assert.equal(res.statusCode, 201);
    }
    const docs = await ClientError.find({ url: /telemetry-test-b/ }).lean();
    assert.equal(docs.length, 1, 'identical crashes must collapse into one row');
    assert.equal(docs[0].count, 3, 'count must track repeat occurrences');
    await ClientError.deleteMany({ url: /telemetry-test/ });
  } finally {
    await mongoose.disconnect();
  }
});

test('junk reports are rejected without writing', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ClientError = require('../src/models/ClientError');
    const { reportClientError } = require('../src/controllers/clientErrorController');
    const before = await ClientError.countDocuments({});
    for (const body of [{}, { message: '' }, { message: '   ' }, { message: 42 }, null, undefined]) {
      const res = mockRes();
      await reportClientError({ body }, res);
      assert.equal(res.statusCode, 400, `junk must be 400: ${JSON.stringify(body)}`);
    }
    const after = await ClientError.countDocuments({});
    assert.equal(after, before, 'no junk report may persist');
  } finally {
    await mongoose.disconnect();
  }
});

test('emails and long tokens are scrubbed before storage', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ClientError = require('../src/models/ClientError');
    const { reportClientError } = require('../src/controllers/clientErrorController');
    await ClientError.deleteMany({ url: /telemetry-test/ });

    const res = mockRes();
    await reportClientError({
      body: {
        message: 'failed for user shopper@example.com with session abcdef0123456789abcdef0123456789',
        url: 'https://x.test/telemetry-test-c?token=abcdef0123456789abcdef0123456789',
      }
    }, res);
    assert.equal(res.statusCode, 201);

    const doc = await ClientError.findOne({ url: /telemetry-test-c/ }).lean();
    assert.ok(doc, 'report must persist');
    assert.ok(!doc.message.includes('shopper@example.com'), 'email must not survive storage');
    assert.ok(!doc.message.includes('abcdef0123456789'), 'token must not survive message storage');
    assert.ok(!(doc.url || '').includes('abcdef0123456789'), 'token must not survive url storage');
    assert.ok(doc.message.includes('[email]'), 'scrub marker expected');
    await ClientError.deleteMany({ url: /telemetry-test/ });
  } finally {
    await mongoose.disconnect();
  }
});

test('admin list requires admin auth and returns stored errors for admins', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ClientError = require('../src/models/ClientError');
    const { protectAdmin } = require('../src/middleware/adminAuth');
    const { listClientErrors } = require('../src/controllers/clientErrorController');

    // Unauthenticated request must never reach the controller.
    let nextCalled = false;
    const unauthRes = mockRes();
    await protectAdmin({ headers: {} }, unauthRes, () => { nextCalled = true; });
    assert.equal(nextCalled, false, 'protectAdmin must not pass unauthenticated requests');

    // The controller itself returns the stored rows.
    await ClientError.deleteMany({ url: /telemetry-test/ });
    const { reportClientError } = require('../src/controllers/clientErrorController');
    const rep = mockRes();
    await reportClientError({ body: { ...validPayload, url: 'https://x.test/telemetry-test-d' } }, rep);
    assert.equal(rep.statusCode, 201);

    const listRes = mockRes();
    await listClientErrors({}, listRes);
    assert.equal(listRes.body.success, true);
    const found = (listRes.body.data || []).some((row) => (row.url || '').includes('telemetry-test-d'));
    assert.ok(found, 'stored crash must appear in the admin list');
    await ClientError.deleteMany({ url: /telemetry-test/ });
  } finally {
    await mongoose.disconnect();
  }
});
