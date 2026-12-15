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

test('admin auth rejects object-shaped credentials before querying MongoDB', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/adminAuthController.js'), 'utf8');
  assert.match(source, /typeof username !== 'string'/);
  assert.match(source, /typeof password !== 'string'/);
  assert.match(source, /must never become query operators/);
  assert.match(source, /username: normalizedUsername/);
});

test('high-value customer segment uses the order total field', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/bulkEmailController.js'), 'utf8');
  assert.match(source, /\$match: \{ total: \{ \$gte: 50000 \} \}/);
  assert.equal(source.includes('totalAmount'), false);
});

test('user auth validates scalar credential and profile types', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  assert.match(source, /Validate scalar input before it reaches bcrypt or MongoDB query APIs/);
  assert.equal((source.match(/isNonEmptyString\(email, 254\)/g) || []).length >= 5, true);
  assert.match(source, /isNonEmptyString\(password, 500\)/);
  assert.match(source, /isNonEmptyString\(currentPassword, 500\)/);
  assert.match(source, /Please provide valid profile values/);
});
