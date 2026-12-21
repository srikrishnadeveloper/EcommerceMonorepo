const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

// A client-side timeout on a refund write is not evidence that the refund did
// not happen. The gateway write may still reach Razorpay, so the retry boundary
// must look up the deterministic refund-attempt note before issuing another
// money-moving write. Razorpay documents refund `receipt` as the payment-scoped idempotency key, so the write must carry that receipt as well as the internal recovery note.

const ORDER_ID = '507f1f77bcf86cd799439033';
const ADMIN_ID = '507f1f77bcf86cd799439044';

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

function loadAdminController(gatewayBehavior) {
  const refundWrites = [];
  const refundLookups = [];
  let writtenRefund = null;
  class FakeRazorpay {
    constructor() {
      this.payments = {
        refund: async (paymentId, payload) => {
          refundWrites.push({ paymentId, payload });
          if (gatewayBehavior.writeReachesGateway) {
            writtenRefund = {
              id: 'rfnd_recovered_after_timeout',
              amount: payload.amount,
              notes: payload.notes,
              receipt: payload.receipt,
              payment_id: paymentId
            };
          }
          if (gatewayBehavior.writeError) throw gatewayBehavior.writeError;
          return {
            id: 'rfnd_immediate',
            amount: payload.amount,
            notes: payload.notes,
            receipt: payload.receipt,
            payment_id: paymentId
          };
        }
      };
      this.refunds = {
        all: async (query) => {
          refundLookups.push(query);
          if (writtenRefund) return { items: [writtenRefund] };
          return { items: [] };
        }
      };
    }
  }

  const originalLoad = Module._load;
  Module._load = function patchedLoad(request, parent, isMain) {
    if (request === 'razorpay') return FakeRazorpay;
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    delete require.cache[require.resolve('../src/controllers/adminOrderController.js')];
    return { controller: require('../src/controllers/adminOrderController.js'), refundWrites, refundLookups };
  } finally {
    Module._load = originalLoad;
  }
}

function installRefundOrderMock(t, order) {
  const Order = require('../src/models/Order');
  const originalFindById = Order.findById;
  const originalFindOneAndUpdate = Order.findOneAndUpdate;
  const originalUpdateOne = Order.updateOne;
  Order.findById = () => ({ populate: async () => order });
  Order.findOneAndUpdate = async () => order;
  Order.updateOneCalls = [];
  Order.updateOne = async (...args) => {
    Order.updateOneCalls.push(args);
    return { acknowledged: true };
  };
  t.after(() => {
    Order.findById = originalFindById;
    Order.findOneAndUpdate = originalFindOneAndUpdate;
    Order.updateOne = originalUpdateOne;
  });
}

function makeRefundOrder() {
  return {
    _id: ORDER_ID,
    total: 100,
    status: 'delivered',
    paymentStatus: 'paid',
    paymentInfo: { method: 'razorpay', paymentId: 'pay_refund_boundary' },
    refundInfo: undefined,
    paymentReconciliation: undefined,
    cancellation: undefined,
    timeline: [],
    saveCount: 0,
    save: async function save() {
      this.saveCount += 1;
      return this;
    }
  };
}

function refundRequest() {
  return {
    params: { id: ORDER_ID },
    body: { amount: 60, reason: 'timeout reconciliation probe', refundMethod: 'original_payment' },
    admin: { username: 'refund-admin', id: ADMIN_ID }
  };
}

test('a timed-out refund write that reached Razorpay is recovered and recorded once', async (t) => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_refund';
  process.env.RAZORPAY_KEY_SECRET = 'refund-secret';
  t.after(() => {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  });

  const order = makeRefundOrder();
  installRefundOrderMock(t, order);
  const timeoutError = new Error('simulated refund timeout');
  timeoutError.isGatewayTimeout = true;
  const { controller, refundWrites, refundLookups } = loadAdminController({
    writeError: timeoutError,
    writeReachesGateway: true
  });
  const response = mockRes();

  await controller.processRefund(refundRequest(), response.res);

  assert.equal(response.out.statusCode, 200);
  assert.equal(response.out.body.data.refund.reference, 'rfnd_recovered_after_timeout');
  assert.equal(refundWrites.length, 1, 'the ambiguous write must not be blindly retried');
  assert.ok(refundLookups.length >= 2, 'refund attempt lookup must happen before write and during recovery');
  assert.equal(refundWrites[0].payload.notes.orderId, ORDER_ID);
  assert.match(refundWrites[0].payload.notes.refundAttempt, /^[a-f0-9]{24}$/);
  assert.equal(refundWrites[0].payload.receipt, `refund_${refundWrites[0].payload.notes.refundAttempt}`);
  assert.ok(refundWrites[0].payload.receipt.length <= 40);
  assert.equal(order.refundInfo.totalRefundedAmount, 60);
  assert.equal(order.refundInfo.gatewayRefundId, 'rfnd_recovered_after_timeout');
  assert.equal(order.saveCount, 1);
});

test('an unrecovered ambiguous refund stays indeterminate and does not mutate the refund ledger', async (t) => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_refund';
  process.env.RAZORPAY_KEY_SECRET = 'refund-secret';
  t.after(() => {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  });

  const order = makeRefundOrder();
  installRefundOrderMock(t, order);
  const timeoutError = new Error('simulated refund timeout');
  timeoutError.isGatewayTimeout = true;
  const { controller, refundWrites } = loadAdminController({
    writeError: timeoutError,
    writeReachesGateway: false
  });
  const response = mockRes();

  await controller.processRefund(refundRequest(), response.res);

  assert.equal(response.out.statusCode, 502);
  assert.match(response.out.body.message, /outcome could not be verified/);
  assert.equal(refundWrites.length, 1);
  assert.equal(order.refundInfo, undefined);
  assert.equal(order.saveCount, 0);
  assert.equal(require('../src/models/Order').updateOneCalls.length, 0, 'ambiguous refund must keep the lease as a short fail-closed cooldown');
});

test('a duplicate receipt rejection is reconciled to the existing gateway refund instead of a second write', async (t) => {
  const savedId = process.env.RAZORPAY_KEY_ID;
  const savedSecret = process.env.RAZORPAY_KEY_SECRET;
  process.env.RAZORPAY_KEY_ID = 'rzp_test_refund';
  process.env.RAZORPAY_KEY_SECRET = 'refund-secret';
  t.after(() => {
    if (savedId) process.env.RAZORPAY_KEY_ID = savedId; else delete process.env.RAZORPAY_KEY_ID;
    if (savedSecret) process.env.RAZORPAY_KEY_SECRET = savedSecret; else delete process.env.RAZORPAY_KEY_SECRET;
  });

  const order = makeRefundOrder();
  installRefundOrderMock(t, order);
  const duplicateError = new Error('Duplicate receipt found for this refund request');
  duplicateError.statusCode = 400;
  duplicateError.error = { description: 'The value passed in the receipt parameter has already been used for an earlier refund on the same payment. receipt is treated as an idempotency key.' };
  const { controller, refundWrites } = loadAdminController({
    writeError: duplicateError,
    writeReachesGateway: true
  });
  const response = mockRes();

  await controller.processRefund(refundRequest(), response.res);

  assert.equal(response.out.statusCode, 200);
  assert.equal(response.out.body.data.refund.reference, 'rfnd_recovered_after_timeout');
  assert.equal(refundWrites.length, 1, 'the idempotent receipt must be reconciled without another write');
  assert.equal(order.refundInfo.totalRefundedAmount, 60);
});

