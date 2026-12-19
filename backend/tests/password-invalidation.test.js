const test = require('node:test');
const assert = require('node:assert');

// Regression pin for the dead-session-invalidation bug found 2026-12-19:
// passwordChangedAt was declared in the schema and consulted by the auth
// middleware but NEVER SET anywhere — every password change/reset left all
// previously issued sessions valid, so the account-recovery flow could not
// actually recover an account from whoever held a stolen token.
test('password mutation stamps passwordChangedAt and invalidates earlier sessions', async () => {
  if (!process.env.DATABASE) return; // harness-only behavioral check
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const User = require('../src/models/User');

  const email = `pwtest-${Date.now()}@test.local`;
  const user = await User.create({
    name: 'Pw Tester', email, password: 'Initial@12345',
    passwordConfirm: 'Initial@12345', emailVerified: true
  });
  try {
    assert.strictEqual(user.passwordChangedAt, undefined, 'creation does not stamp (isNew guard)');

    // simulate the iat ordering of reality: token issued, THEN password changed
    const fakeIat = Math.floor(Date.now() / 1000) - 2; // token "issued" 2s ago
    user.password = 'Rotated@12345';
    user.passwordConfirm = 'Rotated@12345';
    await user.save();

    const reloaded = await User.findOne({ email });
    assert.ok(reloaded.passwordChangedAt instanceof Date, 'mutation stamps passwordChangedAt');
    assert.ok(
      reloaded.changedPasswordAfter(fakeIat),
      'a session issued before the change is invalidated'
    );
    assert.ok(
      !reloaded.changedPasswordAfter(Math.floor(Date.now() / 1000) + 60),
      'a session issued after the change stays valid'
    );

    // unrelated saves must NOT bump the stamp (would spuriously kill sessions) —
    // and must be POSSIBLE at all: the pre-fix schema marked the transient
    // passwordConfirm required, so this exact save threw 'Please confirm your
    // password' even though no password was involved (verified 2026-12-19).
    const stamp = reloaded.passwordChangedAt.getTime();
    reloaded.name = 'Pw Tester Renamed';
    await reloaded.save();
    const again = await User.findOne({ email });
    assert.strictEqual(again.passwordChangedAt.getTime(), stamp, 'non-password save leaves the stamp untouched');
    assert.strictEqual(again.name, 'Pw Tester Renamed', 'unrelated user mutations persist');
  } finally {
    await User.deleteOne({ email });
    await mongoose.disconnect();
  }
});

test('reset tokens are stored hashed and expire', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const User = require('../src/models/User');

  const email = `pwreset-${Date.now()}@test.local`;
  const user = await User.create({
    name: 'Reset Tester', email, password: 'Initial@12345',
    passwordConfirm: 'Initial@12345', emailVerified: true
  });
  try {
    const raw = user.createPasswordResetToken();
    await user.save({ validateBeforeSave: false });
    const reloaded = await User.findOne({ email });
    assert.notStrictEqual(reloaded.passwordResetToken, raw, 'database never holds the raw token');
    assert.strictEqual(reloaded.passwordResetToken.length, 64, 'sha256 hex stored');
    assert.ok(reloaded.passwordResetExpires.getTime() > Date.now(), 'expiry in the future');
    assert.ok(
      reloaded.passwordResetExpires.getTime() <= Date.now() + 10 * 60 * 1000 + 1000,
      'expiry within the documented 10-minute window'
    );
  } finally {
    await User.deleteOne({ email });
    await mongoose.disconnect();
  }
});
