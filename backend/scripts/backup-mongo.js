// Disaster-recovery export of the production database. Atlas M0 (free tier)
// has NO automated backups — one bad write or account issue loses every order,
// product and customer record. This exports the critical collections as EJSON,
// which the workflow then encrypts before storing as an artifact.
//
// Usage: DATABASE=mongodb+srv://... node scripts/backup-mongo.js <outdir>
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { EJSON } = require('bson');

const COLLECTIONS = ['orders', 'products', 'users', 'categories', 'siteconfigs', 'contactinquiries', 'reviews', 'coupons'];

// Never export password hashes, OTP material, or access-token hashes — the
// backup is for business continuity, not credential transport. Six-digit OTP
// hashes remain trivially brute-forceable because their input space is small.
const CREDENTIAL_FIELDS = [
  'password',
  'guestAccessTokenHash',
  'passwordResetToken',
  'passwordResetExpires',
  'otp',
  'verificationOTP',
  'verificationOTPExpires',
];

function scrubBackupDocument(document) {
  const copy = { ...document };
  for (const field of CREDENTIAL_FIELDS) {
    delete copy[field];
  }
  return copy;
}

function collectionErrors(collections) {
  return Object.entries(collections)
    .filter(([, result]) => typeof result === 'string' && result.startsWith('error:'))
    .map(([name, result]) => `${name} (${result})`);
}

function backupExitCode(manifest) {
  return collectionErrors(manifest.collections).length ? 1 : 0;
}

async function exportBackup(uri, outdir) {
  fs.mkdirSync(outdir, { recursive: true });
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  try {
    const db = mongoose.connection.db;
    const manifest = {
      exportedAt: new Date().toISOString(),
      format: 'ejson-v1',
      collections: {},
    };
    for (const name of COLLECTIONS) {
      try {
        const docs = await db.collection(name).find({}).toArray();
        const scrubbed = docs.map(scrubBackupDocument);
        fs.writeFileSync(path.join(outdir, `${name}.json`), EJSON.stringify(scrubbed));
        manifest.collections[name] = docs.length;
      } catch (error) {
        manifest.collections[name] = `error: ${error.message}`;
      }
    }
    fs.writeFileSync(path.join(outdir, 'manifest.json'), JSON.stringify(manifest, null, 2));
    return manifest;
  } finally {
    await mongoose.disconnect();
  }
}

async function main() {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var required');
    return 1;
  }
  const outdir = process.argv[2] || '/tmp/mongo-backup';
  const manifest = await exportBackup(uri, outdir);
  console.log('exported:', JSON.stringify(manifest.collections));
  const errors = collectionErrors(manifest.collections);
  if (errors.length) {
    console.error(`backup incomplete; failed collections: ${errors.join(', ')}`);
    return 1;
  }
  return 0;
}

if (require.main === module) {
  main()
    .then((code) => process.exit(code))
    .catch((error) => {
      console.error('backup failed:', error.message);
      process.exit(1);
    });
}

module.exports = {
  COLLECTIONS,
  CREDENTIAL_FIELDS,
  scrubBackupDocument,
  collectionErrors,
  backupExitCode,
  exportBackup,
};
