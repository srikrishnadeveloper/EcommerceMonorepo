const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// Razorpay order creation is an external distributed transaction boundary.
// Razorpay documents deterministic receipt as the order-create idempotency
// key and as a lookup filter. Receipt lookup is still required because the
// duplicate rejection does not include the existing order id; the database
// lease additionally serializes cross-process attempts. A timeout write may
// still have reached the gateway, so retry paths must recover the receipt
// instead of blindly creating again.

const ORDER_ID = '507f1f77bcf86cd799439011';
const USER_ID = '507f1f77bcf86cd799439022';

function loadControllerWithGateway(behavior = {}) {
  const calls = [];
  const lookups = [];
  const sharedGatewayOrder = {
    id: 'order_shared_idempotent',
    amount: 10000,
    currency: 'INR',
    receipt: `order_${ORDER_ID}`,
    status: 'created'
  };
  class FakeRazorpay {
    constructor() {
      this.orders = {
        all: async (payload) => {
          lookups.push(payload);
          if (behavior.lookupItems) return { items: behavior.lookupItems(lookups.length) };
          return { items: [] };
        },
        create: async (payload) => {
          calls.push(payload);
          if (behavior.createError) throw behavior.createError;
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
    return { controller: require('../src/controllers/paymentController.js'), calls, lookups, sharedGatewayOrder };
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

function installOrderMock(order) {
  const Order = require('../src/models/Order');
  const originalFindOne = Order.findOne;
  const originalFindOneAndUpdate = Order.findOneAndUpdate;
  const originalUpdateOne = Order.updateOne;
  const releases = [];
  Order.findOne = () => ({ select: async () => order });
  Order.findOneAndUpdate = async () => order;
  Order.updateOne = async (query, update) => {
    releases.push({ query, update });
    return { acknowledged: true };
  };
  return {
    releases,
    restore() {
      Order.findOne = originalFindOne;
      Order.findOneAndUpdate = originalFindOneAndUpdate;
      Order.updateOne = originalUpdateOne;
    }
  };
}

function makeOrder() {
  return {
    _id: ORDER_ID,
    user: USER_ID,
    total: 100,
    status: 'pending',
    paymentStatus: 'unpaid',
    paymentInfo: undefined,
    inventoryReserved: false,
    saveCount: 0,
    save: async function save() {
      this.saveCount += 1;
      return this;
    }
  };
}

function makeRequest() {
  return {
    body: { orderId: ORDER_ID },
    user: { id: USER_ID }
  };
}

function withGatewayEnv(t) {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_idempotency';
  process.env.RAZORPAY_KEY_SECRET = 'idempotency-secret';
  t.after(() => {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  });
}

test('parallel gateway order creation uses receipt lookup plus lease and never relies on an invented unique_receipt flag', async (t) => {
  withGatewayEnv(t);
  const order = makeOrder();
  const mock = installOrderMock(order);
  t.after(mock.restore);

  const { controller, calls, lookups } = loadControllerWithGateway();
  const first = mockRes();
  const second = mockRes();
  await Promise.all([
    controller.createRazorpayOrder(makeRequest(), first.res),
    controller.createRazorpayOrder(makeRequest(), second.res)
  ]);

  assert.equal(first.out.statusCode, 200);
  assert.equal(second.out.statusCode, 200);
  assert.equal(first.out.body.data.razorpayOrderId, second.out.body.data.razorpayOrderId);
  assert.equal(calls.length, 1, 'the losing local request must reuse the completed paymentInfo instead of creating again');
  assert.equal(calls[0].receipt, `order_${ORDER_ID}`);
  assert.equal(calls[0].unique_receipt, undefined, 'unique_receipt is an invented flag; deterministic receipt is the documented control');
  assert.equal(calls[0].notes.orderId, ORDER_ID);
  assert.ok(lookups.some((payload) => payload.receipt === `order_${ORDER_ID}`), 'receipt lookup must precede create');
  assert.ok(mock.releases.length >= 1, 'distributed creation lease must be released');
});

test('an existing receipt-shaped gateway order is reused instead of duplicated', async (t) => {
  withGatewayEnv(t);
  const order = makeOrder();
  const mock = installOrderMock(order);
  t.after(mock.restore);

  const existing = {
    id: 'order_recovered_before_write',
    amount: 10000,
    currency: 'INR',
    receipt: `order_${ORDER_ID}`,
    status: 'created'
  };
  const { controller, calls } = loadControllerWithGateway({ lookupItems: () => [existing] });
  const response = mockRes();
  await controller.createRazorpayOrder(makeRequest(), response.res);

  assert.equal(response.out.statusCode, 200);
  assert.equal(response.out.body.data.razorpayOrderId, existing.id);
  assert.equal(calls.length, 0, 'pre-write receipt reconciliation must not create a duplicate');
  assert.equal(order.paymentInfo.paymentId, existing.id);
});

test('a timed-out create that reached the gateway is recovered by receipt instead of treated as a clean failure', async (t) => {
  withGatewayEnv(t);
  const order = makeOrder();
  const mock = installOrderMock(order);
  t.after(mock.restore);

  const recovered = {
    id: 'order_recovered_after_timeout',
    amount: 10000,
    currency: 'INR',
    receipt: `order_${ORDER_ID}`,
    status: 'created'
  };
  const timeoutError = new Error('simulated gateway timeout');
  timeoutError.isGatewayTimeout = true;
  const { controller, calls } = loadControllerWithGateway({
    createError: timeoutError,
    lookupItems: (lookupNumber) => lookupNumber === 1 ? [] : [recovered]
  });
  const response = mockRes();
  await controller.createRazorpayOrder(makeRequest(), response.res);

  assert.equal(response.out.statusCode, 200);
  assert.equal(response.out.body.data.razorpayOrderId, recovered.id);
  assert.equal(calls.length, 1, 'the timed-out write is not blindly retried');
  assert.equal(order.paymentInfo.paymentId, recovered.id);
});

test('an unrecovered ambiguous create stays indeterminate and does not save local payment state', async (t) => {
  withGatewayEnv(t);
  const order = makeOrder();
  const mock = installOrderMock(order);
  t.after(mock.restore);

  const timeoutError = new Error('simulated gateway timeout');
  timeoutError.isGatewayTimeout = true;
  const { controller, calls } = loadControllerWithGateway({ createError: timeoutError });
  const response = mockRes();
  await controller.createRazorpayOrder(makeRequest(), response.res);

  assert.equal(response.out.statusCode, 502);
  assert.match(response.out.body.message, /outcome could not be verified/);
  assert.equal(calls.length, 1);
  assert.equal(order.paymentInfo, undefined);
  assert.equal(order.saveCount, 0);
  assert.equal(mock.releases.length, 0, 'ambiguous create must keep the lease as a short fail-closed cooldown');
});



test('a duplicate receipt rejection is reconciled to the existing gateway order instead of failing checkout', async (t) => {
  withGatewayEnv(t);
  const order = makeOrder();
  const mock = installOrderMock(order);
  t.after(mock.restore);

  const recovered = {
    id: 'order_recovered_after_duplicate_receipt',
    amount: 10000,
    currency: 'INR',
    receipt: `order_${ORDER_ID}`,
    status: 'created'
  };
  const duplicateError = new Error('An order with the same receipt value has already been created on this account. receipt is treated as an idempotency key.');
  duplicateError.statusCode = 400;
  duplicateError.error = { description: duplicateError.message };
  const { controller, calls } = loadControllerWithGateway({
    createError: duplicateError,
    lookupItems: (lookupNumber) => lookupNumber === 1 ? [] : [recovered]
  });
  const response = mockRes();
  await controller.createRazorpayOrder(makeRequest(), response.res);

  assert.equal(response.out.statusCode, 200);
  assert.equal(response.out.body.data.razorpayOrderId, recovered.id);
  assert.equal(calls.length, 1, 'the documented receipt idempotency rejection must not trigger another write');
  assert.equal(order.paymentInfo.paymentId, recovered.id);
});

test('database: concurrent Razorpay creation-lock claims produce exactly one winner', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const Order = require('../src/models/Order');
    const suffix = Date.now().toString(36);
    const order = await Order.create({
      guestEmail: `razorlock${suffix}@test.local`, guestName: 'Lock',
      items: [{ product: new mongoose.Types.ObjectId(), name: 'x', price: 1, quantity: 1, itemTotal: 1 }],
      subtotal: 1, shipping: 0, total: 100,
      shippingAddress: { fullName: 'R', addressLine1: 'x', city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'unpaid', status: 'pending',
      timeline: [],
    });

    const lease = new Date(Date.now() + 2 * 60 * 1000);
    const fire = () => Order.findOneAndUpdate(
      {
        _id: order._id,
        $or: [
          { razorpayOrderLockUntil: { $exists: false } },
          { razorpayOrderLockUntil: null },
          { razorpayOrderLockUntil: { $lt: new Date() } },
        ],
      },
      { $set: { razorpayOrderLockUntil: lease } }
    );
    const results = await Promise.all(Array.from({ length: 10 }, fire));
    assert.equal(results.filter(Boolean).length, 1, 'exactly one concurrent creation claim may win');

    await Order.updateOne({ _id: order._id }, { $set: { razorpayOrderLockUntil: new Date(Date.now() - 1000) } });
    assert.ok(await fire(), 'expired creation lease must be re-claimable');
    await Order.deleteOne({ _id: order._id });
  } finally {
    await mongoose.disconnect();
  }
});

test('source keeps receipt reconciliation and distributed lease on the exact create-order boundary', () => {
  const { readFileSync } = require('node:fs');
  const { join } = require('node:path');
  const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentController.js'), 'utf8');
  assert.match(src, /razorpayClient\.orders\.all\(\{ receipt, count: 10 \}\)/, 'receipt lookup must use Razorpay order filtering');
  assert.match(src, /razorpayOrderLockUntil/, 'cross-process creation lease is required');
  assert.match(src, /receipt: razorpayReceiptForOrder\(order\)/, 'receipt remains deterministic per customer order');
  assert.doesNotMatch(src, /unique_receipt/, 'unique_receipt is not a documented Razorpay order-create idempotency control');
});
