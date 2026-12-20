// Shared library-compression core — used by both the ops script
// (scripts/compress-image-library.js) and the superadmin-triggered endpoint.
// The catalog seeded before compression existed still serves multi-megabyte
// PNG originals; on mobile data this dominated every page load. Names are
// preserved exactly: product records reference them, and the serve path sets
// Content-Type from the database record, so webp bytes behind a legacy .png
// name still render correctly.
//
// Idempotent: already-webp records at or under the target size are skipped.
// Animated GIFs are never touched (flattening would destroy them).

const sharp = require('sharp');

// mongodb driver deserializes binary fields as BSON Binary, not Buffer —
// sharp rejects them ("Unsupported input"). Normalize: full buffers written
// by the upload/seed paths deserialize with position === byte length.
function asBuffer(data) {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data.buffer) return Buffer.from(data.buffer.subarray(0, data.position ?? data.buffer.length));
  return null;
}

// db: a connected mongodb driver db handle (mongoose.connection.db).
// apply: when false, nothing is written — the report says what WOULD happen.
// Returns { totalBefore, totalAfter, converted, skipped, failed, results[] }.
async function compressLibrary(db, { apply = false } = {}) {
  const images = await db.collection('images').find({}).project({ name: 1, contentType: 1, size: 1, data: 1, compressed: 1 }).toArray();

  let totalBefore = 0;
  let totalAfter = 0;
  let converted = 0;
  let skipped = 0;
  let failed = 0;
  const results = [];

  for (const img of images) {
    const buf = asBuffer(img.data);
    const before = buf ? buf.length : (typeof img.size === 'number' ? img.size : 0);
    totalBefore += before;
    if (!buf) {
      skipped += 1;
      results.push({ name: img.name, outcome: 'skipped', reason: 'no data buffer', before });
      continue;
    }
    if (img.contentType === 'image/gif') {
      skipped += 1;
      totalAfter += before;
      results.push({ name: img.name, outcome: 'skipped', reason: 'animated gif preserved', before });
      continue;
    }
    if (img.compressed === true || (img.contentType === 'image/webp' && before <= 200 * 1024)) {
      skipped += 1;
      totalAfter += before;
      results.push({ name: img.name, outcome: 'skipped', reason: 'already optimal', before });
      continue;
    }
    try {
      const compressed = await sharp(buf, { failOn: 'none' })
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      if (compressed.length >= before) {
        skipped += 1;
        totalAfter += before;
        results.push({ name: img.name, outcome: 'skipped', reason: 'compression would not shrink', before });
        continue;
      }
      totalAfter += compressed.length;
      converted += 1;
      if (apply) {
        await db.collection('images').updateOne(
          { _id: img._id },
          { $set: { data: compressed, contentType: 'image/webp', size: compressed.length, compressed: true } }
        );
      }
      results.push({ name: img.name, outcome: apply ? 'converted' : 'would-convert', before, after: compressed.length });
    } catch (err) {
      failed += 1;
      totalAfter += before;
      results.push({ name: img.name, outcome: 'failed', reason: err.message, before });
    }
  }

  return { totalBefore, totalAfter, converted, skipped, failed, scanned: images.length, results };
}

module.exports = { compressLibrary };
