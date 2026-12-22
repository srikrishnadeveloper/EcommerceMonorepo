// Password validation errors must tell the user WHY a rejection happened.
// Born 2026-12-23 when the browser-driven verification lane found weak new
// passwords rejected with the generic "Please provide valid password values"
// — a user whose password was too short had no way to learn that. The length
// check now carries its own specific message; this pins the honesty.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-with-at-least-32-characters!!';

const TEST_EMAIL = 'pw-honesty@test.local';
const ORIGINAL_PASS = 'OriginalPass123!';

before(async () => {
  if (!process.env.DATABASE) return;
  await mongoose.connect(process.env.DATABASE);
  const User = require('../src/models/User');
  await User.deleteMany({ email: TEST_EMAIL });
  await User.create({
    name: 'PW Honesty Test',
    email: TEST_EMAIL,
    password: ORIGINAL_PASS,
    passwordConfirm: ORIGINAL_PASS
  });
});

after(async () => {
  if (!process.env.DATABASE) return;
  const User = require('../src/models/User');
  await User.deleteMany({ email: TEST_EMAIL });
  await mongoose.disconnect();
});

async function login() {
  const base = (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
  const res = await fetch(`${base}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: TEST_EMAIL, password: ORIGINAL_PASS })
  });
  assert.strictEqual(res.status, 200, 'test fixture login should succeed');
  return (await res.json()).token;
}

async function updatePassword(token, currentPassword, newPassword) {
  const base = (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
  const res = await fetch(`${base}/auth/updatePassword`, {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ currentPassword, newPassword, newPasswordConfirm: newPassword })
  });
  return { status: res.status, body: await res.json() };
}

test('weak new password rejection names the length requirement exactly', async () => {
  if (!process.env.DATABASE) return;
  const token = await login();
  const { status, body } = await updatePassword(token, ORIGINAL_PASS, 'abc');
  assert.strictEqual(status, 400);
  assert.strictEqual(body.message, 'New password must be at least 8 characters long',
    'a too-short password must be rejected with the specific reason, not a generic validation error');
});

test('wrong current password rejection stays specific', async () => {
  if (!process.env.DATABASE) return;
  const token = await login();
  const { status, body } = await updatePassword(token, 'WrongPass999!', 'NewValidPass123!');
  assert.strictEqual(status, 401);
  assert.strictEqual(body.message, 'Your current password is incorrect');
});

test('missing password fields rejection stays generic but honest', async () => {
  if (!process.env.DATABASE) return;
  const token = await login();
  const { status, body } = await updatePassword(token, '', 'NewValidPass123!');
  assert.strictEqual(status, 400);
  assert.strictEqual(body.message, 'Please provide valid password values');
});
