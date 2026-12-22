// Account deletion (DPDP erasure) behavioral pins. Born 2026-12-23 with the
// feature itself — the erasure semantics are exactly the kind of thing that
// can silently regress: an anonymization that stops wiping, sessions that
// survive, or a password gate that quietly lets anything through.
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-with-at-least-32-characters!!';

const EMAIL = 'deletion-pin@test.local';
const PASSWORD = 'DeletionPin@12345';
let userId;
let userToken;

function base() {
  return (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
}

before(async () => {
  if (!process.env.DATABASE) return;
  await mongoose.connect(process.env.DATABASE);
  const User = require('../src/models/User');
  await User.deleteMany({ email: EMAIL });
  // Direct fixture — signup requires OTP verification which is out of scope
  // here; the deletion endpoint only cares that a password account exists.
  const bcrypt = require('bcryptjs');
  const u = await User.create({
    name: 'Deletion Pin',
    email: EMAIL,
    password: PASSWORD,
    passwordConfirm: PASSWORD,
    phone: '+919876543210',
    addresses: [{ fullName: 'D Pin', phone: '9876543210', addressLine1: '1 St', city: 'C', state: 'TN', postalCode: '600001', country: 'India' }],
    role: 'user'
  });
  userId = u._id.toString();
  void bcrypt; // hashing happens in the model pre-save hook
  // Sign in through the real API for a real session token.
  const login = await fetch(`${base()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });
  userToken = (await login.json()).token;
  assert.ok(userToken, 'fixture login must yield a token');
});

after(async () => {
  if (!process.env.DATABASE) return;
  const User = require('../src/models/User');
  await User.deleteMany({ email: { $in: [EMAIL, `deleted-${userId}@deleted.invalid`] } });
  await mongoose.disconnect();
});

test('a wrong password is refused with an exact error and deletes nothing', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/auth/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({ currentPassword: 'wrong-password' })
  });
  assert.strictEqual(res.status, 401);
  const User = require('../src/models/User');
  const u = await User.findOne({ email: EMAIL });
  assert.ok(u, 'account must survive a wrong-password attempt');
});

test('correct password anonymizes everything identifying', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/auth/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${userToken}` },
    body: JSON.stringify({ currentPassword: PASSWORD })
  });
  assert.strictEqual(res.status, 200);
  const User = require('../src/models/User');
  const u = await User.findById(userId);
  assert.strictEqual(u.name, 'Deleted user');
  assert.strictEqual(u.email, `deleted-${userId}@deleted.invalid`);
  assert.strictEqual(u.addresses.length, 0, 'addresses must be wiped');
  assert.strictEqual(u.cart.length, 0, 'cart must be wiped');
  assert.strictEqual(u.wishlist.length, 0, 'wishlist must be wiped');
  assert.ok(!u.phone, 'phone must be wiped');
});

test('the deleting session is dead immediately after deletion', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/auth/me`, { headers: { Authorization: `Bearer ${userToken}` } });
  assert.strictEqual(res.status, 401, 'the token that performed the deletion must not survive it');
});

test('the original credentials can never sign in again', async () => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base()}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: EMAIL, password: PASSWORD })
  });
  assert.strictEqual(res.status, 401);
});
