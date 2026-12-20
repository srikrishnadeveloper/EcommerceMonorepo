const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// Razorpay order creation is an external distributed transaction boundary.
// The deterministic receipt already identifies the customer order, but without
// unique_receipt a timeout/rolling-deploy duplicate can create a second gateway
// order. Razorpay documents unique_receipt:true as the control that makes the
// retried create return the same order instead of a duplicate.

const ORDER_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439022';

function loadControllerWithGateway() {
  const calls = [];
  const sharedGatewayOrder = {
    id: 'order_shared_idempotent',
    amount: 10000,
    currency: 'INR',
    status: 'created'
  };
  class FakeRazorpay {
    constructor() {
      this.orders = {
        create: async (payload) => {
          calls.push(payload);
          return { ...sharedGatewayOrder, receipt: payload.receipt };
        },
        fetch: async (id) => ({ ...sharedGatewayOrder, id })
      };
      this.payments = {
        fetch: async () => ({}),
        capture: async () => ({})
      };
    }
  }

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'razorpay') return FakeRazorpay;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../src/controllers/paymentController.js')];
    return { controller: require('../src/controllers/paymentController.js'), calls };
  } finally {
    Module._load = originalLoad;
  }
}

function mockRes() {
  const out = { statusCode: 200, body: null };
  return {
    res: {
      status(code) { out.statusCode = code; return this; },
      json(payload) { out.body = payload; return this; }
    },
    out
  };
}

test('gateway order creation passes deterministic receipt with Razorpay unique_receipt idempotency', async () => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_idempotency';
  process.env.RAZORPAY_KEY_SECRET = 'idempotency-secret';

  const Order = require('../src/models/Order');
  const originalFindOne = Order.findOne;
  const savedPaymentInfos = [];
  const order = {
    _id: ORDER_ID,
    user: USER_ID,
    total: 100,
    status: 'pending',
    paymentStatus: 'unpaid',
    paymentInfo: undefined,
    inventoryReserved: false,
    save: async function save() {
      savedPaymentInfos.push(JSON.parse(JSON.stringify(this.paymentInfo)));
      return this;
    }
  };
  Order.findOne = () => ({ select: async () => order });

  try {
    const { controller, calls } = loadControllerWithGateway();
    const makeRequest = () => ({
      body: { orderId: ORDER_ID },
      user: { id: USER_ID }
    });
    const first = mockRes();
    const second = mockRes();
    await Promise.all([
      controller.createRazorpayOrder(makeRequest(), first.res),
      controller.createRazorpayOrder(makeRequest(), second.res)
    ]);

    assert.equal(first.out.statusCode, 200);
    assert.equal(second.out.statusCode, 200);
    assert.equal(first.out.body.data.razorpayOrderId, second.out.body.data.razorpayOrderId);
    assert.ok(calls.length >= 1, 'mock gateway create must be exercised');
    for (const payload of calls) {
      assert.equal(payload.receipt, `order_${ORDER_ID}`);
      assert.ok(payload.receipt.length <= 40, 'receipt must fit Razorpay 40-character contract');
      assert.equal(payload.unique_receipt, true, 'Razorpay idempotency control is required for cross-process retries');
      assert.equal(payload.notes.orderId, ORDER_ID);
    }
    assert.ok(savedPaymentInfos.every((info) => info.paymentId === 'order_shared_idempotent'));
  } finally {
    Order.findOne = originalFindOne;
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  }
});

test('source keeps gateway idempotency on the exact create-order boundary', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentController.js'), 'utf8');
  const createIndex = src.indexOf('razorpayClient.orders.create');
  assert.ok(createIndex >= 0, 'create boundary exists');
  const payload = src.slice(createIndex, createIndex + 700);
  assert.match(payload, /receipt:\s*`order_\$\{order\._id\}`/, 'receipt remains deterministic per customer order');
  assert.match(payload, /unique_receipt:\s*true/, 'unique_receipt must be passed to Razorpay');
});
