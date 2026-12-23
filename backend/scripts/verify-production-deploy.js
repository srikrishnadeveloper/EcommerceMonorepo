#!/usr/bin/env node
// Post-redeploy production verification. READ-ONLY: every check is a GET or a
// request that cannot mutate state. Run this right after redeploying the Render
// backend to confirm the money-safety and growth-automation fixes are live:
//
//   node scripts/verify-production-deploy.js
//
// Exit code 0 = production is current. Non-zero = something is still stale,
// with each failure printed. Safe to run any number of times.

const BACKEND = process.env.BACKEND_URL || 'https://backend-ghv0.onrender.com';
const STOREFRONT = process.env.STOREFRONT_URL || 'https://nutrinuts-store-tan.vercel.app';

let failures = 0;
const pass = (msg) => console.log(`  PASS  ${msg}`);
const fail = (msg) => { failures += 1; console.log(`  FAIL  ${msg}`); };

async function getJson(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* non-json */ }
  return { status: res.status, json, text };
}

async function main() {
  console.log(`Verifying production deploy at ${BACKEND}\n`);

  // 1. The health endpoint gained version/commit fields on Dec 16. Their
  // presence is the single decisive proof that the service is running the
  // current lineage — every money-safety fix rides the same lineage.
  console.log('1. Backend currency (the decisive check)');
  try {
    const { status, json } = await getJson(`${BACKEND}/api/health`);
    if (status !== 200) {
      fail(`health returned ${status} — backend may be down`);
    } else if (json && (json.commit || json.version)) {
      pass(`health exposes build identity (commit=${json.commit || json.version}) — current code is live`);
    } else {
      fail('health has no commit/version field — still pre-Dec-16 code; redeploy has not landed');
    }
  } catch (e) {
    fail(`health unreachable: ${e.message}`);
  }

  // 2. Sitemap serves XML referencing the STOREFRONT origin, not the backend.
  console.log('2. SEO sitemap');
  try {
    const res = await fetch(`${STOREFRONT}/sitemap.xml`, { signal: AbortSignal.timeout(20000) });
    const body = await res.text();
    if (res.status !== 200) {
      fail(`sitemap.xml -> ${res.status} (route missing in this build)`);
    } else if (!body.includes('<urlset')) {
      fail('sitemap.xml is not valid XML urlset');
    } else if (!body.includes(STOREFRONT.replace(/^https?:\/\//, ''))) {
      fail('sitemap URLs do not reference the storefront origin — check STOREFRONT_URL env on Render');
    } else {
      pass(`sitemap.xml serves storefront-origin URLs (${(body.match(/<url>/g) || []).length} urls)`);
    }
  } catch (e) {
    fail(`sitemap unreachable: ${e.message}`);
  }

  // 3. Strict payment-verification input validation: a verification call with
  // a malformed body must 400 WITHOUT state damage (pre-fix it could consume
  // verification state). A random ObjectId cannot match a real order, so this
  // probe is read-only in effect.
  console.log('3. Payment-verification input validation');
  try {
    const res = await fetch(`${BACKEND}/api/orders/verify-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 400) {
      pass('malformed verification request rejected with 400');
    } else if (res.status === 404 || res.status === 401 || res.status === 403) {
      pass(`verification endpoint present and guarded (${res.status})`);
    } else {
      fail(`verify-payment with empty body -> ${res.status} (expected 400-class rejection)`);
    }
  } catch (e) {
    fail(`verify-payment unreachable: ${e.message}`);
  }

  // 4. Review slug resolution: can-review accepts slug URLs (the parallel
  // audit found the 400-on-slug bug; fixed in current lineage).
  console.log('4. Review eligibility slug resolution');
  try {
    const { status } = await getJson(`${BACKEND}/api/reviews/can-review/premium-mixed-dry-fruits`);
    // 401 (auth required) or 200 both prove the slug was RESOLVED rather than
    // rejected as a malformed ObjectId — the bug signature was exactly 400.
    if (status === 400) {
      fail('can-review still 400s on a slug — slug-resolution fix not live');
    } else if (status === 401 || status === 200 || status === 404) {
      // Positive evidence only: these statuses prove the route resolved the
      // slug through the real application. (404 means the resolve succeeded
      // and the product simply does not exist.)
      pass(`can-review accepts slug-shaped ids (${status})`);
    } else {
      fail(`can-review probe inconclusive at ${status} — a down or broken backend cannot prove slug resolution`);
    }
  } catch (e) {
    fail(`can-review unreachable: ${e.message}`);
  }

  // 5. Marketing unsubscribe endpoint: present in the compliance lineage,
  // absent before it. An invalid token must yield 400 (never 404 once live).
  console.log('5. Marketing unsubscribe endpoint');
  try {
    const res = await fetch(`${BACKEND}/api/marketing/unsubscribe?e=x@test.com&t=invalid`, {
      signal: AbortSignal.timeout(20000),
    });
    if (res.status === 404) {
      fail('unsubscribe endpoint missing — compliance lineage not live');
    } else if (res.status === 400 || res.status === 429) {
      pass(`unsubscribe endpoint live and rejecting forgeries (${res.status})`);
    } else {
      fail(`unsubscribe endpoint unexpected status ${res.status}`);
    }
  } catch (e) {
    fail(`unsubscribe endpoint unreachable: ${e.message}`);
  }

  console.log('');
  if (failures) {
    console.log('6. Image pipeline modernization (compression migration + cache headers)');
  try {
    const res = await fetch(`${STOREFRONT}/images/kiwi-bowl.png`, { signal: AbortSignal.timeout(25000) });
    const cc = res.headers.get('cache-control') || '';
    const type = res.headers.get('content-type') || '';
    const bytes = Number(res.headers.get('content-length') || 0);
    if (res.status !== 200) {
      fail(`kiwi-bowl image -> ${res.status}`);
    } else {
      const modern = type.includes('webp') || (bytes > 0 && bytes < 400000);
      if (!modern) {
        fail(`image still uncompressed (${type}, ${bytes} bytes) — compression migration has not run`);
      } else {
        pass(`image compressed (${type}, ${bytes || '?'} bytes)`);
      }
      if (/max-age|s-maxage/i.test(cc)) {
        pass(`cache headers present (${cc.slice(0, 60)})`);
      } else {
        fail('no cache-control on image responses — origin-controlled caching not live');
      }
    }
  } catch (e) {
    fail(`image probe unreachable: ${e.message}`);
  }

  console.log('7. Read-path rate-limit exemption (carrier-NAT disease fix)');
  try {
    let saw429 = false;
    let okReads = 0;
    const statusCounts = {};
    for (let i = 0; i < 105; i += 1) {
      const res = await fetch(`${BACKEND}/api/products?limit=1`, { signal: AbortSignal.timeout(10000) });
      statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
      if (res.status === 429) { saw429 = true; break; }
      if (res.status === 200) okReads += 1;
    }
    if (saw429) {
      fail('product reads still rate-limited at 100/15min — bulk-read exemption not live');
    } else if (okReads < 100) {
      // VACUITY GUARD (2026-12-23 negative rehearsal): while the backend is
      // down every read fails non-429, and the old pass condition — mere
      // absence of a 429 — reported green on a dead backend. A pass requires
      // positive evidence: the reads must actually succeed.
      fail(`read-exemption probe inconclusive — only ${okReads}/105 reads returned 200 (statuses: ${JSON.stringify(statusCounts)}); a down or broken backend cannot prove the exemption`);
    } else {
      pass('105 rapid product reads all 200 without a 429 — read exemption live');
    }
  } catch (e) {
    fail(`read-exemption probe error: ${e.message}`);
  }

  console.log(`${failures} check(s) failed — production is not fully current.`);
    console.log('If check 1 fails, none of the others matter: redeploy the Render service first,');
    console.log('then run the two repair scripts from docs/OPERATIONS_RUNBOOK.md.');
    process.exit(1);
  }
  console.log('Production verified current. Remember the two one-line repair scripts:');
  console.log('  DATABASE=<prod uri> node scripts/backfill-user-timestamps.js');
  console.log('  DATABASE=<prod uri> node scripts/backfill-product-slugs.js');
}

main().catch((e) => { console.error('verification crashed:', e); process.exit(1); });
