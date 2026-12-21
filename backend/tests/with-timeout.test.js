const test = require('node:test');
const assert = require('node:assert/strict');
const { withTimeout, isGatewayTimeout } = require('../src/utils/withTimeout');

test('withTimeout clears its timer after the wrapped promise settles', async () => {
  const originalSetTimeout = global.setTimeout;
  const originalClearTimeout = global.clearTimeout;
  let activeTimers = 0;
  global.setTimeout = (callback, ms, ...args) => {
    activeTimers += 1;
    return originalSetTimeout(callback, ms, ...args);
  };
  global.clearTimeout = (timer) => {
    activeTimers -= 1;
    return originalClearTimeout(timer);
  };
  try {
    assert.equal(await withTimeout(Promise.resolve('settled'), 50, 'probe'), 'settled');
    assert.equal(activeTimers, 0, 'successful settle must clear the timeout timer');
  } finally {
    global.setTimeout = originalSetTimeout;
    global.clearTimeout = originalClearTimeout;
  }
});

test('withTimeout marks timeout rejection as an indeterminate gateway outcome', async () => {
  let neverResolve;
  const pending = new Promise((resolve) => { neverResolve = resolve; });
  const outcome = withTimeout(pending, 5, 'probe');
  await assert.rejects(outcome, (error) => {
    assert.equal(isGatewayTimeout(error), true);
    assert.match(error.message, /probe timed out after 5ms/);
    return true;
  });
  neverResolve('late success');
  await pending;
});
