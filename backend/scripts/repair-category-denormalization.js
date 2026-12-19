// Repair script: re-denormalize the product `category` display-name field from
// the canonical `categoryId` reference.
//
// Why: products carry a denormalized `category` string (display/search) beside
// the canonical ObjectId `categoryId`. Legacy/seed writes sometimes stored the
// hex id (or worse) in `category` instead of the category name — admin product
// cards then render raw hex strings (found in first admin browser audit
// 2026-12-19). The create/update write paths are correct today; this repairs
// existing rows.
//
// Usage: DATABASE=mongodb://... node scripts/repair-category-denormalization.js
// Add --dry to report without writing.
require('dotenv').config();
const mongoose = require('mongoose');

const run = async () => {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var required');
    process.exit(1);
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;
  const dry = process.argv.includes('--dry');

  const products = await db.collection('products').find({ categoryId: { $exists: true } }).toArray();
  let repaired = 0, alreadyOk = 0, orphan = 0;
  for (const p of products) {
    const cat = await db.collection('categories').findOne({ _id: new mongoose.Types.ObjectId(String(p.categoryId)) });
    if (!cat) {
      orphan++;
      console.log(`  orphan: product ${p._id} references missing category ${p.categoryId}`);
      continue;
    }
    if (p.category === cat.name) { alreadyOk++; continue; }
    console.log(`  repair: "${String(p.category).slice(0, 40)}" -> "${cat.name}" (${p.name || p._id})`);
    if (!dry) {
      await db.collection('products').updateOne({ _id: p._id }, { $set: { category: cat.name } });
    }
    repaired++;
  }
  console.log(`${dry ? '[dry] ' : ''}repaired: ${repaired}, already correct: ${alreadyOk}, orphaned refs: ${orphan}`);
  await mongoose.disconnect();
};

run().catch((e) => { console.error(e); process.exit(1); });
