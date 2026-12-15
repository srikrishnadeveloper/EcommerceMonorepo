const test = require('node:test');
const assert = require('node:assert/strict');
const escapeRegExp = require('../src/utils/escapeRegExp');
const {
  generateGuestAccessToken,
  hashGuestAccessToken,
  isPlausibleGuestAccessToken,
  guestAccessTokenMatches,
} = require('../src/utils/guestAccess');

test('escapeRegExp escapes regex metacharacters', () => {
  assert.equal(escapeRegExp('a+b?^${x}()[]\\'), 'a\\+b\\?\\^\\$\\{x\\}\\(\\)\\[\\]\\\\');
});

test('guest access tokens are random, plausible, and only the hash is comparable', () => {
  const first = generateGuestAccessToken();
  const second = generateGuestAccessToken();
  assert.notEqual(first, second);
  assert.equal(isPlausibleGuestAccessToken(first), true);
  assert.equal(isPlausibleGuestAccessToken('short'), false);
  const order = { guestAccessTokenHash: hashGuestAccessToken(first) };
  assert.equal(guestAccessTokenMatches(order, first), true);
  assert.equal(guestAccessTokenMatches(order, second), false);
  assert.equal(guestAccessTokenMatches({}, first), false);
});
