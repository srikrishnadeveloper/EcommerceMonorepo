// Disaster-recovery export of the production database. Atlas M0 (free tier)
// has NO automated backups — one bad write or account issue loses every order,
// product, customer record, and durable catalog image. This exports the critical
// collections as EJSON,
// which the workflow then encrypts before storing as an artifact.
//
// Usage: DATABASE=mongodb+srv://... node scripts/backup-mongo.js <outdir>
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const { EJSON } = require('bson');

// Everything durable the business cannot afford to lose. The original list
// covered only the commerce core — a restore would have silently dropped the
// email suppression list (re-emailing unsubscribed users is a spam-law
// violation), newsletter consent records, payment configuration, the restock
// and price-drop notification pipelines customers signed up for, campaign
// audit history, and every analytics aggregate. Transient/security-state
// collections are deliberately excluded: checkoutguards (TTL anti-double-submit),
// token blacklists (re-authenticating after a disaster is correct), and
// pendingverifications (transient signup state).
const COLLECTIONS = [
  'orders', 'products', 'users', 'categories', 'siteconfigs', 'contactinquiries',
  'reviews', 'coupons', 'images', 'admins',
  'emailsuppressions', 'newslettersubscriptions', 'paymentsettings',
  'backinstocksubscriptions', 'pricedropalerts', 'abandonedcartreminders',
  'emailcampaigns', 'customeranalytics', 'dailyanalytics', 'geographicanalytics',
  'productanalytics', 'inventoryanalytics', 'analyticsevents',
];

// Never export password hashes/confirmation residue, OTP material,
// access-token hashes, or credential-shaped nested keys — the backup is for
// business continuity, not credential transport. Six-digit OTP hashes remain
// trivially brute-forceable because their input space is small.
const CREDENTIAL_FIELDS = [
  'password',
  'passwordConfirm',
  'guestAccessTokenHash',
  'passwordResetToken',
  'passwordResetExpires',
  'otp',
  'verificationOTP',
  'verificationOTPExpires',
];

// Site configuration and legacy user documents can carry credential-shaped
// keys below the document root. Mirror the public-config sensitive-key shape
// here as defense in depth: backups are encrypted customer-data artifacts, but
// they are still not a credential-transport mechanism. Exact OTP/reset fields
// are covered through CREDENTIAL_FIELDS at every depth.
const SENSITIVE_CREDENTIAL_KEY = /(?:password|passwd|secret|token|api[_-]?key|private[_-]?key|client[_-]?secret|refresh[_-]?token|access[_-]?token)/i;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

// passwordChangedAt is not credential material: it is the timestamp that
// invalidates JWTs issued before a password change. Dropping it during restore
// would silently weaken session invalidation, so preserve that known-safe
// security metadata while still scrubbing actual password/reset/OTP material.
const PRESERVED_SECURITY_METADATA = new Set(['passwordChangedAt']);

function isCredentialKey(key) {
  if (PRESERVED_SECURITY_METADATA.has(key)) return false;
  return CREDENTIAL_FIELDS.includes(key) || SENSITIVE_CREDENTIAL_KEY.test(key);
}

function scrubBackupValue(value) {
  if (Array.isArray(value)) return value.map(scrubBackupValue);
  if (!isPlainObject(value)) return value;

  const copy = {};
  for (const [key, child] of Object.entries(value)) {
    if (isCredentialKey(key)) continue;
    copy[key] = scrubBackupValue(child);
  }
  return copy;
}

function scrubBackupDocument(document) {
  return scrubBackupValue(document);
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
  scrubBackupValue,
  isCredentialKey,
  collectionErrors,
  backupExitCode,
  exportBackup,
};
