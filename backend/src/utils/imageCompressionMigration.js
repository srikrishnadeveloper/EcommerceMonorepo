// One-time lazy migration: recompress oversized stored images in place.
//
// Catalog images were stored as full-resolution PNG originals (1.6MB each,
// ~19MB per listing page on mobile). Upload-time compression only covers NEW
// uploads; the existing library stays huge forever without a migration. This
// runs in the background after server startup — one image at a time with a
// small yield, so a free-tier instance never spikes memory or blocks boot.
//
// Idempotent and self-limiting: already-webp or small images are skipped, so
// after the first complete pass every subsequent startup scans cheaply and
// finds nothing to do. Safe against interruption: each image is rewritten
// atomically per-document, so a crash mid-pass just resumes on next boot.

const BATCH_YIELD_MS = 250;
const SIZE_THRESHOLD_BYTES = 300 * 1024; // below this a recompress rarely pays

const runImageCompressionMigration = async () => {
  const Image = require('../models/Image');
  const sharp = require('sharp');

  let candidates;
  try {
    candidates = await Image.find({
      contentType: { $in: ['image/png', 'image/jpeg', 'image/jpg'] },
      size: { $gt: SIZE_THRESHOLD_BYTES }
    }).select('name size contentType');
  } catch (error) {
    console.error('Image compression migration scan failed:', error.message);
    return;
  }

  if (candidates.length === 0) return;
  console.log(`Image compression migration: ${candidates.length} oversized images to recompress`);

  let done = 0;
  let savedBytes = 0;
  for (const candidate of candidates) {
    try {
      // Fetch the full document only when processing it — the scan projection
      // keeps peak memory at one image at a time.
      const img = await Image.findById(candidate._id);
      if (!img || !img.data) continue;
      const compressed = await sharp(img.data, { failOn: 'none' })
        .rotate()
        .resize({ width: 1600, withoutEnlargement: true })
        .webp({ quality: 80 })
        .toBuffer();
      if (compressed.length < img.data.length) {
        // The lookup key is the exact filename — products reference
        // /images/kiwi-bowl.png by name, so the name MUST NOT change even
        // though the bytes are now webp. Browsers render by Content-Type.
        await Image.updateOne(
          { _id: img._id },
          { $set: { data: compressed, contentType: 'image/webp', size: compressed.length } }
        );
        savedBytes += img.data.length - compressed.length;
        done += 1;
      }
    } catch (error) {
      console.error(`Image compression migration: failed on ${candidate.name}:`, error.message);
    }
    await new Promise((resolve) => setTimeout(resolve, BATCH_YIELD_MS));
  }

  if (done > 0) {
    console.log(`Image compression migration: recompressed ${done} images, saved ${(savedBytes / 1048576).toFixed(1)} MiB`);
  }
};

module.exports = { runImageCompressionMigration };
