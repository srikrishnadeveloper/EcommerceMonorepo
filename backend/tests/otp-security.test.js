const test = require('node:test');
const assert = require('node:assert/strict');
const { OTP_MAX_ATTEMPTS, generateOtp, hashOtp, otpMatches } = require('../src/utils/otp');

test('generateOtp creates six-digit numeric codes', () => {
  for (let i = 0; i < 100; i += 1) {
    assert.match(generateOtp(), /^[0-9]{6}$/);
  }
});

test('otpMatches accepts only the exact OTP using hash comparison', () => {
  const otp = generateOtp();
  const stored = hashOtp(otp);
  assert.equal(otpMatches(stored, otp), true);
  assert.equal(otpMatches(stored, otp === '000000' ? '000001' : '000000'), false);
  assert.equal(otpMatches('', otp), false);
  assert.equal(otpMatches(stored, ''), false);
});

test('OTP attempt cap is intentionally low', () => {
  assert.equal(OTP_MAX_ATTEMPTS, 5);
});
