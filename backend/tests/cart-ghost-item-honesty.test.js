const test = require('node:test');
const assert = require('node:assert');

// Born 2026-12-19: the cart's item-not-found 404s were dead code. The User
// schema has timestamps:true, so mongoose injects $set:{updatedAt} into every
// update — modifiedCount is always >= 1 even when no array element matched,
// and the API returned success for ghost items (verified empirically). The
// fix moves existence into the document filter so matchedCount is truthful.
// These pins lock both the structure and the live behavior.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function api(path, { method = 'GET', token, body } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${RUN_IP}, 127.0.0.1`,
      'x-vercel-forwarded-for': RUN_IP,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('cart item-existence checks live in the document filter, not modifiedCount', () => {
  const fs = require('node:fs');
  const src = fs.readFileSync(require('node:path').resolve(__dirname, '../src/controllers/cartController.js'), 'utf8');
  // neither write path may trust modifiedCount for existence — timestamps
  // injection makes it useless for that
  const updateBlock = src.slice(src.indexOf('const updateCartItem'), src.indexOf('// Remove item from cart'));
  assert.ok(updateBlock.includes("'cart._id': itemObjectId"), 'update filter must include the element');
  assert.ok(updateBlock.includes('matchedCount'), 'update must consult matchedCount');
  const pullBlock = src.slice(src.indexOf('const removeFromCart'));
  assert.ok(pullBlock.includes("'cart._id': itemObjectId"), 'pull filter must include the element');
  assert.ok(pullBlock.includes('matchedCount'), 'pull must consult matchedCount');
});

test('live: ghost cart item update and delete are honest 404s, not fake success', async () => {
  if (!process.env.DATABASE) return;
  const login = await api('/auth/login', {
    method: 'POST',
    body: { email: 'e2e@test.local', password: 'E2eTest@12345' },
  });
  assert.strictEqual(login.status, 200);
  const token = login.json.token;
  const ghost = '507f1f77bcf86cd799439011';

  const upd = await api(`/cart/item/${ghost}`, { method: 'PUT', token, body: { quantity: 2 } });
  assert.strictEqual(upd.status, 404, `ghost update must 404, got ${upd.status}`);
  assert.strictEqual(upd.json.success, false);

  const del = await api(`/cart/item/${ghost}`, { method: 'DELETE', token });
  assert.strictEqual(del.status, 404, `ghost delete must 404, got ${del.status}`);
  assert.strictEqual(del.json.success, false);
});
