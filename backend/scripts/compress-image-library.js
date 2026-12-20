#!/usr/bin/env node

// Ops-entry wrapper around the shared compression core (src/utils/imageCompression.js).
// The same core backs the superadmin UI endpoint — the two paths can never diverge.
// Default is a dry run. Pass --apply to write.

require('dotenv').config();
const mongoose = require('mongoose');
const { compressLibrary } = require('../src/utils/imageCompression');

const APPLY = process.argv.includes('--apply');

async function main() {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var is required');
    process.exit(2);
  }
  await mongoose.connect(uri);
  const report = await compressLibrary(mongoose.connection.db, { apply: APPLY });
  for (const row of report.results) {
    if (row.outcome === 'converted' || row.outcome === 'would-convert') {
      console.log(`${APPLY ? 'APPLIED' : 'WOULD'} ${row.name}: ${(row.before / 1024).toFixed(0)} KiB → ${(row.after / 1024).toFixed(0)} KiB (${Math.round((1 - row.after / row.before) * 100)}% smaller)`);
    } else if (row.outcome === 'failed') {
      console.error(`FAIL ${row.name} — ${row.reason} (left untouched)`);
    }
  }
  console.log(`\nLibrary: ${(report.totalBefore / 1024 / 1024).toFixed(1)} MiB → ${(report.totalAfter / 1024 / 1024).toFixed(1)} MiB; ${report.converted} converted, ${report.skipped} skipped, ${report.failed} failed`);
  if (!APPLY && report.converted > 0) console.log('Dry run — re-run with --apply to write.');
  await mongoose.disconnect();
  process.exit(report.failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(2); });
