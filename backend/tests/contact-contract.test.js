const test = require('node:test');
const assert = require('node:assert');

// The contact form is the storefront's other public write surface — same
// exposure class as newsletter: unauthenticated, internet-facing, writes to
// MongoDB. These oracles pin the contracts that make it trustworthy: junk
// never persists, valid inquiries normalize (trim + lowercase email), and
// the length bounds are enforced exactly as documented.

function mockRes() {
  const res = { statusCode: 200, body: null };
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (payload) => { res.body = payload; return res; };
  return res;
}

const valid = {
  name: 'Oracle User',
  email: 'oracle@example.com',
  phone: '+91 9999999999',
  message: 'This is a test inquiry.'
};

test('contact submit rejects junk without writing', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ContactInquiry = require('../src/models/ContactInquiry');
    const { submitInquiry } = require('../src/controllers/contactController');
    const before = await ContactInquiry.countDocuments({});
    const junkCases = [
      {},
      { ...valid, name: '' },
      { ...valid, email: '' },
      { ...valid, phone: undefined },
      { ...valid, message: null },
      { ...valid, email: 'not-an-email' },
      { ...valid, email: 'a@' },
      { ...valid, name: 'x'.repeat(121) },
      { ...valid, email: `${'a'.repeat(245)}@example.com` },
      { ...valid, phone: '1'.repeat(41) },
      { ...valid, message: 'm'.repeat(5001) }
    ];
    for (const body of junkCases) {
      const res = mockRes();
      await submitInquiry({ body }, res);
      assert.equal(res.statusCode, 400, `junk case must be 400: ${JSON.stringify(Object.keys(body))}`);
      assert.equal(res.body.success, false);
    }
    const after = await ContactInquiry.countDocuments({});
    assert.equal(after, before, 'no junk submission may persist a row');
  } finally {
    await mongoose.disconnect();
  }
});

test('contact submit persists valid inquiry with normalized fields', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ContactInquiry = require('../src/models/ContactInquiry');
    const { submitInquiry } = require('../src/controllers/contactController');
    const stamp = Date.now();
    const body = {
      name: `  Oracle Name ${stamp}  `,
      email: `  Oracle-Case-${stamp}@EXAMPLE.com  `,
      phone: '  +91 8888888888  ',
      message: '  Hello, this is a normalized inquiry.  '
    };
    const res = mockRes();
    try {
      await submitInquiry({ body }, res);
      assert.equal(res.statusCode, 201);
      assert.equal(res.body.success, true);
      const row = await ContactInquiry.findOne({ email: `oracle-case-${stamp}@example.com` });
      assert.ok(row, 'the inquiry must actually persist');
      assert.equal(row.name, `Oracle Name ${stamp}`, 'name must be trimmed');
      assert.equal(row.phone, '+91 8888888888', 'phone must be trimmed');
      assert.equal(row.message, 'Hello, this is a normalized inquiry.', 'message must be trimmed');
      assert.equal(row.status, 'new', 'fresh inquiries start unread');
    } finally {
      await ContactInquiry.deleteMany({ email: `oracle-case-${stamp}@example.com` });
    }
  } finally {
    await mongoose.disconnect();
  }
});

test('contact length bounds are enforced exactly at the documented edges', async () => {
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  try {
    const ContactInquiry = require('../src/models/ContactInquiry');
    const { submitInquiry } = require('../src/controllers/contactController');
    const stamp = Date.now();
    const atEdge = {
      name: 'n'.repeat(120),
      email: `edge${stamp}@example.com`,
      phone: '1'.repeat(40),
      message: 'm'.repeat(5000)
    };
    const res = mockRes();
    try {
      await submitInquiry({ body: atEdge }, res);
      assert.equal(res.statusCode, 201, 'inputs exactly at the documented bounds must be accepted');
      const row = await ContactInquiry.findOne({ email: `edge${stamp}@example.com` });
      assert.ok(row, 'edge-length inquiry must persist');
    } finally {
      await ContactInquiry.deleteMany({ email: `edge${stamp}@example.com` });
    }
  } finally {
    await mongoose.disconnect();
  }
});
