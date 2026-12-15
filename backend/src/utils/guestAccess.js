const crypto = require('crypto');

const TOKEN_BYTES = 24; // 192 bits, hex-encoded as 48 characters

function generateGuestAccessToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

function hashGuestAccessToken(token) {
  return crypto.createHash('sha256').update(String(token || '')).digest('hex');
}

function isPlausibleGuestAccessToken(token) {
  return /^[a-f0-9]{48}$/i.test(String(token || ''));
}

function secureHexEqual(expected, actual) {
  try {
    const a = Buffer.from(String(expected || ''), 'hex');
    const b = Buffer.from(String(actual || ''), 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

function guestAccessTokenMatches(order, token) {
  if (!isPlausibleGuestAccessToken(token) || !order?.guestAccessTokenHash) return false;
  return secureHexEqual(order.guestAccessTokenHash, hashGuestAccessToken(token));
}

module.exports = {
  generateGuestAccessToken,
  hashGuestAccessToken,
  isPlausibleGuestAccessToken,
  guestAccessTokenMatches,
  secureHexEqual,
};
