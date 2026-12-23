/**
 * Privacy-preserving export of daily business digests to the owner's markdown
 * wiki (JOS). Only aggregate counts and product names are included — never
 * customer names, emails, addresses, or phone numbers.
 */

const { withTimeout, GATEWAY_TIMEOUT_MS } = require('./withTimeout');

const GITHUB_API = 'https://api.github.com';
const { ownerLocalDateString } = require('./localDate');

function yamlQuote(value) {
  return `"${String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function dayKey(date) {
  // Owner-local dating: the digest chronicles the owner's business days
  // (IST), and UTC keys would label late-evening IST trading under the
  // wrong date in the wiki.
  const d = new Date(date);
  return Number.isNaN(d.getTime()) ? ownerLocalDateString(new Date()) : ownerLocalDateString(d);
}

function wikiPathForDate(dateIso) {
  return `wiki/personal/business-daily-${dayKey(dateIso)}.md`;
}

function buildBusinessDigestMarkdown(stats) {
  const date = dayKey(stats.date);
  const now = new Date().toISOString();
  const lines = [
    '---',
    `title: ${yamlQuote(`NutriNuts Business Digest — ${date}`)}`,
    'tags: [business, ecommerce, nutrinuts, daily-digest]',
    `created: ${date}`,
    `updated: ${now.slice(0, 10)}`,
    'sources: [EcommerceMonorepo]',
    '---',
    '',
    `# NutriNuts Business Digest — ${date}`,
    '',
    `On ${date}, the store recorded ${stats.orders} ${stats.orders === 1 ? 'order' : 'orders'} `
      + `totalling ₹${stats.revenue.toFixed(2)} in order value`
      + (typeof stats.collectedRevenue === 'number' && stats.collectedRevenue !== stats.revenue
        ? ` (₹${stats.collectedRevenue.toFixed(2)} collected, the rest pending payment verification)`
        : '')
      + (stats.newCustomers ? `, with ${stats.newCustomers} new customer ${stats.newCustomers === 1 ? 'signup' : 'signups'}` : '')
      + '.',
    '',
    '> Privacy note: this digest contains only aggregate counts and product names. No customer identities, contact details, or addresses are exported.',
    '',
    '## Statistics',
    '',
    '| Metric | Value |',
    '|--------|-------|',
    `| Orders | ${stats.orders} |`,
    `| Order value | ₹${stats.revenue.toFixed(2)} |`,
    // Never fall back to order value here: an unknown collection figure must
    // render as unknown, not as silently-assumed fully-collected revenue.
    (typeof stats.collectedRevenue === 'number'
      ? `| Collected revenue | ₹${stats.collectedRevenue.toFixed(2)} |`
      : '| Collected revenue | unknown (pre-split export) |'),
    `| Average order value | ₹${stats.averageOrderValue.toFixed(2)} |`,
    `| New customers | ${stats.newCustomers} |`,
    `| Cancelled orders | ${stats.cancelled} |`,
    `| Coupon redemptions | ${stats.couponRedemptions} |`,
  ];

  // Store reliability: distinct crash signatures, exact by construction.
  // Rendered only when the telemetry exists — a clean day needs no section,
  // and exports predating the field render nothing rather than a fake zero.
  if (typeof stats.pendingVerificationCount === 'number' && stats.pendingVerificationCount > 0) {
    lines.push(
      '',
      '## Action Required',
      '',
      `${stats.pendingVerificationCount} UPI ${stats.pendingVerificationCount === 1 ? 'payment is' : 'payments are'} awaiting verification`
        + ` (₹${stats.pendingVerificationValue.toFixed(2)} in claimed transfers). `
        + 'Customers are waiting for their orders to be confirmed — verify or reject these in the admin console.',
    );
  }

  if (stats.inventory && typeof stats.inventory.lowStockCount === 'number') {
    const inv = stats.inventory;
    lines.push(
      '',
      '## Inventory Health',
      '',
      '| Signal | Count |',
      '|--------|-------|',
      `| Products low on stock | ${inv.lowStockCount} |`,
      `| Products out of stock | ${inv.outOfStockCount} |`,
    );
    if (inv.outOfStockCount > 0) {
      const names = (inv.outOfStockNames || []).slice(0, 10);
      lines.push(
        '',
        `Out of stock: ${names.join(', ')}${inv.outOfStockCount > names.length ? ` and ${inv.outOfStockCount - names.length} more` : ''}. `
          + 'These products show as unavailable on the storefront until restocked.',
      );
    } else if (inv.lowStockCount > 0) {
      const names = (inv.lowStockNames || []).slice(0, 10);
      lines.push(
        '',
        `Running low: ${names.join(', ')}${inv.lowStockCount > names.length ? ` and ${inv.lowStockCount - names.length} more` : ''}.`,
      );
    }
  }

  if (typeof stats.crashGroupsActive === 'number') {
    lines.push(
      '',
      '## Store Reliability',
      '',
      '| Signal | Count |',
      '|--------|-------|',
      `| Distinct client-crash signatures active | ${stats.crashGroupsActive} |`,
      `| New crash signatures first seen | ${stats.crashGroupsNew} |`,
      '',
      stats.crashGroupsNew > 0
        ? '> New crash signatures mean customers hit errors the store has not seen before — investigate the admin console\'s Crash Reports section.'
        : '> Zero new crash signatures — no novel customer-facing errors this day.',
    );
  }

  const statuses = Object.entries(stats.statusBreakdown || {}).sort((a, b) => b[1] - a[1]);
  if (statuses.length) {
    lines.push('', '## Order Status Breakdown', '', '| Status | Orders |', '|--------|--------|');
    for (const [status, count] of statuses) {
      lines.push(`| ${status} | ${count} |`);
    }
  }

  if (stats.topProducts.length) {
    lines.push('', '## Top Products (units sold)', '', '| Product | Units |', '|---------|-------|');
    for (const row of stats.topProducts) {
      lines.push(`| ${row.name} | ${row.units} |`);
    }
  }

  lines.push('', '---', '', `Exported from EcommerceMonorepo at ${now}.`, '');
  return lines.join('\n');
}

