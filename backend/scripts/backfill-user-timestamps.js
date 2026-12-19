// Backfill createdAt/updatedAt for users created before the schema carried
// timestamps (fixed 2026-12-19 — without them customer analytics silently
// counted zero new customers). ObjectIds embed their creation second, so the
// backfill is exact for mongo-generated ids, not an approximation.
// Usage: DATABASE=mongodb://... node scripts/backfill-user-timestamps.js
const mongoose = require('mongoose');

(async () => {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const missing = await db.collection('users').find({ createdAt: { $exists: false } }).toArray();
  let backfilled = 0;
  for (const user of missing) {
    const ts = user._id.getTimestamp ? user._id.getTimestamp() : null;
    if (!ts) continue;
    await db.collection('users').updateOne(
      { _id: user._id },
      { $set: { createdAt: ts, updatedAt: ts } }
    );
    backfilled += 1;
  }
  console.log(`users missing createdAt: ${missing.length}, backfilled: ${backfilled}`);
  await mongoose.disconnect();
})();
