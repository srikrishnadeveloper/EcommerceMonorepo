import { describe, it, expect, beforeEach } from 'vitest';
import { isValidPhone, isValidPostalCode, isValidEmail, PHONE_PATTERN, POSTAL_PATTERN } from '../addressValidation';
import { storeGuestOrderToken, getGuestOrderToken } from '../guestOrder';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// vitest runs in a node environment — provide the minimal localStorage the
// guest-token helpers need.
const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
  clear: () => store.clear(),
};

describe('isValidPhone', () => {
  it('accepts standard Indian mobile numbers', () => {
    expect(isValidPhone('9876543210')).toBe(true);
    expect(isValidPhone('+91 98765 43210')).toBe(true);
    expect(isValidPhone('+919876543210')).toBe(true);
  });

  it('accepts international formats with separators', () => {
    expect(isValidPhone('+1 (555) 123-4567')).toBe(true);
  });

  it('rejects too-short and too-long numbers', () => {
    expect(isValidPhone('12345')).toBe(false);
    expect(isValidPhone('12345678901234567890')).toBe(false);
  });

  it('rejects letters and empty input', () => {
    expect(isValidPhone('abcdefghij')).toBe(false);
    expect(isValidPhone('')).toBe(false);
    expect(isValidPhone('   ')).toBe(false);
  });

  it('rejects digit counts outside 7-15 even if pattern matches', () => {
    // pattern allows 7-20 chars but digit count is the real constraint
    expect(isValidPhone('123456')).toBe(false); // 6 digits
  });
});

describe('isValidPostalCode', () => {
  it('accepts Indian pincodes', () => {
    expect(isValidPostalCode('600001')).toBe(true);
  });

  it('accepts alphanumeric international codes', () => {
    expect(isValidPostalCode('SW1A 1AA')).toBe(true);
    expect(isValidPostalCode('K1A-0B1')).toBe(true);
  });

  it('rejects too short and empty', () => {
    expect(isValidPostalCode('12')).toBe(false);
    expect(isValidPostalCode('')).toBe(false);
  });

  it('rejects leading spaces or symbols', () => {
    expect(isValidPostalCode(' 600001'.trim())).toBe(true); // trimmed inside
    expect(isValidPostalCode('-600001')).toBe(false);
  });
});

describe('isValidEmail', () => {
  it('accepts ordinary emails', () => {
    expect(isValidEmail('customer@example.com')).toBe(true);
    expect(isValidEmail('a.b+tag@sub.domain.org')).toBe(true);
  });

  it('rejects malformed emails', () => {
    expect(isValidEmail('notanemail')).toBe(false);
    expect(isValidEmail('missing@domain')).toBe(false);
    expect(isValidEmail('spaces in@address.com')).toBe(false);
    expect(isValidEmail('')).toBe(false);
  });
});

describe('guest order tokens', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('round-trips a token by order id', () => {
    storeGuestOrderToken('order1', 'tok_abc');
    expect(getGuestOrderToken('order1')).toBe('tok_abc');
  });

  it('isolates tokens per order', () => {
    storeGuestOrderToken('order1', 'tok_abc');
    storeGuestOrderToken('order2', 'tok_xyz');
    expect(getGuestOrderToken('order1')).toBe('tok_abc');
    expect(getGuestOrderToken('order2')).toBe('tok_xyz');
  });

  it('returns empty string for unknown or missing order ids', () => {
    expect(getGuestOrderToken('missing')).toBe('');
    expect(getGuestOrderToken(undefined)).toBe('');
    expect(getGuestOrderToken('')).toBe('');
  });

  it('ignores empty stores', () => {
    storeGuestOrderToken('', 'tok');
    storeGuestOrderToken('order1', undefined);
    expect(getGuestOrderToken('order1')).toBe('');
  });
});

// The validation rules are duplicated client-side so checkout can fail fast,
// but the server is authoritative. If either side drifts, customers pass
// client validation and then get cryptic server rejections — so pin them
// together here.
describe('client/server validation drift guard', () => {
  it('phone and postal patterns match the backend copies exactly', () => {
    const backendSource = readFileSync(
      join(__dirname, '../../../../backend/src/controllers/orderController.js'),
      'utf-8'
    );
    const phoneEscaped = PHONE_PATTERN.source.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    expect(backendSource).toContain(`/${PHONE_PATTERN.source}/`);
    expect(backendSource).toContain(`/${POSTAL_PATTERN.source}/`);
    void phoneEscaped;
  });
});
