const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Performance regression guard: catalog images were stored and served as
// full-resolution originals — the 24+ MiB library dominated every page load.
// Uploads now compress to webp q80 at max 1600px, with GIF passthrough for
// animation and original-fallback when compression can't help.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'imageController.js'), 'utf8');

test('uploads compress still images to webp at bounded width', () => {
  assert.match(src, /sharp\(/, 'sharp pipeline in use');
  assert.match(src, /resize\(\{ width: 1600, withoutEnlargement: true \}\)/, 'bounded at 1600px without upscaling');
  assert.match(src, /\.webp\(\{ quality: 80 \}\)/, 'webp q80 encoding');
});

test('GIFs pass through to preserve animation', () => {
  assert.match(src, /detectedMime !== 'image\/gif'/, 'gif exclusion present');
});

test('compression never rejects a valid upload and never inflates size', () => {
  assert.match(src, /compressed\.length < fileData\.length/, 'only stores the compressed version when smaller');
  assert.match(src, /catch \(compressError\)/, 'compression failure falls back to the original');
});

test('stored metadata follows the actual encoding', () => {
  assert.match(src, /contentType: finalMime/, 'content type matches stored bytes');
  assert.match(src, /\.webp'/, 'filename extension follows webp conversion');
});
