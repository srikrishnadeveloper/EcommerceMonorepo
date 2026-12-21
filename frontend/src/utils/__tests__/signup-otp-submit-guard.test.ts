import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, '..', '..', 'pages/SignupPage.jsx'), 'utf8');

describe('signup OTP double-submit guards', () => {
  it('uses a synchronous latch for send, verify, and resend OTP actions', () => {
    expect(source).toContain('const otpActionSubmittingRef = useRef(false);');
    expect(source.match(/if \(otpActionSubmittingRef\.current\) return;/g)).toHaveLength(3);
    expect(source.match(/otpActionSubmittingRef\.current = true;/g)).toHaveLength(3);
    expect(source.match(/otpActionSubmittingRef\.current = false;/g)).toHaveLength(3);
  });

  it('keeps the final account-signup latch independent after synchronous validation', () => {
    expect(source).toContain('const signupSubmittingRef = useRef(false);');
    expect(source.indexOf('formData.password !== formData.passwordConfirm')).toBeLessThan(source.indexOf('if (signupSubmittingRef.current) return;'));
  });
});
