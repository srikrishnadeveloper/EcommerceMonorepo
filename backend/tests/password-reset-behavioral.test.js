const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

// Behavioral proof of password-reset token security: wrong tokens never
// reset anything, correct tokens work exactly once (single-use), expired
// tokens are dead, and the reset actually changes the login credential.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function api(path, { method = 'GET', body } = {}) {
  const ip = `10.80.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

test('behavioral: reset tokens are single-use, unforgeable, and expire', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const bcrypt = require('bcryptjs');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const userIds = [];
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
    const email = `reset-${suffix}@test.local`;
    const plaintextToken = crypto.randomBytes(24).toString('hex');

    const ins = await db.collection('users').insertOne({
      name: 'reset-probe', email,
      password: bcrypt.hashSync('Original@12345', 10),
      role: 'user', cart: [],
      passwordResetToken: sha256(plaintextToken),
      passwordResetExpires: new Date(Date.now() + 10 * 60 * 1000),
      createdAt: new Date(), updatedAt: new Date(),
    });
    userIds.push(ins.insertedId);

    // 1. wrong token — rejects, password unchanged
    const wrong = await api(`/auth/resetPassword/${'deadbeef'.repeat(8)}`, {
      method: 'PATCH', body: { password: 'Attacker@12345', passwordConfirm: 'Attacker@12345' },
    });
    assert.ok([400, 401, 403].includes(wrong.status), `forged reset token accepted: ${wrong.status}`);
    const stillOriginal = await api('/auth/login', { method: 'POST', body: { email, password: 'Original@12345' } });
    assert.strictEqual(stillOriginal.status, 200, 'forged token attempt corrupted the original password');

    // 2. correct token — resets; login with new password works
    const good = await api(`/auth/resetPassword/${plaintextToken}`, {
      method: 'PATCH', body: { password: 'NewPass@12345', passwordConfirm: 'NewPass@12345' },
    });
    assert.strictEqual(good.status, 200, `legitimate reset failed: ${JSON.stringify(good.json).slice(0, 150)}`);
    const newLogin = await api('/auth/login', { method: 'POST', body: { email, password: 'NewPass@12345' } });
    assert.strictEqual(newLogin.status, 200, 'new password does not work after reset');
    const oldLogin = await api('/auth/login', { method: 'POST', body: { email, password: 'Original@12345' } });
    assert.strictEqual(oldLogin.status, 401, 'OLD password still works after reset — both credentials live!');

    // 3. replay the same token — single-use: must now reject
    const replay = await api(`/auth/resetPassword/${plaintextToken}`, {
      method: 'PATCH', body: { password: 'Replay@12345', passwordConfirm: 'Replay@12345' },
    });
    assert.ok([400, 401, 403].includes(replay.status), `token replay accepted: ${replay.status} — tokens are reusable!`);
    const replayLogin = await api('/auth/login', { method: 'POST', body: { email, password: 'Replay@12345' } });
    assert.strictEqual(replayLogin.status, 401, 'replay changed the password');

    // 4. expired token — dead even when otherwise valid
    const email2 = `reset-exp-${suffix}@test.local`;
    const expToken = crypto.randomBytes(24).toString('hex');
    const ins2 = await db.collection('users').insertOne({
      name: 'reset-exp-probe', email: email2,
      password: bcrypt.hashSync('Original@12345', 10),
      role: 'user', cart: [],
      passwordResetToken: sha256(expToken),
      passwordResetExpires: new Date(Date.now() - 60 * 1000), // expired a minute ago
      createdAt: new Date(), updatedAt: new Date(),
    });
    userIds.push(ins2.insertedId);
    const expired = await api(`/auth/resetPassword/${expToken}`, {
      method: 'PATCH', body: { password: 'Expired@12345', passwordConfirm: 'Expired@12345' },
    });
    assert.ok([400, 401, 403].includes(expired.status), `expired token accepted: ${expired.status}!`);
  } finally {
    if (userIds.length) await conn.db.collection('users').deleteMany({ _id: { $in: userIds } });
    await conn.close();
  }
});
