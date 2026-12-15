const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const {
  detectImageMime,
  extensionForImageMime,
  isAllowedImageMime,
  safeImageDiskPath,
} = require('../src/utils/imageSecurity');

test('image MIME allowlist excludes active SVG content', () => {
  assert.equal(isAllowedImageMime('image/png'), true);
  assert.equal(isAllowedImageMime('image/jpeg'), true);
  assert.equal(isAllowedImageMime('image/svg+xml'), false);
  assert.equal(extensionForImageMime('image/png'), '.png');
  assert.equal(extensionForImageMime('image/svg+xml'), '');
});

test('detectImageMime identifies common image magic bytes', () => {
  assert.equal(detectImageMime(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0])), 'image/jpeg');
  assert.equal(detectImageMime(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])), 'image/png');
  assert.equal(detectImageMime(Buffer.from('GIF89axxxxxx')), 'image/gif');
  assert.equal(detectImageMime(Buffer.from('RIFFxxxxWEBP')), 'image/webp');
  assert.equal(detectImageMime(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), null);
});

test('safeImageDiskPath rejects traversal and nested paths', () => {
  const root = path.resolve('/tmp/images-root');
  assert.equal(safeImageDiskPath(root, 'image.png'), path.join(root, 'image.png'));
  assert.equal(safeImageDiskPath(root, '../secret.txt'), null);
  assert.equal(safeImageDiskPath(root, 'nested/image.png'), null);
  assert.equal(safeImageDiskPath(root, ''), null);
});
