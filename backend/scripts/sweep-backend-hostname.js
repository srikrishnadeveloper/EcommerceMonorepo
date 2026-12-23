#!/usr/bin/env node
// One-pass backend-hostname sweep. When the Render service is recreated its
// hostname changes (fresh random suffix) — every hardcoded reference to the
// old host must move together or the storefront stays dark behind a healthy
// backend. Usage:
//   node backend/scripts/sweep-backend-hostname.js <old-host> <new-host>
// e.g. node backend/scripts/sweep-backend-hostname.js backend-ghv0 backend-ab12
// Run from the repo root. Rewrites all known references, prints each touch.
const fs = require('fs');
const path = require('path');

const [, , oldHost, newHost] = process.argv;
if (!oldHost || !newHost || /[^a-z0-9-]/.test(oldHost) || /[^a-z0-9-]/.test(newHost)) {
  console.error('usage: node sweep-backend-hostname.js <old-host> <new-host>  (hostnames without .onrender.com)');
  process.exit(1);
}

const repoRoot = path.resolve(__dirname, '..', '..');
const targets = [
  'frontend/vercel.json',
  'adminfrontend/vercel.json',
  'render.yaml',
  'frontend/api/sitemap.js',
  'frontend/api/product-og.js',
  'backend/scripts/verify-production-deploy.js',
  '.github/workflows/keep-warm.yml',
  '.github/workflows/production-staleness-guard.yml',
];

let touched = 0;
for (const rel of targets) {
  const file = path.join(repoRoot, rel);
  if (!fs.existsSync(file)) {
    console.log(`SKIP  ${rel} (missing)`);
    continue;
  }
  const before = fs.readFileSync(file, 'utf8');
  if (!before.includes(oldHost)) {
    console.log(`SKIP  ${rel} (no reference)`);
    continue;
  }
  const after = before.split(oldHost).join(newHost);
  fs.writeFileSync(file, after);
  const count = before.split(oldHost).length - 1;
  console.log(`SWEPT ${rel} (${count} reference${count === 1 ? '' : 's'})`);
  touched++;
}

// Repo-wide residue scan so nothing is missed silently
const { execSync } = require('child_process');
try {
  const residue = execSync(
    `grep -rl "${oldHost}" --include="*.json" --include="*.js" --include="*.ts" --include="*.yml" --include="*.yaml" . 2>/dev/null | grep -v node_modules | grep -v sweep-backend-hostname | head -10`,
    { cwd: repoRoot, encoding: 'utf8' }
  ).trim();
  if (residue) {
    console.log(`\nRESIDUE — manual review needed:\n${residue}`);
  } else {
    console.log('\nResidue scan clean — zero remaining references.');
  }
} catch { /* scan is best-effort */ }

console.log(`\n${touched} files swept. Next: commit, push, and verify https://nutrinuts-store-tan.vercel.app/api/health after the Vercel deploy lands.`);
