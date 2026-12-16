// One-time-per-boot reconciliation of MongoDB image documents with the
// repo's optimized images directory. The seed pipeline copied uncompressed
// PNGs into Atlas; the repo copies are now losslessly compressed, and every
// visitor pays for the difference on image-heavy pages. Disk is the source
// of truth only for files that exist in BOTH places — admin-uploaded images
// (Mongo-only) are never touched, and disk-only files are left to the
// express.static fallback exactly as before.
const fs = require('fs').promises;
const path = require('path');

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

async function reconcileImagesWithDisk(Image, sharedImagesPath) {
  let scanned = 0;
  let updated = 0;
  try {
    const files = await fs.readdir(sharedImagesPath);
    for (const file of files) {
      if (!IMAGE_EXTENSIONS.has(path.extname(file).toLowerCase())) continue;
      scanned++;
      try {
        const existing = await Image.findOne({ name: file }).select('size').lean();
        if (!existing) continue; // disk-only: static fallback already serves it
        const diskData = await fs.readFile(path.join(sharedImagesPath, file));
        // Size-only comparison: compressed copies virtually always differ in
        // size from their originals, and after one refresh sizes match so
        // later boots are no-ops. Repo-named files have no edit-in-place flow
        // (admin uploads always generate fresh timestamped names), so a size
        // match is reliable evidence of identity here.
        if (existing.size === diskData.length) continue;
        const contentType = {
          '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
          '.webp': 'image/webp', '.gif': 'image/gif',
        }[path.extname(file).toLowerCase()];
        await Image.updateOne(
          { name: file },
          { $set: { data: diskData, contentType, size: diskData.length } }
        );
        updated++;
        console.log(`Image reconciliation: refreshed ${file} (${existing.size} -> ${diskData.length} bytes)`);
      } catch (fileError) {
        console.error(`Image reconciliation: skipping ${file}:`, fileError.message);
      }
    }
  } catch (err) {
    console.error('Image reconciliation scan failed:', err.message);
  }
  if (updated > 0) {
    console.log(`Image reconciliation complete: ${updated}/${scanned} Mongo image(s) refreshed from optimized disk copies`);
  }
}

module.exports = { reconcileImagesWithDisk };
