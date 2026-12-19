// Disaster-recovery export of the production database. Atlas M0 (free tier)
// has NO automated backups — one bad write or account issue loses every order,
// product and customer record. This exports the critical collections as JSON,
// which the workflow then encrypts before storing as an artifact.
//
// Usage: DATABASE=mongodb+srv://... node scripts/backup-mongo.js <outdir>
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');

const COLLECTIONS = ['orders', 'products', 'users', 'categories', 'siteconfigs', 'contactinquiries', 'reviews', 'coupons'];

(async () => {
  const uri = process.env.DATABASE;
  if (!uri) { console.error('DATABASE env var required'); process.exit(1); }
  const outdir = process.argv[2] || '/tmp/mongo-backup';
  fs.mkdirSync(outdir, { recursive: true });
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
  const db = mongoose.connection.db;
  const manifest = { exportedAt: new Date().toISOString(), collections: {} };
  for (const name of COLLECTIONS) {
    try {
      const docs = await db.collection(name).find({}).toArray();
      // Never export password hashes or access-token hashes — the backup is
      // for business continuity, not credential transport. Orders keep
      // customer details (that IS the business data) but lose token hashes.
      const scrubbed = docs.map((d) => {
        const copy = { ...d };
        delete copy.password;
        delete copy.guestAccessTokenHash;
        delete copy.passwordResetToken;
        delete copy.passwordResetExpires;
        delete copy.otp;
        return copy;
      });
      // EJSON (extended JSON) preserves BSON types — ObjectId/Date round-trip
      // exactly, which plain JSON would silently flatten to strings and break
      // the app on restore. Format versioned in the manifest.
      const { EJSON } = require('bson');
      fs.writeFileSync(path.join(outdir, `${name}.json`), EJSON.stringify(scrubbed));
      manifest.collections[name] = docs.length;
    } catch (e) {
      manifest.collections[name] = `error: ${e.message}`;
    }
  }
  manifest.format = 'ejson-v1';
  fs.writeFileSync(path.join(outdir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log('exported:', JSON.stringify(manifest.collections));
  await mongoose.disconnect();
  process.exit(0);
})().catch((e) => { console.error('backup failed:', e.message); process.exit(1); });
