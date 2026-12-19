// Backfill slugs for products created before the slug field existed. Runs
// automatically once at server startup (zero-touch: no manual migration step
// after deploy), and remains safe to re-run standalone — products that
// already have slugs are skipped.
//
// Writes use updateOne with the shared generator, NOT document.save():
// revalidating legacy production documents against today's schema fails on
// fields that did not exist when those products were created (proven
// 2026-12-19 — every legacy-shaped product was skipped and the "automatic"
// migration silently migrated nothing).
const mongoose = require('mongoose');

async function backfillProductSlugs() {
  const Product = require('../src/models/Product');
  const missing = await Product.find({ $or: [{ slug: { $exists: false } }, { slug: null }, { slug: '' }] });
  if (!missing.length) return 0;
  let updated = 0;
  for (const product of missing) {
    try {
      const slug = await Product.generateUniqueProductSlug(product._id, product.name);
      const result = await Product.updateOne({ _id: product._id }, { $set: { slug } });
      if (result.modifiedCount === 1) updated += 1;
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
