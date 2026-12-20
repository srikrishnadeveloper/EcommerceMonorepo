import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CHECKOUT_DRAFT_VERSION,
  checkoutDraftKey,
  checkoutDraftOwnerId,
  clearCheckoutDraft,
  currentCheckoutDraftKey,
  parseCheckoutDraft,
  readCheckoutDraftOwnerId,
} from '../checkoutDraft';

function makeStorage() {
  const data = new Map<string, string>();
  return {
    get length() { return data.size; },
    key(index: number) { return Array.from(data.keys())[index] ?? null; },
    getItem(key: string) { return data.has(key) ? data.get(key)! : null; },
    setItem(key: string, value: string) { data.set(key, String(value)); },
    removeItem(key: string) { data.delete(key); },
    clear() { data.clear(); },
    _data: data,
  };
}

const sessionStorage = makeStorage();
const localStorage = makeStorage();

vi.stubGlobal('window', {
  sessionStorage,
  localStorage,
});

describe('checkout draft privacy helpers', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('scopes draft keys by authenticated user identity and keeps guests separate', () => {
    expect(checkoutDraftOwnerId({ _id: 'mongo-a', email: 'a@example.test' })).toBe('user:mongo-a');
    expect(checkoutDraftOwnerId({ email: '  B@Example.TEST ' })).toBe('user:b@example.test');
    expect(checkoutDraftOwnerId(null)).toBe('guest');
    expect(checkoutDraftKey('user:mongo-a')).not.toBe(checkoutDraftKey('user:mongo-b'));
    expect(checkoutDraftKey('user:mongo-a')).not.toBe(checkoutDraftKey('guest'));
  });

  it('reads malformed auth storage as guest rather than throwing', () => {
    localStorage.setItem('user', '{not json');
    expect(readCheckoutDraftOwnerId()).toBe('guest');
    expect(currentCheckoutDraftKey()).toBe('checkout-draft:guest');
  });

  it('parses a valid versioned draft and rejects malformed field types', () => {
    const valid = JSON.stringify({
      version: CHECKOUT_DRAFT_VERSION,
      billingDetails: { address: '17 Test Lane', phone: '9999999999' },
    });
    expect(parseCheckoutDraft(valid)).toEqual({ address: '17 Test Lane', phone: '9999999999' });

    const malformed = JSON.stringify({
      version: CHECKOUT_DRAFT_VERSION,
      billingDetails: { address: { nested: true }, phone: 123 },
    });
    expect(parseCheckoutDraft(malformed)).toBeNull();
    expect(parseCheckoutDraft(JSON.stringify({ billingDetails: { address: 'missing version' } }))).toBeNull();
    expect(parseCheckoutDraft('{broken')).toBeNull();
  });

  it('erases the legacy unscoped key and every owner-scoped draft without touching unrelated storage', () => {
    sessionStorage.setItem('checkout-draft', 'legacy-sensitive');
    sessionStorage.setItem('checkout-draft:user:a', 'a');
    sessionStorage.setItem('checkout-draft:user:b', 'b');
    sessionStorage.setItem('checkout-draft:guest', 'guest');
    sessionStorage.setItem('unrelated', 'keep');

    clearCheckoutDraft();

    expect(sessionStorage.getItem('checkout-draft')).toBeNull();
    expect(sessionStorage.getItem('checkout-draft:user:a')).toBeNull();
    expect(sessionStorage.getItem('checkout-draft:user:b')).toBeNull();
    expect(sessionStorage.getItem('checkout-draft:guest')).toBeNull();
    expect(sessionStorage.getItem('unrelated')).toBe('keep');
  });

  it('can erase only the completed owner draft without destroying another owner continuity', () => {
    sessionStorage.setItem('checkout-draft:user:a', 'a');
    sessionStorage.setItem('checkout-draft:user:b', 'b');

    clearCheckoutDraft('checkout-draft:user:a');

    expect(sessionStorage.getItem('checkout-draft:user:a')).toBeNull();
    expect(sessionStorage.getItem('checkout-draft:user:b')).toBe('b');
  });

  it('keeps every auth-erasure funnel wired to the shared draft eraser', () => {
    const root = process.cwd();
    const files = [
      'src/services/authService.js',
      'src/services/addressService.ts',
      'src/services/orderService.js',
      'src/pages/LogoutPage.jsx',
      'src/components/AccountPage.tsx',
    ];
    for (const file of files) {
      const source = fs.readFileSync(path.join(root, file), 'utf8');
      expect(source, file).toContain('clearCheckoutDraft');
    }

    const checkout = fs.readFileSync(path.join(root, 'src/pages/CheckoutPage.tsx'), 'utf8');
    expect(checkout.match(/clearCheckoutDraft\(draftOwnerKey\)/g)).toHaveLength(3);
  });

});
