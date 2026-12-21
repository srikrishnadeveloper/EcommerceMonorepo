/**
 * Oracles for the shipping-address validation mirror (utils/addressValidation.ts).
 *
 * Why pinned: this file deliberately mirrors the server-side rules in
 * orderController.js — the contract is AGREEMENT. Drift cuts users both ways:
 * frontend-stricter means valid addresses can't check out at all; backend-
 * stricter means the form accepts, the server rejects, and the user discovers
 * at the worst possible moment in the money path.
 */
import { describe, it, expect } from 'vitest';
import { isValidPhone, isValidPostalCode, isValidEmail } from '../addressValidation';

describe('phone validation contract', () => {
  it('accepts realistic Indian and international formats', () => {
    for (const good of ['9876543210', '+919876543210', '+1 (555) 123-4567', '044 2345 6789']) {
      expect(isValidPhone(good), good).toBe(true);
    }
  });

  it('rejects too-short and alphabetic input', () => {
    for (const bad of ['123', 'abcdefgh', '', '+++++']) {
      expect(isValidPhone(bad), bad).toBe(false);
    }
  });

  it('enforces the 15-digit ceiling (E.164)', () => {
    expect(isValidPhone('1'.repeat(15))).toBe(true);
    expect(isValidPhone('1'.repeat(16))).toBe(false);
  });
});

describe('postal code contract', () => {
  it('accepts Indian PIN and international formats', () => {
    for (const good of ['600001', '110001', 'SW1A 1AA', '12345-6789']) {
      expect(isValidPostalCode(good), good).toBe(true);
    }
  });

  it('rejects empty and punctuation-only input', () => {
    expect(isValidPostalCode('')).toBe(false);
    expect(isValidPostalCode('---')).toBe(false);
  });
});

describe('email contract', () => {
  it('accepts ordinary emails and rejects obvious garbage', () => {
    expect(isValidEmail('customer@example.com')).toBe(true);
    expect(isValidEmail('a@b.co')).toBe(true);
    expect(isValidEmail('not-an-email')).toBe(false);
    expect(isValidEmail('spaces in@address.com')).toBe(false);
  });
});
