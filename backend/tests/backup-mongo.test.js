const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const {
  COLLECTIONS,
  scrubBackupDocument,
  collectionErrors,
  backupExitCode,
} = require('../scripts/backup-mongo');

test('backup collection contract includes durable catalog images', () => {
  assert.equal(COLLECTIONS.includes('images'), true, 'Mongo-backed catalog images are durable business assets and must enter disaster-recovery exports');
  assert.deepEqual(COLLECTIONS, [...new Set(COLLECTIONS)], 'collection contract must not duplicate collections');
});

test('backup scrub removes every credential and OTP field while preserving business data', () => {
  const source = {
    _id: 'user-1',
    email: 'customer@example.com',
    password: 'hash',
    passwordConfirm: 'plaintext-confirm',
    guestAccessTokenHash: 'hash',
    passwordResetToken: 'hash',
    passwordResetExpires: new Date(0),
    otp: 'hash',
    verificationOTP: 'hash',
    verificationOTPExpires: new Date(0),
    cart: [{ product: 'product-1', quantity: 2 }],
  };

  const scrubbed = scrubBackupDocument(source);

  for (const field of [
    'password',
    'passwordConfirm',
    'guestAccessTokenHash',
    'passwordResetToken',
    'passwordResetExpires',
    'otp',
    'verificationOTP',
    'verificationOTPExpires',
  ]) {
    assert.equal(Object.hasOwn(scrubbed, field), false, `${field} must not enter backups`);
  }
  assert.equal(scrubbed.email, source.email);
  assert.deepEqual(scrubbed.cart, source.cart);
  assert.equal(source.password, 'hash', 'scrubbing must not mutate the source document');
});


test('backup scrub recursively removes credential-shaped keys without corrupting BSON values', () => {
  const objectId = new (require('bson').ObjectId)();
  const createdAt = new Date('2026-01-02T03:04:05.000Z');
  const source = {
    _id: objectId,
    createdAt,
    passwordChangedAt: createdAt,
    security: {
      passwordResetToken: 'nested-reset',
      apiKey: 'nested-api-key',
      normalSetting: 'keep-me',
      nested: {
        clientSecret: 'nested-client-secret',
        refreshToken: 'nested-refresh-token',
        safe: ['keep-array-entry'],
      },
    },
    integrations: {
      sendgridApiKey: 'sendgrid-key',
      publicToken: 'token-value',
      normalSetting: 'keep-me-too',
    },
  };

  const scrubbed = scrubBackupDocument(source);

  assert.equal(scrubbed._id, objectId, 'ObjectId instances must survive by reference/type');
  assert.equal(scrubbed.createdAt, createdAt, 'Date instances must survive by reference/type');
  assert.equal(scrubbed.passwordChangedAt, createdAt, 'passwordChangedAt is security metadata, not credential material');
  assert.equal(scrubbed.security.normalSetting, 'keep-me');
  assert.equal(scrubbed.integrations.normalSetting, 'keep-me-too');
  assert.deepEqual(scrubbed.security.nested, { safe: ['keep-array-entry'] });
  for (const container of [scrubbed.security, scrubbed.security.nested, scrubbed.integrations]) {
    assert.deepEqual(Object.keys(container).filter((key) => /password|secret|token|api[_-]?key/i.test(key)), []);
  }
  assert.equal(source.security.passwordResetToken, 'nested-reset', 'recursive scrubbing must not mutate the source document');
});

test('restore refuses partial backup manifests before writing', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'scripts', 'restore-mongo.js'), 'utf8');
  assert.match(source, /refusing incomplete backup manifest/);
  assert.ok(source.indexOf('refusing incomplete backup manifest') < source.indexOf('mongoose.connect'), 'incomplete-manifest refusal must precede any database write path');
});

test('collection export errors make the backup exit nonzero', () => {
  const manifest = {
    collections: {
      orders: 12,
      users: 'error: network timeout',
    },
  };

  assert.deepEqual(collectionErrors(manifest.collections), ['users (error: network timeout)']);
  assert.equal(backupExitCode(manifest), 1);
  assert.equal(backupExitCode({ collections: { orders: 12, users: 4 } }), 0);
});

test('backend ignore rules are plain UTF-8 and protect local secret files', () => {
  const ignorePath = path.join(__dirname, '..', '.gitignore');
  const bytes = fs.readFileSync(ignorePath);
  assert.equal(bytes.includes(0), false, '.gitignore must not be UTF-16/null-byte encoded');
  const text = bytes.toString('utf8');
  assert.match(text, /^config\.env$/m);
  assert.match(text, /^\.env$/m);
  assert.doesNotMatch(text, /^package-lock\.json$/m, 'tracked lockfiles must not be ignore rules');
});
