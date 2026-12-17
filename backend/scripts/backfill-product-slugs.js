// One-off migration: backfill slugs for products created before the slug
// field existed. Safe to re-run — products that already have slugs are
// skipped. Run with: DATABASE=<uri> node scripts/backfill-product-slugs.js
const mongoose = require('mongoose');

(async () => {
  const uri = process.env.DATABASE;
  if (!uri) { console.error('DATABASE env var required'); process.exit(1); }
  await mongoose.connect(uri);
  const Product = require('../src/models/Product');
  const missing = await Product.find({ $or: [{ slug: { $exists: false } }, { slug: null }, { slug: '' }] });
  console.log(`Found ${missing.length} product(s) without slugs`);
  let updated = 0;
  for (const product of missing) {
    try {
      await product.save(); // pre-save hook generates the slug with collision handling
      updated += 1;
      console.log(`  ${product.name} -> ${product.slug}`);
    } catch (err) {
      console.error(`  FAILED for ${product._id}: ${err.message}`);
    }
  }
  console.log(`Backfilled ${updated}/${missing.length}`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e.message); process.exit(1); });
