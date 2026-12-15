const crypto = require('crypto');

const OTP_MAX_ATTEMPTS = 5;

function generateOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

function hashOtp(otp) {
  return crypto.createHash('sha256').update(String(otp || '')).digest('hex');
}

function otpMatches(storedHash, otp) {
  const candidate = hashOtp(otp);
  try {
    const a = Buffer.from(String(storedHash || ''), 'hex');
    const b = Buffer.from(candidate, 'hex');
    return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

module.exports = {
  OTP_MAX_ATTEMPTS,
  generateOtp,
  hashOtp,
  otpMatches,
};
