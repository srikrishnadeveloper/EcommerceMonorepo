// Disaster-recovery restore — the counterpart to backup-mongo.js. Reads the
// EJSON exports and inserts them into the target database, preserving _ids.
//
// SAFETY MODEL (deliberately strict — this runs exactly once per disaster):
//   - refuses to run if any target collection already has documents, unless
//     --force is passed (restore-into-live is how disasters get worse)
//   - decrypts nothing itself: decrypt the artifact first (see runbook)
//   - validates the manifest format before writing anything
//   - reports per-collection inserted counts and cross-checks the manifest
//
// Usage:
//   DATABASE=mongodb+srv://... node scripts/restore-mongo.js <backupdir> [--force]
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { EJSON } = require('bson');

(async () => {
  const uri = process.env.DATABASE;
  if (!uri) { console.error('DATABASE env var required'); process.exit(1); }
  const dir = process.argv[2];
  const force = process.argv.includes('--force');
  if (!dir || !fs.existsSync(path.join(dir, 'manifest.json'))) {
    console.error('usage: node scripts/restore-mongo.js <backupdir> [--force] — manifest.json not found');
    process.exit(1);
  }

  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json')));
  if (manifest.format !== 'ejson-v1') {
    console.error(`unsupported backup format: ${manifest.format || 'legacy plain-json (pre-ejson)'} — legacy backups need manual type revival, see runbook`);
    process.exit(1);
  }

  const incomplete = Object.entries(manifest.collections)
    .filter(([, result]) => typeof result !== 'number')
    .map(([name]) => name);
  if (incomplete.length) {
    console.error(`refusing incomplete backup manifest; failed/unknown collections: ${incomplete.join(', ')}`);
    process.exit(1);
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;

  const collections = Object.keys(manifest.collections);
  if (!force) {
    for (const name of collections) {
      const existing = await db.collection(name).countDocuments();
      if (existing > 0) {
        console.error(`refusing: collection '${name}' already has ${existing} documents. Restoring into a non-empty database merges disaster into disaster. Pass --force only if you are certain.`);
        await mongoose.disconnect();
        process.exit(1);
      }
    }
  }

  const report = {};
  for (const name of collections) {
    const file = path.join(dir, `${name}.json`);
    if (!fs.existsSync(file)) { report[name] = 'missing file'; continue; }
    const docs = EJSON.parse(fs.readFileSync(file));
    if (docs.length === 0) { report[name] = 0; continue; }
    try {
      const result = await db.collection(name).insertMany(docs, { ordered: false });
      report[name] = result.insertedCount;
    } catch (e) {
      report[name] = `error after partial insert: ${e.message}`;
    }
  }

  console.log('restored:', JSON.stringify(report));
  const mismatches = collections.filter((n) => report[n] !== manifest.collections[n]);
  if (mismatches.length) {
    console.error('count mismatches vs manifest:', mismatches.join(', '));
    process.exitCode = 1;
  } else {
    console.log('all collection counts match the manifest');
  }
  await mongoose.disconnect();
})().catch((e) => { console.error('restore failed:', e.message); process.exit(1); });
