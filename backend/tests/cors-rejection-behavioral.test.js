const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral proof of CORS rejection shape: a browser-origin POST from a
// non-allowlisted origin must fail as a deliberate 403 — not a 500. Bare
// errors miscount every internet scanner and broken integration as a server
// incident, and 5xx noise masks real outages in any error-rate monitor.

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';

test('behavioral: disallowed-origin POSTs reject as clean 403, never 500', async () => {
  // Harness-only like every behavioral pin in this suite: the CI unit-test
  // step runs without a server, and DATABASE is the suite-wide sentinel for
  // "the seeded harness is up" — missing this guard turned CI red for hours.
  if (!process.env.DATABASE) return;
  const r = await fetch(`${BASE}/admin-auth/login`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: 'http://evil-scanner.example.com',
    },
    body: JSON.stringify({ username: 'x', password: 'y' }),
  });
  assert.strictEqual(r.status, 403, `disallowed origin produced ${r.status} — must be a deliberate 403, not a 500 server-fault`);
  const body = await r.json();
  assert.strictEqual(body.status, 'fail', 'rejection must be operational, not an error');
  assert.match(body.message, /origin/i);

  // positive control: no-Origin clients (mobile apps, curl) are unaffected
  const clean = await fetch(`${BASE}/admin-auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'x', password: 'y' }),
  });
  assert.ok(clean.status !== 403, 'originless request wrongly rejected');
  assert.ok([200, 400, 401].includes(clean.status), `originless request unexpected ${clean.status}`);
});
