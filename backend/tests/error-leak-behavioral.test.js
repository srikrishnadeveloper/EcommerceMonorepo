const test = require('node:test');
const assert = require('node:assert/strict');

// Behavioral complement to the static error-leak scan: drive real error paths
// through the live API and inspect what actually reaches the client. The scan
// prevents regressions in source; this proves the runtime behavior end-to-end
// (middleware ordering, async error propagation, validation pipelines can all
// bypass what a line scan sees).

const BASE = process.env.E2E_API_URL || 'http://localhost:5099/api';
const RUN_IP = `10.99.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function probe(path, { method = 'GET', body, token } = {}) {
  const r = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'x-forwarded-for': `${RUN_IP}, 127.0.0.1`,
      'x-vercel-forwarded-for': RUN_IP,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  return { status: r.status, text };
}

// fingerprints of internal leakage: mongo driver errors, mongoose internals,
// stack traces, absolute paths, node internals
const LEAK = /mongodb|mongoose|at Object\.|at async|node_modules|\/home\/|\/app\/|ValidationError:|CastError:|BSONTypeError|ECONNREFUSED|MongoServerError/i;

test('behavioral: error responses across endpoints never leak internals', async (t) => {
  if (!process.env.DATABASE) return;

  const cases = [];

  // malformed object id in path — classic CastError leak vector
  cases.push(['GET /products/notavalidid', await probe('/products/notavalidid')]);
  // login with garbage
  cases.push(['POST /auth/login junk', await probe('/auth/login', { method: 'POST', body: { email: 'x', password: 1 } })]);
  // register with invalid shape
  cases.push(['POST /auth/register empty', await probe('/auth/register', { method: 'POST', body: {} })]);
  // nonexistent route -> 404 shape
  cases.push(['GET /does-not-exist', await probe('/does-not-exist')]);
  // order lookup with malformed id as guest
  cases.push(['GET /orders/guest-track junk', await probe('/orders/guest-track/notaorder', {})]);
  // admin endpoint without auth
  cases.push(['GET /admin/orders no-auth', await probe('/admin/orders')]);
  // payment verification with junk body
  cases.push(['POST /payments/verify junk', await probe('/payments/verify', { method: 'POST', body: { a: 1 } })]);

  const failures = [];
  for (const [label, res] of cases) {
    if (LEAK.test(res.text)) {
      failures.push(`${label}: leaked internals — ${res.text.slice(0, 160)}`);
    }
    // never leak a stack-trace shape even in the error field
    if (/"(error|details|message)"\s*:\s*"[^"]{500,}/.test(res.text)) {
      failures.push(`${label}: overlong error detail (possible raw dump) — ${res.text.slice(0, 120)}`);
    }
  }
  assert.deepStrictEqual(failures, [], failures.join('\n'));
});
