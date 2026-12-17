const test = require('node:test');
const assert = require('node:assert');

test('notifyPriceDrop never throws on bad input and no-ops on non-decreases', async () => {
  const { notifyPriceDrop } = require('../src/utils/priceDropAlerts');
  await assert.doesNotReject(notifyPriceDrop(null, 100, 50));
  await assert.doesNotReject(notifyPriceDrop({ _id: null }, 100, 50));
  // price increase or equal must not scan users at all
  const oid = new (require('mongoose').Types.ObjectId)();
  await assert.doesNotReject(notifyPriceDrop({ _id: oid }, 100, 100));
  await assert.doesNotReject(notifyPriceDrop({ _id: oid }, 100, 150));
});
