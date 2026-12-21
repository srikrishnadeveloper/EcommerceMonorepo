/**
 * Oracles for the storefront JWT validation layer (services/authService.js).
 *
 * Why pinned: isTokenValid is the single gate deciding whether requests carry
 * auth — and the interceptor CLEARS storage when it rejects, so a false
 * rejection silently logs the user out mid-session, while a false acceptance
 * sends dead tokens that 401-loop. The base64url padding arithmetic is exactly
 * the kind of code a cleanup refactor subtly breaks.
 */
import { describe, it, expect } from 'vitest';
// @ts-ignore — js service, contracts are behavioral
import { parseJwtPayload, isTokenValid } from '../authService';

function makeJwt(payload: object): string {
  const b64url = (obj: object) =>
    btoa(JSON.stringify(obj)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${b64url({ alg: 'HS256' })}.${b64url(payload)}.fakesig`;
}

describe('parseJwtPayload contract', () => {
  it('parses a well-formed token', () => {
    const tok = makeJwt({ sub: 'user1', exp: 2000000000 });
    expect(parseJwtPayload(tok)?.sub).toBe('user1');
  });

  it('malformed tokens never parse — they must not authenticate', () => {
    for (const bad of ['', 'abc', 'a.b', 'a.b.c.d', 'not-a-jwt-at-all', 'x.yzcorrupt.w']) {
      expect(parseJwtPayload(bad)).toBeNull();
    }
  });

  it('base64url padding arithmetic survives unpadded payloads of every length mod 4', () => {
    // payload sizes engineered so the encoded middle section length cycles mod 4
    for (const filler of ['', 'a', 'aa', 'aaa', 'aaaa']) {
      const tok = makeJwt({ sub: filler, exp: 2000000000 });
      expect(parseJwtPayload(tok)?.sub).toBe(filler);
    }
  });
});

describe('isTokenValid contract', () => {
  it('a token with future exp is valid', () => {
    const future = Math.floor(Date.now() / 1000) + 3600;
    expect(isTokenValid(makeJwt({ exp: future }))).toBe(true);
  });

  it('an expired token is rejected — no dead tokens on requests', () => {
    const past = Math.floor(Date.now() / 1000) - 3600;
    expect(isTokenValid(makeJwt({ exp: past }))).toBe(false);
  });

  it('a token with NO exp is rejected — storefront auth requires bounded sessions', () => {
    expect(isTokenValid(makeJwt({ sub: 'x' }))).toBe(false);
  });

  it('non-string input never validates', () => {
    // @ts-ignore deliberate contract probe
    expect(isTokenValid(null)).toBe(false);
    // @ts-ignore deliberate contract probe
    expect(isTokenValid(undefined)).toBe(false);
    // @ts-ignore deliberate contract probe
    expect(isTokenValid(42)).toBe(false);
  });
});
