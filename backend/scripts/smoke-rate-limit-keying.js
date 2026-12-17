/*
 * Rate-limit keying smoke test. Assumes the API server is running with the
 * CI database. Regression guard for the shared-bucket bug: behind the Vercel
 * same-origin proxy every request arrives from Vercel's egress IPs, and naive
 * req.ip keying buckets ALL shoppers into one global quota. These probes assert
 * that two different proxied client IPs get independent budgets — and that the
 * budget is the configured one rather than half of it (double-wiring).
 */
const baseUrl = process.env.SMOKE_BASE_URL || `http://localhost:${process.env.PORT || 5099}`;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function postContact(clientIp) {
  const response = await fetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      // Simulates the Vercel→Render chain: client ip first, egress ip second,
      // exactly what Render's proxy produces for proxied production traffic.
      'x-forwarded-for': `${clientIp}, 216.198.79.1`,
      'x-vercel-forwarded-for': clientIp,
    },
    body: JSON.stringify({ name: 'ci', email: 'ci@example.com', message: 'smoke probe' }),
  });
  return response.status;
}

async function main() {
  // Contact limiter: 5 per hour per client IP. A unique ip per CI run keeps
  // the test deterministic even when run repeatedly in the same window.
  const ipA = `203.0.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`;
  const ipB = `198.51.${Math.floor(Math.random() * 200) + 1}.${Math.floor(Math.random() * 200) + 1}`;

  const statusesA = [];
  for (let i = 0; i < 6; i++) statusesA.push(await postContact(ipA));

  const allowedA = statusesA.filter((s) => s !== 429).length;
  const blockedA = statusesA.filter((s) => s === 429).length;
  assert(allowedA === 5, `expected exactly 5 allowed requests for one proxied client ip, got ${allowedA} (statuses: ${statusesA.join(',')}) — budget halved means double-wired limiter, unlimited means keying broken`);
  assert(blockedA === 1, `expected the 6th request to be 429 for the same ip (statuses: ${statusesA.join(',')})`);

  // A different proxied client ip must NOT share the first client's bucket.
  const firstB = await postContact(ipB);
  assert(firstB !== 429, `a different proxied client ip was rate-limited by another client's traffic — the shared-bucket bug is back (status ${firstB})`);

  console.log('smoke-rate-limit-keying: PASS — per-client budgets independent through the proxy chain');
}

main().catch((error) => {
  console.error('smoke-rate-limit-keying: FAIL —', error.message);
  process.exit(1);
});
