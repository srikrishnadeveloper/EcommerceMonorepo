const test = require('node:test');
const assert = require('node:assert/strict');
const pkg = require('../package.json');

// Behavioral tests share one seeded Mongo database and one live server.
// Global invariants (for example customer-activity count deltas) are meaningless
// when another file concurrently creates orders, so the suite must stay serial.
test('backend test runner serializes shared-database behavioral files', () => {
  assert.match(pkg.scripts.test, /--test-concurrency=1/);
});
