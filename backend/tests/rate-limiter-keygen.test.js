// Pins the proxy-aware client IP resolution: shoppers must not share Vercel's
// egress IPs as rate-limit identities, and direct traffic must not be able to
// spoof the vercel header without a proxy chain.
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveClientIp } = require('../src/middleware/rateLimiter');

const req = (headers, ip) => ({ headers, ip });

test('proxied traffic uses the vercel client ip', () => {
  const r = req({
    'x-forwarded-for': '203.0.113.7, 216.198.79.1',
    'x-vercel-forwarded-for': '203.0.113.7'
  }, '216.198.79.1');
  assert.equal(resolveClientIp(r), '203.0.113.7');
});

test('direct traffic ignores a spoofed vercel header (no proxy chain)', () => {
  const r = req({
    'x-forwarded-for': '198.51.100.9',
    'x-vercel-forwarded-for': '1.1.1.1'
  }, '198.51.100.9');
  assert.equal(resolveClientIp(r), '198.51.100.9');
});

test('missing headers fall back to req.ip', () => {
  assert.equal(resolveClientIp(req({}, '10.0.0.1')), '10.0.0.1');
});

test('multi-entry vercel header uses the first (original client)', () => {
  const r = req({
    'x-forwarded-for': '203.0.113.7, 216.198.79.1',
    'x-vercel-forwarded-for': '203.0.113.7, 70.41.3.18'
  }, '216.198.79.1');
  assert.equal(resolveClientIp(r), '203.0.113.7');
});
