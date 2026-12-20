// The superadmin compression endpoint converts the runbook shell step into an
// audited UI action. Pinned behaviorally: non-admin refused, non-superadmin
// refused, dry-run writes nothing, apply converts oversized PNGs to webp
// in place (name preserved — product records reference it), and a second run
// is a no-op (idempotency).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const mongoose = require('mongoose');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-with-at-least-32-characters!!';

let base;
const ADMIN_USER = 'media-test-admin';
const ADMIN_PASS = 'MediaTest123!';
const SUB_USER = 'media-test-subadmin';
const FIXTURE_NAME = 'compression-test-fixture.png';

before(async () => {
  if (!process.env.DATABASE) return;
  await mongoose.connect(process.env.DATABASE);
  const Admin = require('../src/models/Admin');
  await Admin.deleteMany({ username: { $in: [ADMIN_USER, SUB_USER] } });
  await Admin.create({
    username: ADMIN_USER, password: ADMIN_PASS, passwordConfirm: ADMIN_PASS,
    name: 'Media Test', email: 'media@test.local', priority: 1, isActive: true
  });
  await Admin.create({
    username: SUB_USER, password: ADMIN_PASS, passwordConfirm: ADMIN_PASS,
    name: 'Media Sub', email: 'mediasub@test.local', priority: 2, isActive: true
  });
  base = (process.env.E2E_API_URL || 'http://localhost:5099/api').replace(/\/$/, '');
});

after(async () => {
  if (!process.env.DATABASE) return;
  const Admin = require('../src/models/Admin');
  await Admin.deleteMany({ username: { $in: [ADMIN_USER, SUB_USER] } });
  await mongoose.connection.db.collection('images').deleteMany({ name: FIXTURE_NAME });
  await mongoose.disconnect();
});

async function loginAs(username) {
  const res = await fetch(`${base}/admin-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: ADMIN_PASS })
  });
  const body = await res.json();
  return body.token;
}

async function seedOversizedPng() {
  const sharp = require('sharp');
  // 2000x2000 noise-ish PNG — comfortably over the 1600px/200KiB compression targets
  const png = await sharp({
    create: { width: 2000, height: 2000, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 30 }, background: { r: 120, g: 90, b: 60 } }
  }).png().toBuffer();
  const db = mongoose.connection.db;
  await db.collection('images').deleteMany({ name: FIXTURE_NAME });
  await db.collection('images').insertOne({
    name: FIXTURE_NAME, contentType: 'image/png', size: png.length, data: png,
    uploadedAt: new Date()
  });
  return png.length;
}

test('compression endpoint refuses non-admin callers', async (t) => {
  if (!process.env.DATABASE) return;
  const res = await fetch(`${base}/admin/media/compress-library`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}'
  });
  assert.strictEqual(res.status, 401, `expected 401, got ${res.status}`);
});

test('compression endpoint refuses non-superadmin staff', async (t) => {
  if (!process.env.DATABASE) return;
  const token = await loginAs(SUB_USER);
  assert.ok(token, 'subadmin login should succeed');
  const res = await fetch(`${base}/admin/media/compress-library`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: '{}'
  });
  assert.strictEqual(res.status, 403, `expected 403, got ${res.status}`);
});

test('dry-run reports without writing; apply converts in place and is idempotent', async (t) => {
  if (!process.env.DATABASE) return;
  const originalSize = await seedOversizedPng();
  const token = await loginAs(ADMIN_USER);
  assert.ok(token, 'superadmin login should succeed');
  const db = mongoose.connection.db;

  // dry-run: reports the fixture as convertible, writes nothing
  const dryRes = await fetch(`${base}/admin/media/compress-library`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apply: false })
  });
  assert.strictEqual(dryRes.status, 200, `dry-run status ${dryRes.status}`);
  const dry = (await dryRes.json()).data;
  assert.strictEqual(dry.mode, 'dry-run');
  const dryRow = dry.results.find((r) => r.name === FIXTURE_NAME);
  assert.ok(dryRow, 'fixture present in dry-run report');
  assert.strictEqual(dryRow.outcome, 'would-convert', `expected would-convert, got ${dryRow.outcome}`);
  const unchanged = await db.collection('images').findOne({ name: FIXTURE_NAME });
  assert.strictEqual(unchanged.contentType, 'image/png', 'dry-run must not write');

  // apply: converts to webp in place, name preserved
  const applyRes = await fetch(`${base}/admin/media/compress-library`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apply: true })
  });
  assert.strictEqual(applyRes.status, 200);
  const applied = (await applyRes.json()).data;
  assert.strictEqual(applied.mode, 'apply');
  const row = applied.results.find((r) => r.name === FIXTURE_NAME);
  assert.strictEqual(row.outcome, 'converted', `expected converted, got ${row.outcome}`);
  const after = await db.collection('images').findOne({ name: FIXTURE_NAME });
  assert.strictEqual(after.contentType, 'image/webp', 'contentType updated to webp');
  assert.ok(after.size < originalSize * 0.5, `expected major shrink (${originalSize} → ${after.size})`);
  assert.strictEqual(after.name, FIXTURE_NAME, 'name preserved — product records reference it');

  // idempotency: a second apply skips the already-optimal record
  const secondRes = await fetch(`${base}/admin/media/compress-library`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ apply: true })
  });
  const second = (await secondRes.json()).data;
  const secondRow = second.results.find((r) => r.name === FIXTURE_NAME);
  assert.strictEqual(secondRow.outcome, 'skipped', `second run must skip, got ${secondRow.outcome}`);
});