function validateRepo(repo) {
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo);
}

async function githubError(res) {
  let message = `GitHub API returned ${res.status}`;
  try {
    const json = await res.json();
    if (json?.message && typeof json.message === 'string') {
      message += `: ${json.message}`;
    }
  } catch {
    // Keep the status-only message.
  }
  return new Error(message);
}

async function writeWikiMarkdownToGitHub(markdown, dateIso) {
  const token = (process.env.JOS_WIKI_GITHUB_TOKEN || '').trim();
  const repo = (process.env.JOS_WIKI_REPO || '').trim();
  const branch = (process.env.JOS_WIKI_BRANCH || 'master').trim() || 'master';
  if (!token || !repo) {
    throw new Error('JOS wiki export is not configured: set JOS_WIKI_GITHUB_TOKEN and JOS_WIKI_REPO');
  }
  if (!validateRepo(repo)) {
    throw new Error('JOS_WIKI_REPO must be in owner/repository form');
  }

  const relPath = wikiPathForDate(dateIso);
  const encodedPath = relPath.split('/').map(encodeURIComponent).join('/');
  const headers = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'Content-Type': 'application/json',
    'User-Agent': 'nutrinuts-wiki-export',
  };

  let sha;
  const existing = await withTimeout(fetch(`${GITHUB_API}/repos/${repo}/contents/${encodedPath}?ref=${encodeURIComponent(branch)}`, { headers }), GATEWAY_TIMEOUT_MS, 'GitHub contents read');
  if (existing.ok) {
    const json = await existing.json();
    if (typeof json?.sha === 'string') sha = json.sha;
  } else if (existing.status !== 404) {
    throw await githubError(existing);
  }

  const body = {
    message: `docs: business digest ${dayKey(dateIso)}`,
    content: Buffer.from(markdown, 'utf8').toString('base64'),
    branch,
  };
  if (sha) body.sha = sha;

  const write = await withTimeout(fetch(`${GITHUB_API}/repos/${repo}/contents/${encodedPath}`, {
    method: 'PUT',
    headers,
    body: JSON.stringify(body),
  }), GATEWAY_TIMEOUT_MS, 'GitHub contents write');
  if (!write.ok) throw await githubError(write);
  const json = await write.json();
  return {
    path: relPath,
    url: json?.content?.html_url,
    commitUrl: json?.commit?.html_url,
  };
}

module.exports = {
  buildBusinessDigestMarkdown,
  writeWikiMarkdownToGitHub,
  wikiPathForDate,
};
