const test = require('node:test');
const assert = require('node:assert/strict');

// Functional validation of the startup image-compression migration. The
// source-regex pins in image-compression.test.js prove the code shape; this
// suite proves the behavior: real PNG bytes in, webp out, names preserved,
// small images untouched, second pass a no-op. Production's 25MB legacy
// library depends on this exact machinery running at first boot.

test('migration recompresses oversized png/jpeg to webp in place', async (t) => {
  const mongoose = require('mongoose');
  const sharp = require('sharp');
  // The migration reads through the default mongoose connection (exactly as
  // production boots it), so the test must write through the same one.
  await mongoose.connect(process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci');
  const conn = mongoose.connection;
  try {
    const Image = require('../src/models/Image');
    const marker = `migration-test-${Date.now()}`;
    const bigName = `${marker}-big.png`;
    const smallName = `${marker}-small.png`;

    // Noise-filled images compress poorly as png, exercising the real path.
    const bigPng = await sharp({
      create: { width: 2000, height: 1500, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 30 } }
    }).png().toBuffer();
    assert.ok(bigPng.length > 300 * 1024, `fixture must exceed migration threshold, got ${bigPng.length}`);
    const smallPng = await sharp({
      create: { width: 32, height: 32, channels: 3, noise: { type: 'gaussian', mean: 128, sigma: 10 } }
    }).png().toBuffer();
    assert.ok(smallPng.length < 300 * 1024, 'small fixture below threshold');

    await Image.create([
      { name: bigName, data: bigPng, contentType: 'image/png', size: bigPng.length },
      { name: smallName, data: smallPng, contentType: 'image/png', size: smallPng.length },
    ]);

    const { runImageCompressionMigration } = require('../src/utils/imageCompressionMigration');
    await runImageCompressionMigration();

    const big = await Image.findOne({ name: bigName });
    assert.ok(big, 'big image still present');
    assert.equal(big.contentType, 'image/webp', 'content type becomes webp');
    assert.equal(big.name, bigName, 'filename unchanged — product references survive');
    assert.ok(big.size < bigPng.length / 3, `dramatically smaller: ${bigPng.length} -> ${big.size}`);
    assert.ok(big.data.length === big.size, 'size metadata matches stored bytes');
    // webp magic: RIFF....WEBP
    assert.equal(big.data.slice(0, 4).toString('ascii'), 'RIFF');
    assert.equal(big.data.slice(8, 12).toString('ascii'), 'WEBP');
    // and the bytes actually decode as a valid bounded webp
    const meta = await sharp(big.data).metadata();
    assert.ok(meta.width <= 1600, 'bounded at 1600px');

    const small = await Image.findOne({ name: smallName });
    assert.equal(small.contentType, 'image/png', 'small images untouched');
    assert.equal(small.size, smallPng.length, 'small image bytes unchanged');

    // Idempotency: a second pass must find nothing to convert.
    await runImageCompressionMigration();
    const bigAfter = await Image.findOne({ name: bigName });
    assert.equal(bigAfter.size, big.size, 'second pass is a no-op');

    await Image.deleteMany({ name: { $in: [bigName, smallName] } });
  } finally {
    await mongoose.disconnect();
  }
});
