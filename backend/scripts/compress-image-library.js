#!/usr/bin/env node

// Recompresses the existing MongoDB image library with the same pipeline new
// uploads get (webp q80, max 1600px). The catalog seeded before compression
// existed still serves multi-megabyte PNG originals — on mobile data this
// dominated every page load. Names are preserved exactly: product records
// reference them, and the serve path sets Content-Type from the database
// record, so webp bytes behind a legacy .png name still render correctly.
//
// Default is a dry run. Pass --apply to write. Idempotent: already-webp
// records at or under the target size are skipped.

require('dotenv').config();
const mongoose = require('mongoose');
const sharp = require('sharp');

const APPLY = process.argv.includes('--apply');

// mongodb driver deserializes binary fields as BSON Binary, not Buffer —
// sharp rejects them ("Unsupported input"). Normalize: full buffers written
// by the upload/seed paths deserialize with position === byte length.
function asBuffer(data) {
  if (!data) return null;
  if (Buffer.isBuffer(data)) return data;
  if (data.buffer) return Buffer.from(data.buffer.subarray(0, data.position ?? data.buffer.length));
  return null;
}

async function main() {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var is required');
    process.exit(2);
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  const images = await db.collection('images').find({}).project({ name: 1, contentType: 1, size: 1, data: 1 }).toArray();
  console.log(`${images.length} image records in library`);

  let totalBefore = 0;
  let totalAfter = 0;
  let converted = 0;
  let skipped = 0;
  let failed = 0;

  for (const img of images) {
    const buf = asBuffer(img.data);
    const before = buf ? buf.length : (typeof img.size === 'number' ? img.size : 0);
    totalBefore += before;
    if (!buf) { skipped += 1; console.log(`SKIP ${img.name} — no data buffer`); continue; }
    if (img.contentType === 'image/gif') { skipped += 1; totalAfter += before; continue; } // animation preservation rule
    if (img.contentType === 'image/webp' && before <= 200 * 1024) { skipped += 1; totalAfter += before; continue; } // already optimal
    try {
      const compressed = await sharp(buf, { failOn: 'none' })
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      if (compressed.length >= before) {
        skipped += 1;
        totalAfter += before;
        console.log(`SKIP ${img.name} — compression would not shrink (${(before / 1024).toFixed(0)} KiB)`);
        continue;
      }
      totalAfter += compressed.length;
      converted += 1;
      console.log(`${APPLY ? 'APPLIED' : 'WOULD'} ${img.name}: ${(before / 1024).toFixed(0)} KiB → ${(compressed.length / 1024).toFixed(0)} KiB (${Math.round((1 - compressed.length / before) * 100)}% smaller)`);
      if (APPLY) {
        await db.collection('images').updateOne(
          { _id: img._id },
          { $set: { data: compressed, contentType: 'image/webp', size: compressed.length } }
        );
      }
    } catch (err) {
      failed += 1;
      totalAfter += before;
      console.error(`FAIL ${img.name} — ${err.message} (left untouched)`);
    }
  }

  console.log(`\nLibrary: ${(totalBefore / 1024 / 1024).toFixed(1)} MiB → ${(totalAfter / 1024 / 1024).toFixed(1)} MiB; ${converted} converted, ${skipped} skipped, ${failed} failed`);
  if (!APPLY && converted > 0) console.log('Dry run — re-run with --apply to write.');
  await mongoose.disconnect();
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => { console.error(err); process.exit(2); });
