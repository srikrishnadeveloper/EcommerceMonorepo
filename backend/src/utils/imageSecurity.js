const path = require('path');

const IMAGE_MIME_EXTENSIONS = {
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
};

function isAllowedImageMime(mimetype) {
  return Object.prototype.hasOwnProperty.call(IMAGE_MIME_EXTENSIONS, mimetype);
}

function extensionForImageMime(mimetype) {
  return IMAGE_MIME_EXTENSIONS[mimetype] || '';
}

function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buffer.subarray(0, 6).toString('ascii') === 'GIF87a' || buffer.subarray(0, 6).toString('ascii') === 'GIF89a') return 'image/gif';
  if (buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

function safeImageDiskPath(imagesRoot, filename) {
  if (!filename || filename !== path.basename(filename)) return null;
  const root = path.resolve(imagesRoot);
  const resolved = path.resolve(root, filename);
  if (!resolved.startsWith(root + path.sep)) return null;
  return resolved;
}

module.exports = {
  IMAGE_MIME_EXTENSIONS,
  isAllowedImageMime,
  extensionForImageMime,
  detectImageMime,
  safeImageDiskPath,
};
