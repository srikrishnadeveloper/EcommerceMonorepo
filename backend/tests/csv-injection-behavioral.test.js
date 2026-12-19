const test = require('node:test');
const assert = require('node:assert');

// Behavioral pin for spreadsheet formula injection neutralization. The older
// pin matched the controller's source text for a comment — it passed as long
// as the right words existed in the file, even if the behavior broke. This
// test exercises the live export endpoints end to end: a product whose name
// is a spreadsheet formula, exported as CSV, must arrive neutralized.

const BASE = process.env.E2E_API_URL || 'http://127.0.0.1:5099/api';
const RUN_IP = `10.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}.${Math.floor(Math.random() * 250) + 1}`;

async function api(path, { method = 'GET', token, body, raw } = {}) {
  // Connection-level failures (`fetch failed`) in CI are boot-order artifacts:
  // this file's tests execute within milliseconds of the runner spawning every
  // file's worker at once, and the exact refusal mode is invisible without the
  // undici cause. Retry transient network failures briefly and surface the
  // underlying cause when they persist — the behavior under test is CSV
  // neutralization, not connection timing.
  let r;
  let lastError;
  for (let attempt = 0; attempt < 8; attempt++) {
    try {
      r = await fetch(`${BASE}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          'x-forwarded-for': `${RUN_IP}, 127.0.0.1`,
          'x-vercel-forwarded-for': RUN_IP,
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      lastError = undefined;
      break;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 750 * (attempt + 1)));
    }
  }
  if (!r) {
    const cause = lastError?.cause ? ` (cause: ${lastError.cause.code || lastError.cause.message || lastError.cause})` : '';
    throw new Error(`API unreachable at ${BASE}${path}: ${lastError?.message}${cause}`);
  }
  if (raw) return { status: r.status, text: await r.text() };
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

async function adminLogin() {
  const r = await api('/admin-auth/login', {
    method: 'POST',
    body: { username: 'uitest-admin', password: 'UiTest@12345' },
  });
  assert.strictEqual(r.status, 200, `admin login failed: ${JSON.stringify(r.json).slice(0, 120)}`);
  return r.json.token || r.json.data?.token;
}

test('csv export neutralizes formula-shaped product names end-to-end', async () => {
  // Live pin: self-skips in the unit-test step (no server, no DATABASE)
  // like every other behavioral test in this suite — the behavioral CI step
  // boots its own seeded server and sets DATABASE, which is where this runs.
  if (!process.env.DATABASE) return;
  const token = await adminLogin();
  assert.ok(token, 'admin token required');

  // A real category is required — use the first one the catalog offers
  const cats = await api('/categories', { token });
  const catList = cats.json.data || cats.json.categories || cats.json || [];
  const firstCat = Array.isArray(catList) ? (catList[0]?.slug || catList[0]?.name || catList[0]?._id) : null;
  assert.ok(firstCat, `no category available: ${JSON.stringify(cats.json).slice(0, 150)}`);

  // Create a product whose name is a live spreadsheet formula
  const formulaName = `=HYPERLINK("https://evil.example","x")-${Date.now()}`;
  const created = await api('/products', {
    method: 'POST',
    token,
    body: {
      name: formulaName,
      description: 'CSV injection behavioral probe — safe to delete',
      price: 1,
      category: firstCat,
      stock: 1,
    },
  });
  assert.ok([200, 201].includes(created.status), `product create failed: ${JSON.stringify(created.json).slice(0, 200)}`);
  const productId = created.json.data?._id || created.json.data?.id || created.json._id;

  try {
    // Export products as CSV
    const csv = await api('/export/products?format=csv', { token, raw: true });
    assert.strictEqual(csv.status, 200, `export failed: ${csv.text.slice(0, 150)}`);

    // The formula must never appear at the start of a CSV cell unescaped.
    // Neutralized form is a leading apostrophe inside or outside quotes.
    const lines = csv.text.split('\n');
    const row = lines.find((line) => line.includes('evil.example'));
    assert.ok(row, 'export must include the probe product');
    assert.ok(
      row.includes(`'=HYPERLINK`) || row.includes(`"'=HYPERLINK`),
      `formula must be apostrophe-neutralized, got cell content: ${row.slice(0, 140)}`,
    );
    // And no cell anywhere may begin raw with the formula characters
    for (const line of lines) {
      if (!line.includes('evil.example')) continue;
      const cells = line.split(',');
      for (const cell of cells) {
        const stripped = cell.replace(/^"/, '');
        if (stripped.includes('HYPERLINK')) {
          assert.ok(stripped.startsWith(`'`), `raw formula cell leaked: ${stripped.slice(0, 60)}`);
        }
      }
    }
  } finally {
    if (productId) {
      await api(`/products/${productId}`, { method: 'DELETE', token });
    }
  }
});

test('csv export leaves ordinary values untouched', async () => {
  // Live pin: self-skips in the unit-test step (no server, no DATABASE)
  // like every other behavioral test in this suite — the behavioral CI step
  // boots its own seeded server and sets DATABASE, which is where this runs.
  if (!process.env.DATABASE) return;
  const token = await adminLogin();
  const csv = await api('/export/products?format=csv', { token, raw: true });
  assert.strictEqual(csv.status, 200);
  assert.ok(csv.text.length > 50, 'export should not be empty for a seeded harness');
  // A normal alphabetic product name must appear verbatim — the neutralizer
  // must not mangle ordinary data.
  const firstDataLine = csv.text.split('\n').slice(1).find((l) => l.trim().length > 3);
  assert.ok(firstDataLine, 'at least one data row expected');
  assert.equal(/^'[A-Za-z]/.test(firstDataLine), false, 'ordinary text must not be apostrophe-prefixed');
});
