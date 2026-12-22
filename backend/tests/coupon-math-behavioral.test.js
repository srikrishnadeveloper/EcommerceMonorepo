const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral coupon-math proof through the live validate endpoint: percent,
// percent-with-cap, fixed-capped-at-subtotal, min-order enforcement, expiry,
// inactive, and fully-used states — the money customers actually save.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.92.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function validate(code, subtotal) {
  // distinct shopper IP per call: the validation logic is under test, not the
  // per-IP rate budget — real shoppers each have their own
  const ip = `10.92.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;
  const r = await fetch(`${BASE}/coupons/validate`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-forwarded-for': `${ip}, 127.0.0.1`,
      'x-vercel-forwarded-for': ip,
    },
    body: JSON.stringify({ code, subtotal }),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

test('behavioral: coupon validation math end-to-end', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  const ids = [];
  try {
    const db = conn.db;
    const suffix = `${Date.now().toString(36)}`.slice(-6).toUpperCase();
    const mk = (over) => ({
      code: `T${suffix}${Math.floor(Math.random() * 1e4)}`,
      type: 'percent', value: 10, minOrderAmount: 0,
      usageLimit: null, perUserLimit: 1, usageCount: 0,
      expiresAt: null, active: true,
      createdAt: new Date(), updatedAt: new Date(),
      ...over,
    });
    const docs = [
      mk({ code: `PCT${suffix}` }),                                                    // plain 10%
      mk({ code: `CAP${suffix}`, value: 50, maxDiscountAmount: 100 }),                 // 50% capped at 100
      mk({ code: `FIX${suffix}`, type: 'fixed', value: 500 }),                         // fixed 500
      mk({ code: `MIN${suffix}`, minOrderAmount: 1000 }),                              // min order 1000
      mk({ code: `EXP${suffix}`, expiresAt: new Date(Date.now() - 86400000) }),        // expired
      mk({ code: `INACT${suffix}`, active: false }),                                   // inactive
      mk({ code: `USED${suffix}`, usageLimit: 5, usageCount: 5 }),                     // fully used
    ];
    const r = await db.collection('coupons').insertMany(docs);
    ids.push(...Object.values(r.insertedIds));

    // 1. plain percent: 10% of 1000 = 100
    const pct = await validate(`PCT${suffix}`, 1000);
    assert.strictEqual(pct.status, 200, `percent rejected: ${JSON.stringify(pct.json).slice(0, 120)}`);
    assert.strictEqual(pct.json.data.discount, 100, `10% of 1000 must be 100, got ${pct.json.data?.discount}`);

    // 2. capped percent: 50% of 1000 = 500 but capped at 100
    const cap = await validate(`CAP${suffix}`, 1000);
    assert.strictEqual(cap.json.data?.discount, 100, `cap must bite at 100, got ${cap.json.data?.discount}`);
    // under the cap: 50% of 150 = 75
    const capUnder = await validate(`CAP${suffix}`, 150);
    assert.strictEqual(capUnder.json.data?.discount, 75, `under-cap math wrong, got ${capUnder.json.data?.discount}`);

    // 3. fixed never exceeds the subtotal (no negative-order-money nonsense)
    const fixBig = await validate(`FIX${suffix}`, 300);
    assert.strictEqual(fixBig.json.data?.discount, 300, `fixed must clamp to subtotal, got ${fixBig.json.data?.discount}`);
    const fixSmall = await validate(`FIX${suffix}`, 1000);
    assert.strictEqual(fixSmall.json.data?.discount, 500, `fixed 500 on 1000 wrong, got ${fixSmall.json.data?.discount}`);

    // 4. min-order enforcement both sides of the boundary
    const minLow = await validate(`MIN${suffix}`, 999);
    assert.strictEqual(minLow.status, 400, 'under-minimum coupon accepted');
    const minOk = await validate(`MIN${suffix}`, 1000);
    assert.strictEqual(minOk.status, 200, 'at-minimum coupon rejected');

    // 5. expired / inactive / fully-used all reject
    for (const [code, label] of [[`EXP${suffix}`, 'expired'], [`INACT${suffix}`, 'inactive'], [`USED${suffix}`, 'fully-used']]) {
      const res = await validate(code, 1000);
      assert.strictEqual(res.status, 400, `${label} coupon accepted!`);
    }

    // 6. case-insensitive redemption (customers type lowercase)
    const lower = await validate(`pct${suffix.toLowerCase()}`, 1000);
    assert.strictEqual(lower.status, 200, 'lowercase code rejected — case-insensitivity broken');

    // 7. unknown code rejects cleanly
    const unknown = await validate('NOSUCHCODE123', 1000);
    assert.strictEqual(unknown.status, 400);
  } finally {
    if (ids.length) await conn.db.collection('coupons').deleteMany({ _id: { $in: ids } });
    await conn.close();
  }
});
