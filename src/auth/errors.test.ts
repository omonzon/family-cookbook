import { describe, expect, it } from 'vitest';
import { authErrorMessage, isSilentAuthError } from './errors';

const err = (code: string) => Object.assign(new Error(`Firebase: Error (${code}).`), { code });

describe('authErrorMessage', () => {
  it('explains the Spark daily email quota and points to Google', () => {
    const msg = authErrorMessage(err('auth/quota-exceeded'));
    expect(msg).toContain('מחר');
    expect(msg).toContain('Google');
  });
  it('maps expired or used links, bad emails, network and linking errors', () => {
    expect(authErrorMessage(err('auth/invalid-action-code'))).toContain('הקישור');
    expect(authErrorMessage(err('auth/expired-action-code'))).toContain('הקישור');
    expect(authErrorMessage(err('auth/invalid-email'))).toContain('כתובת');
    expect(authErrorMessage(err('auth/network-request-failed'))).toContain('רשת');
    expect(authErrorMessage(err('auth/account-exists-with-different-credential'))).toContain('קישור במייל');
    expect(authErrorMessage(err('auth/credential-already-in-use'))).toContain('Google');
  });
  it('never leaks raw Firebase text for unknown errors', () => {
    const msg = authErrorMessage(err('auth/some-new-code'));
    expect(msg).not.toContain('Firebase');
    expect(msg.length).toBeGreaterThan(5);
    expect(authErrorMessage('not an error')).toBe(msg);
  });
  it('treats a closed popup as silent', () => {
    expect(isSilentAuthError(err('auth/popup-closed-by-user'))).toBe(true);
    expect(isSilentAuthError(err('auth/cancelled-popup-request'))).toBe(true);
    expect(isSilentAuthError(err('auth/quota-exceeded'))).toBe(false);
  });
});
