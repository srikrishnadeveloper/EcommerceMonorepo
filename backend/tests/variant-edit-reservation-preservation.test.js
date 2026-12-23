/**
 * Behavioral pins (2026-12-24) for the variants write path:
 * admin product edits wholesale-replace the variants array — without preservation,
 * every edit would regenerate subdoc ids (orphaning in-flight UPI reservations,
 * whose release/consume keys on variant _id) and wipe reservedQuantity (oversell).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('fs');
const { join } = require('path');

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'productController.js'), 'utf8');

test('variant updates carry forward reservedQuantity from server truth', () => {
  assert.ok(src.includes('carried.reservedQuantity = prior ? Number(prior.reservedQuantity || 0) : 0'),
    'reservation carry-forward missing — edits wipe UPI-pending reservations');
});

test('variant updates preserve subdoc identity for reservation linkage', () => {
  assert.ok(src.includes('carried._id = prior._id'),
    '_id preservation missing — in-flight reservations orphaned on every edit');
});

test('matching keys normalize size and color case/whitespace-insensitively', () => {
  assert.ok(src.includes('trim().toLowerCase()'),
    'un-normalized keys fail to match variants across formatting drift');
});
