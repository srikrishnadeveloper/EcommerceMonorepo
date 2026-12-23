// Pin for the segment-count honesty fix (2026-12-23): guest orders carry
// user:null, and Order.distinct('user', ...) includes that null as an entry —
// the recipient-count preview overcounted by one whenever any guest order
// existed in the window, while the send path could never email a null user.
// Both the count and send queries must exclude null users.
const assert = require('assert');
const { readFileSync } = require('fs');
const { join } = require('path');

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'bulkEmailController.js'), 'utf8');

// every distinct('user') query in this controller must exclude null users.
// (regex can't balance the nested braces — assert on the query shapes directly)
const occurrences = src.split("Order.distinct('user'").length - 1;
assert.ok(occurrences >= 4, `expected at least 4 distinct-user queries, found ${occurrences}`);
const withNullGuard = src.split("user: { $ne: null }").length - 1;
assert.ok(withNullGuard >= occurrences, `only ${withNullGuard} null exclusions for ${occurrences} distinct-user queries`);
console.log(`bulk-email count honesty pin: ${occurrences} queries, ${withNullGuard} null exclusions`);
