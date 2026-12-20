#!/usr/bin/env node

// One-time migration: rewrite /images/*.png references to .webp in MongoDB
// product records and site-config documents. The filesystem images were
// converted 2026-12-20 (80% smaller — the storefront landing carried 28 MiB
// of PNGs on the money path); database records still pointing at .png would
// 404 after the PNG originals are removed. Idempotent: records already
// pointing at .webp are untouched. Dry-run by default, --apply to write.

require('dotenv').config();
const mongoose = require('mongoose');

const APPLY = process.argv.includes('--apply');

function rewriteValue(value) {
  if (typeof value !== 'string') return value;
  return value.replace(/(\/images\/[A-Za-z0-9._-]+)\.png/g, '$1.webp');
}

function rewriteDeep(node) {
  if (Array.isArray(node)) return node.map(rewriteDeep);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) out[k] = rewriteDeep(v);
    return out;
  }
  return rewriteValue(node);
}

function countPngRefs(node) {
  const s = JSON.stringify(node);
  const m = s.match(/\/images\/[A-Za-z0-9._-]+\.png/g);
  return m ? m.length : 0;
}

async function main() {
  const uri = process.env.DATABASE;
  if (!uri) { console.error('DATABASE env var is required'); process.exit(2); }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  let scanned = 0, needing = 0, updated = 0;
  for (const collName of ['products', 'siteconfigs']) {
    const coll = db.collection(collName);
    const docs = await coll.find({}).toArray();
    for (const doc of docs) {
      scanned += 1;
      const refs = countPngRefs(doc);
      if (refs === 0) continue;
      needing += 1;
      const rewritten = rewriteDeep(doc);
      delete rewritten._id;
      if (APPLY) {
        await coll.updateOne({ _id: doc._id }, { $set: rewritten });
        updated += 1;
      }
      console.log(`${APPLY ? 'APPLIED' : 'WOULD'} ${collName}/${doc._id} — ${refs} png ref(s)`);
    }
  }
  console.log(`\nscanned ${scanned} docs; ${needing} with png refs; ${updated} updated${APPLY ? '' : ' (dry run — re-run with --apply)'}`);
  await mongoose.disconnect();
}

main().catch((err) => { console.error(err); process.exit(2); });
