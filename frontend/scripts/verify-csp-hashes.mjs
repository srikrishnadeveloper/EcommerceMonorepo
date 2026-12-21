// CSP hash drift guard. vercel.json pins sha256 hashes of the two inline
// bootstrap scripts in index.html. If a vite/plugin/index.html change ever
// alters those scripts without updating the hashes, production ships a blank
// page — scripts blocked by the site's own CSP. This script recomputes the
// hashes from the built dist/index.html and fails the build on drift.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const html = readFileSync('dist/index.html', 'utf8');
const config = JSON.parse(readFileSync('vercel.json', 'utf8'));

const cspEntry = config.headers
  .flatMap((h) => h.headers)
  .find((h) => h.key === 'Content-Security-Policy');
if (!cspEntry) {
  console.error('verify-csp-hashes: no Content-Security-Policy in vercel.json');
  process.exit(1);
}
const pinned = new Set(
  [...cspEntry.value.matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]),
);
if (pinned.size === 0) {
  console.error('verify-csp-hashes: CSP contains no sha256 script hashes — nothing to verify');
  process.exit(1);
}

const inlineScripts = [...html.matchAll(/<script(?![^>]*\bsrc\b)[^>]*>([\s\S]*?)<\/script>/g)]
  .map((m) => m[1])
  .filter((s) => s.trim().length > 0);

if (inlineScripts.length === 0) {
  console.error('verify-csp-hashes: no inline scripts in dist/index.html but CSP pins hashes — stale policy');
  process.exit(1);
}

const actual = inlineScripts.map(
  (s) => createHash('sha256').update(s, 'utf8').digest('base64'),
);

const missing = actual.filter((h) => !pinned.has(h));
const stale = [...pinned].filter((h) => !actual.includes(h));

if (missing.length || stale.length) {
  console.error('verify-csp-hashes: DRIFT DETECTED — inline scripts no longer match vercel.json CSP');
  if (missing.length) console.error('  scripts served but not whitelisted:', missing.map((h) => `sha256-${h}`).join(' '));
  if (stale.length) console.error('  whitelisted but no longer served:', stale.map((h) => `sha256-${h}`).join(' '));
  console.error('  update the script-src hashes in vercel.json or the site will render blank');
  process.exit(1);
}
console.log(`verify-csp-hashes: ${actual.length} inline script hashes match the CSP`);
