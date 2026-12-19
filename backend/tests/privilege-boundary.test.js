const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// Privilege-escalation boundary, browser-verified live 2026-12-19: a customer
// token gets 401 on every admin endpoint, and updateMe silently drops
// role/isAdmin fields instead of honoring them (mass-assignment). These pins
// lock the structural properties that make the boundary hold.

const authController = fs.readFileSync(path.resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
const authRoutes = fs.readFileSync(path.resolve(__dirname, '../src/routes/authRoutes.js'), 'utf8');

test('updateMe whitelists exactly name and email — nothing else can be mass-assigned', () => {
  // the destructure at the top of updateMe is the trust boundary: any field
  // added there becomes user-writable. role/isAdmin/emailVerified must never appear.
  const match = authController.match(/const updateMe = async \(req, res\) => \{[\s\S]{0,400}?const \{([^}]+)\} = req\.body/);
  assert.ok(match, 'updateMe destructuring pattern not found — controller shape changed, re-verify manually');
  const fields = match[1].split(',').map((f) => f.trim()).filter(Boolean);
  assert.deepEqual(fields.sort(), ['email', 'name']);
});

test('the updateMe write path builds the update object field-by-field, never spreads req.body', () => {
  const bodyStart = authController.indexOf('const updateMe');
  const bodyEnd = authController.indexOf('const updatePassword', bodyStart);
  const updateMeBody = authController.slice(bodyStart, bodyEnd === -1 ? undefined : bodyEnd);
  assert.ok(!/\.\.\.req\.body/.test(updateMeBody), 'spreading req.body into the update is mass assignment');
  assert.ok(!/findByIdAndUpdate\([^,]+,\s*req\.body/.test(updateMeBody), 'passing req.body directly is mass assignment');
});

test('admin endpoints require the admin audience — user tokens are refused structurally', () => {
  const adminAuth = fs.readFileSync(path.resolve(__dirname, '../src/middleware/adminAuth.js'), 'utf8');
  // the admin verification must pin the admin audience — a user-audience token
  // must fail verification even when the signature is valid
  assert.match(adminAuth, /audience:\s*['"]admin['"]/);
});

test('updateMe invalidates email verification when the login email changes', () => {
  // changing the login email must not transfer verified trust to an unverified inbox
  assert.match(authController, /clearEmailVerifiedAt/);
});

test('admin route mounting is separate from user auth routes', () => {
  assert.ok(!/adminAuth|adminProtect/.test(authRoutes), 'auth routes must not import admin middleware — the audiences stay separate');
});
