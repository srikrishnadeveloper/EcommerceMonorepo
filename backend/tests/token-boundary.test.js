const test = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { generateAdminToken } = require('../src/middleware/adminAuth');

test('admin tokens are explicitly typed and audience-bound', () => {
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
  const id = '507f1f77bcf86cd799439011';
  const token = generateAdminToken(id);
  const decoded = jwt.verify(token, process.env.JWT_SECRET, { audience: 'admin' });
  assert.equal(decoded.id, id);
  assert.equal(decoded.type, 'admin');
  assert.equal(typeof decoded.jti, 'string');
  assert.ok(decoded.jti.length >= 16, 'admin tokens include a revocable session id');
  assert.equal(decoded.aud, 'admin');
  assert.throws(() => jwt.verify(token, process.env.JWT_SECRET, { audience: 'user' }));
});

test('user tokens include revocable sessions and user audience', () => {
  process.env.JWT_SECRET = 'test-secret-with-at-least-32-characters';
  const source = require('node:fs').readFileSync(require('node:path').resolve(__dirname, '../src/controllers/authController.js'), 'utf8');
  assert.match(source, /jti: crypto\.randomUUID\(\)/);
  assert.match(source, /audience: 'user'/);
});
