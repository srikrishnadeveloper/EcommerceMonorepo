const test = require('node:test');
const assert = require('node:assert/strict');

// Image-pipeline honesty pins (2026-12-23), found by the browser-driven
// media lane: (1) over-limit uploads must return honest 413, never 500;
// (2) deleting a product-referenced image must refuse with usage detail
// unless forced — orphan references leave broken frames on live products,
// and immutable caching makes the damage unreachable for 30 days.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

async function adminToken() {
  const r = await fetch(`${BASE}/admin-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
  });
  return (await r.json()).token;
}

test('over-limit upload returns honest 413 with correctable guidance', async () => {
  if (!process.env.DATABASE) return;
  const token = await adminToken();
  // A body just over 10MB in the images field — no need for valid PNG since
  // the size gate fires before content inspection.
  const big = Buffer.alloc(11 * 1024 * 1024, 65);
  const form = new FormData();
  form.append('images', new Blob([big], { type: 'image/png' }), 'big.png');
  const r = await fetch(`${BASE}/images/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  });
  const j = await r.json();
  assert.equal(r.status, 413, `expected 413, got ${r.status}: ${JSON.stringify(j).slice(0, 120)}`);
  assert.match(j.message || '', /10MB/i, 'honest correctable message');
  assert.ok(!/something went very wrong/i.test(j.message || ''), 'never the opaque crash copy');
});

test('deleting a product-referenced image refuses with usage detail; force overrides', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const token = await adminToken();
    const runId = `imgpin-${Date.now()}`;
    // seed: image doc + product referencing it
    await conn.collection('images').insertOne({ name: `${runId}.png`, data: Buffer.from('x'), contentType: 'image/png', size: 1 });
    const prodInsert = await conn.collection('products').insertOne({
      name: `Pin Product ${runId}`, slug: runId, images: [`${runId}.png`],
      price: 10, category: 'test', stock: 1, description: 'pin', createdAt: new Date(),
    });

    const del = await fetch(`${BASE}/images/${encodeURIComponent(`${runId}.png`)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const dj = await del.json();
    assert.equal(del.status, 409, `expected 409 in-use refusal, got ${del.status}`);
    assert.equal(dj.inUse, true, 'flags in-use');
    assert.ok((dj.usedBy || []).some((n) => n.includes(runId)), 'names the referencing product');
    const still = await conn.collection('images').findOne({ name: `${runId}.png` });
    assert.ok(still, 'image must survive the refused delete');

    const force = await fetch(`${BASE}/images/${encodeURIComponent(`${runId}.png`)}?force=true`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${token}` },
    });
    const fj = await force.json();
    assert.equal(fj.success, true, 'explicit force succeeds');
    const gone = await conn.collection('images').findOne({ name: `${runId}.png` });
    assert.ok(!gone, 'forced delete removes the image');

    await conn.collection('products').deleteOne({ _id: prodInsert.insertedId });
  } finally {
    await conn.close();
  }
});
