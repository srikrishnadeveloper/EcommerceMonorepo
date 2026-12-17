// Backfill slugs for products created before the slug field existed. Runs
// automatically once at server startup (zero-touch: no manual migration step
// after deploy), and remains safe to re-run standalone — products that
// already have slugs are skipped.
const mongoose = require('mongoose');

async function backfillProductSlugs() {
  const Product = require('../src/models/Product');
  const missing = await Product.find({ $or: [{ slug: { $exists: false } }, { slug: null }, { slug: '' }] });
  if (!missing.length) return 0;
  let updated = 0;
  for (const product of missing) {
    try {
      await product.save(); // pre-save hook generates the slug with collision handling
      updated += 1;
    } catch (err) {
      console.error(`slug backfill failed for ${product._id}: ${err.message}`);
    }
  }
  console.log(`Backfilled slugs for ${updated}/${missing.length} product(s)`);
  return updated;
}

module.exports = { backfillProductSlugs };

if (require.main === module) {
  (async () => {
    const uri = process.env.DATABASE;
    if (!uri) { console.error('DATABASE env var required'); process.exit(1); }
    await mongoose.connect(uri);
    await backfillProductSlugs();
    await mongoose.disconnect();
  })().catch((e) => { console.error(e.message); process.exit(1); });
}
