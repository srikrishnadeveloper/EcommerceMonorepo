// Backup coverage pin. The 2026-12-24 gap: the export covered 9 of 23 durable
// collections — a restore would have silently dropped the suppression list,
// consent records, payment config, and notification pipelines. Any future
// model that lands without a backup decision must fail this suite.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const backupSrc = fs.readFileSync(path.join(__dirname, '../scripts/backup-mongo.js'), 'utf8');
const modelsDir = path.join(__dirname, '../src/models');

// Collections deliberately excluded from backup, with the reason. Transient
// security state re-initializes correctly empty after a disaster.
const INTENTIONAL_EXCLUSIONS = new Map([
  ['AdminTokenBlacklist', 're-authenticating after a disaster is correct'],
  ['UserTokenBlacklist', 're-authenticating after a disaster is correct'],
  ['PendingVerification', 'transient signup state'],
  ['ClientError', 'diagnostic telemetry, not business data'],
]);

// The exact collection name each model persists to, resolved through mongoose
// itself rather than a reimplemented pluralizer — a reimplemented rule is how
// pins drift from truth.
const collectionNamesFor = (modelFile) => {
  const mongoose = require('mongoose');
  const before = new Set(Object.keys(mongoose.models));
  require(path.join(modelsDir, modelFile));
  // One file can register several models (Analytics.js registers six) — every
  // one of them is a backup decision, not just the first.
  return Object.keys(mongoose.models)
    .filter((k) => !before.has(k))
    .map((k) => mongoose.models[k].collection.name);
};

test('every durable model collection is covered by the backup export', () => {
  const files = fs.readdirSync(modelsDir).filter((f) => f.endsWith('.js'));
  const missing = [];
  for (const file of files) {
    const model = file.replace(/\.js$/, '');
    if (INTENTIONAL_EXCLUSIONS.has(model)) continue;
    for (const collection of collectionNamesFor(file)) {
      if (!backupSrc.includes(`'${collection}'`)) {
        missing.push(`${model} (actual collection '${collection}')`);
      }
    }
  }
  assert.deepStrictEqual(missing, [],
    `models without backup coverage — either add to COLLECTIONS in backup-mongo.js or record an intentional exclusion: ${missing.join(', ')}`);
});

test('every intentional exclusion still exists as a model (no stale exclusions)', () => {
  const models = new Set(fs.readdirSync(modelsDir).map((f) => f.replace(/\.js$/, '')));
  const stale = [...INTENTIONAL_EXCLUSIONS.keys()].filter((m) => !models.has(m));
  assert.deepStrictEqual(stale, [], `stale exclusions: ${stale.join(', ')}`);
});
