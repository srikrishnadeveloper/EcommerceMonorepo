import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const source = readFileSync(join(__dirname, '..', '..', 'components/AccountPage.tsx'), 'utf8');

describe('account password-change validation ordering', () => {
  it('rejects mismatched confirmation before any profile or password mutation', () => {
    const handlerStart = source.indexOf('const handleAccountSubmit');
    expect(handlerStart).toBeGreaterThan(-1);
    const handler = source.slice(handlerStart);

    const mismatchValidation = handler.indexOf('accountForm.newPassword !== accountForm.confirmPassword');
    const submitLatch = handler.indexOf('if (accountSubmittingRef.current) return;');
    const profileMutation = handler.indexOf("await fetch('/api/auth/updateMe'");
    const passwordMutation = handler.indexOf("await fetch('/api/auth/updatePassword'");

    expect(mismatchValidation).toBeGreaterThan(-1);
    expect(submitLatch).toBeGreaterThan(-1);
    expect(profileMutation).toBeGreaterThan(-1);
    expect(passwordMutation).toBeGreaterThan(-1);
    expect(mismatchValidation).toBeLessThan(submitLatch);
    expect(mismatchValidation).toBeLessThan(profileMutation);
    expect(mismatchValidation).toBeLessThan(passwordMutation);
  });

  it('stores the fresh survival token the backend returns — the zombie-session regression pin', () => {
    // The backend invalidates EVERY existing token on password change (including
    // the changing session's own) and returns a fresh one in the response body.
    // Discarding it strands the user: success toast, then a silent login-page
    // dump on next navigation. Verified behaviorally 2026-12-23.
    const handlerStart = source.indexOf('const handleAccountSubmit');
    const handler = source.slice(handlerStart);
    const passwordMutation = handler.indexOf("await fetch('/api/auth/updatePassword'");
    const tokenStore = handler.indexOf("localStorage.setItem('token', data.token)");
    expect(passwordMutation).toBeGreaterThan(-1);
    expect(tokenStore).toBeGreaterThan(-1);
    expect(tokenStore).toBeGreaterThan(passwordMutation);
  });
});
