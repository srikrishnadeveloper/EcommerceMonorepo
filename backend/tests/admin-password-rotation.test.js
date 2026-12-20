// Password rotation must invalidate every pre-rotation session — the
// incident response to a leaked credential depends on it. Born 2026-12-20
// when the publicly-committed superadmin credential turned out to be
// impossible to rotate through any product surface (no endpoint existed).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-with-at-least-32-characters!!';

let app;
let server;
let base;
const ADMIN_USER = 'rotation-test-admin';
const ORIGINAL_PASS = 'OriginalPass123!';

before(async () => {
  // Same skip convention as every live pin in this suite: the early CI
  // unit-test run has neither server nor DATABASE env — only the late
  // fixture-seeded run executes these. Hard failure there, not a silent pass.
  if (!process.env.DATABASE) return;
  await mongoose.connect(process.env.DATABASE);
  const Admin = require('../src/models/Admin');
  await Admin.deleteMany({ username: ADMIN_USER });
  await Admin.create({
    username: ADMIN_USER,
    password: ORIGINAL_PASS,
    passwordConfirm: ORIGINAL_PASS,
    name: 'Rotation Test',
    email: 'rotation@test.local',
    priority: 1,
    isActive: true
  });
  base = (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
});

after(async () => {
  if (!process.env.DATABASE) return;
  const Admin = require('../src/models/Admin');
  await Admin.deleteMany({ username: ADMIN_USER });
  await mongoose.disconnect();
});

async function login(password) {
  const res = await fetch(`${base}/admin-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: ADMIN_USER, password })
  });
  return res;
}

test('rotation invalidates pre-rotation tokens and admits the new password', async (t) => {
  if (!process.env.DATABASE) return;
  // 1. login with original password
  const loginRes = await login(ORIGINAL_PASS);
  assert.strictEqual(loginRes.status, 200, 'original login should succeed');
  const { token: oldToken } = await loginRes.json();
  assert.ok(oldToken);

  // 2. old token works before rotation
  const meBefore = await fetch(`${base}/admin-auth/me`, {
    headers: { Authorization: `Bearer ${oldToken}` }
  });
  assert.strictEqual(meBefore.status, 200, 'token valid before rotation');

  // 3. wrong current password is refused
  const wrongRes = await fetch(`${base}/admin-auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oldToken}` },
    body: JSON.stringify({ currentPassword: 'wrong-password', newPassword: 'NewPass456!xyzzy' })
  });
  assert.strictEqual(wrongRes.status, 401, 'wrong current password must be refused');

  // 4. weak new password is refused
  const weakRes = await fetch(`${base}/admin-auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oldToken}` },
    body: JSON.stringify({ currentPassword: ORIGINAL_PASS, newPassword: 'short' })
  });
  assert.strictEqual(weakRes.status, 400, 'weak password must be refused');

  // 5. rotate for real
  const rotateRes = await fetch(`${base}/admin-auth/change-password`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${oldToken}` },
    body: JSON.stringify({ currentPassword: ORIGINAL_PASS, newPassword: 'NewPass456!xyzzy' })
  });
  assert.strictEqual(rotateRes.status, 200, 'rotation should succeed');
  const { token: newToken } = await rotateRes.json();
  assert.ok(newToken, 'rotation issues a fresh token');

  // 6. THE security-critical pin: the pre-rotation token is now dead
  const meAfter = await fetch(`${base}/admin-auth/me`, {
    headers: { Authorization: `Bearer ${oldToken}` }
  });
  assert.strictEqual(meAfter.status, 401, 'pre-rotation token must die immediately');

  // 7. the fresh token works
  const meNew = await fetch(`${base}/admin-auth/me`, {
    headers: { Authorization: `Bearer ${newToken}` }
  });
  assert.strictEqual(meNew.status, 200, 'fresh token works');

  // 8. old password no longer logs in; new one does
  const oldLogin = await login(ORIGINAL_PASS);
  assert.strictEqual(oldLogin.status, 401, 'old password must be dead');
  const newLogin = await login('NewPass456!xyzzy');
  assert.strictEqual(newLogin.status, 200, 'new password must log in');
});
