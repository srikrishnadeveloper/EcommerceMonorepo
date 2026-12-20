const test = require('node:test');
const assert = require('node:assert/strict');

// Payment-method honesty pin: advertising card/UPI/netbanking rails when no
// Razorpay keys are configured sends customers into a checkout that can only
// fail at initiation. /api/payments/methods must reflect configuration exactly.

const load = () => {
  delete require.cache[require.resolve('../src/controllers/paymentController.js')];
  return require('../src/controllers/paymentController.js');
};

const mockRes = () => {
  const out = { statusCode: 200, body: null };
  return {
    res: {
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; },
    },
    out,
  };
};

test('rails report disabled when Razorpay keys are absent', async () => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  delete process.env.RAZORPAY_KEY_ID;
  delete process.env.RAZORPAY_KEY_SECRET;
  try {
    const { getPaymentMethods } = load();
    const { res, out } = mockRes();
    await getPaymentMethods({}, res);
    const methods = out.body.data || out.body.methods || [];
    assert.ok(methods.length > 0, 'methods list renders');
    for (const m of methods.filter((x) => ['razorpay', 'card', 'upi', 'net_banking', 'wallet'].includes(x.id))) {
      assert.equal(m.enabled, false, `${m.id} must report disabled without keys`);
    }
  } finally {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret;
  }
});

test('rails report enabled when Razorpay keys are present', async () => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_pinkeys';
  process.env.RAZORPAY_KEY_SECRET = 'pin-secret';
  try {
    const { getPaymentMethods } = load();
    const { res, out } = mockRes();
    await getPaymentMethods({}, res);
    const methods = out.body.data || out.body.methods || [];
    const card = methods.find((x) => x.id === 'card');
    assert.equal(card.enabled, true, 'card rail must report enabled with keys configured');
  } finally {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  }
});

test('dummy payment endpoints stay gated off by default', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const src = readFileSync(join(__dirname, '..', 'src', 'routes', 'paymentRoutes.js'), 'utf8');
  assert.match(src, /requireDummyPaymentsEnabled/, 'gate exists');
  assert.match(src, /router\.post\('\/initiate', protect, requireDummyPaymentsEnabled/, 'initiate gated');
  assert.match(src, /router\.post\('\/process', protect, requireDummyPaymentsEnabled/, 'process gated');
});
