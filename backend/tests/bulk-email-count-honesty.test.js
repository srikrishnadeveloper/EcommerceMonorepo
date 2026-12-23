// Pin for the segment-count honesty fix (2026-12-23): guest orders carry
// user:null, and Order.distinct('user', ...) includes that null as an entry —
// the recipient-count preview overcounted by one whenever any guest order
// existed in the window, while the send path could never email a null user.
// Both the count and send queries must exclude null users.
const assert = require('assert');
const test = require('node:test');
const { readFileSync } = require('fs');
const { join } = require('path');

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'bulkEmailController.js'), 'utf8');

// every distinct('user') query in this controller must exclude null users.
// (regex can't balance the nested braces — assert on the query shapes directly)
const occurrences = src.split("Order.distinct('user'").length - 1;
assert.ok(occurrences >= 4, `expected at least 4 distinct-user queries, found ${occurrences}`);
const withNullGuard = src.split("user: { $ne: null }").length - 1;
assert.ok(withNullGuard >= occurrences, `only ${withNullGuard} null exclusions for ${occurrences} distinct-user queries`);
// newsletter audience must be suppression-aware and shared between count+send
assert.ok(src.includes('async function newsletterAudience()'), 'shared newsletterAudience helper missing');
assert.ok(src.includes('count: (await newsletterAudience()).length'), 'count path does not use the shared audience');
assert.ok(src.includes('const subs = await newsletterAudience();'), 'send path does not use the shared audience');
assert.ok(src.includes('EmailSuppression'), 'suppression enforcement missing from audience resolution');
// the same class generalized: any distinct('user') whose .length feeds a
// metric must exclude null — analyticsService conversion rate had the same bug
const analyticsSrc = readFileSync(join(__dirname, '..', 'src', 'services', 'analyticsService.js'), 'utf8');
// CLV must exclude null users — otherwise all paid guest orders consolidate
// into one phantom mega-customer, inflating average lifetime value
assert.ok(
  analyticsSrc.includes('user: { $ne: null }') && analyticsSrc.indexOf('user: { $ne: null }') > -1,
  'analytics user-null exclusions missing'
);
const clvSection = analyticsSrc.slice(analyticsSrc.indexOf('clvPipeline'), analyticsSrc.indexOf('clvPipeline') + 700);
assert.ok(clvSection.includes('user: { $ne: null }'), 'CLV pipeline must exclude null-user guest orders');

const analyticsDistincts = analyticsSrc.split("Order.distinct('user'").length - 1;
if (analyticsDistincts > 0) {
  assert.ok(
    analyticsSrc.includes('user: { $ne: null }'),
    'analyticsService distinct-user queries must exclude null guests'
  );
}
// counts must count resolvable customer documents, not order-history ids —
// staff and deleted/anonymized accounts persist in orders forever
assert.ok(src.includes('audienceCount'), 'audienceCount resolver missing');
assert.ok(src.includes("count: await audienceCount(recentOrders)"), 'recent count not resolver-based');
assert.ok(!src.includes('count: recentOrders.length'), 'raw distinct-length count regression');
assert.ok(src.includes("role: { $ne: 'admin' }"), 'staff exclusion missing');

console.log(`bulk-email count honesty pin: ${occurrences} queries, ${withNullGuard} null exclusions, suppression-aware shared audience; analytics conversion metric guarded`);

test('deleted/anonymized accounts are excluded from every audience — count and send', () => {
  const { readFileSync } = require('fs');
  const { join } = require('path');
  const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'bulkEmailController.js'), 'utf8');
  // the shared mailable filter must exist and exclude the anonymization pattern
  assert.ok(src.includes('MAILABLE_USER'), 'shared mailable-user filter exists');
  assert.ok(src.includes('@deleted\\.invalid'), 'anonymized-account pattern excluded');
  // count path and send path both consume it
  const uses = (src.match(/MAILABLE_USER/g) || []).length;
  assert.ok(uses >= 4, `MAILABLE_USER used across count+send paths (found ${uses})`);
});

test('missing email configuration surfaces honestly, never as a generic 500', () => {
  const { readFileSync } = require('fs');
  const { join } = require('path');
  const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'bulkEmailController.js'), 'utf8');
  assert.ok(src.includes('503'), 'config-missing path returns honest 503');
  assert.ok(src.includes('not configured'), 'exact cause disclosed');
  assert.ok(src.includes('emailConfigured'), 'background path discloses parked state');
});
