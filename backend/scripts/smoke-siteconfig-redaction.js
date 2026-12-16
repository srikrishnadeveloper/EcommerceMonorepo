const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const SiteConfig = require('../src/models/SiteConfig');
const Admin = require('../src/models/Admin');

const base = `${process.env.BASE_URL || 'http://localhost:5099'}/api`;
const secretJwt = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJVadQssw5c';
function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function json(path, token) {
  const res = await fetch(`${base}${path}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  return { status: res.status, body: await res.json().catch(() => ({})) };
}
(async () => {
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  const admin = await Admin.findOne({ username: 'ci-visibility-admin' });
  assert(admin, 'missing ci admin fixture; run smoke-admin-visibility first');
  await SiteConfig.findOneAndUpdate(
    { key: 'ci-redaction-test' },
    { key: 'ci-redaction-test', isActive: true, version: 1, config: { display: 'safe', nested: { password: 'do-not-show', note: `token ${secretJwt}` } } },
    { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true }
  );
  const token = jwt.sign({ id: admin._id, type: 'admin', jti: crypto.randomUUID() }, process.env.JWT_SECRET || 'ci-test-secret-with-at-least-32-characters', { audience: 'admin' });
  try {
    const pub = await json('/siteconfig/ci-redaction-test');
    assert(pub.status === 200, `public config status ${pub.status}`);
    const publicText = JSON.stringify(pub.body);
    assert(!publicText.includes('do-not-show'), 'sensitive key leaked publicly');
    assert(!publicText.includes(secretJwt), 'JWT-shaped value leaked publicly');
    assert(publicText.includes('[REDACTED_SECRET]'), 'redaction marker missing');
    const adm = await json('/siteconfig/ci-redaction-test', token);
    assert(JSON.stringify(adm.body).includes('do-not-show'), 'admin did not receive full config');
    console.log('Site config redaction smoke test passed');
  } finally {
    await SiteConfig.deleteOne({ key: 'ci-redaction-test' });
    await mongoose.disconnect();
  }
})().catch(err => { console.error(err); process.exit(1); });
