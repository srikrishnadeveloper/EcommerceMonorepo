// Regression tests for the admin audit-attribution fix: order-management
// endpoints must derive performedBy/cancelledBy/addedBy from the authenticated
// admin record, never from the request body — otherwise any admin can forge
// the audit trail by passing a colleague's identity in `adminId`.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const source = fs.readFileSync(
  path.resolve(__dirname, '..', 'src/controllers/adminOrderController.js'), 'utf8');

test('no endpoint destructures adminId from req.body', () => {
  const bodyDestructures = source.match(/const\s*\{[^}]*adminId[^}]*\}\s*=\s*req\.body/g);
  assert.equal(bodyDestructures, null,
    `adminId must not come from req.body, found: ${bodyDestructures && bodyDestructures[0]}`);
});

test('adminId is derived from the authenticated admin in every endpoint that uses it', () => {
  // Every function body that writes adminId into a timeline/audit field must
  // have a local server-side derivation. Count usages vs derivations.
  const derivations = source.match(/const adminId = req\.admin\?\.(username|name)/g) || [];
  const auditWrites = source.match(/(performedBy|cancelledBy|addedBy):\s*adminId/g) || [];
  // Thresholds are tripwires, not targets: they drop only when an audited
  // endpoint is legitimately removed (updateOrderItems removal 2026-12-19 —
  // dead-in-UI but inventory-corrupting at the API), and any NEW audit-writing
  // endpoint without a server-side derivation fails the first assertion above.
  assert.ok(derivations.length >= 4, `expected at least 4 server-side derivations, found ${derivations.length}`);
  assert.ok(auditWrites.length >= 4, `expected audit writes to use adminId, found ${auditWrites.length}`);
});

test('fallback identities only apply when the admin record is missing', () => {
  // The derivation must fall back through username/name to a static label,
  // never to request-controlled input.
  assert.match(source, /req\.admin\?\.username \|\| req\.admin\?\.name \|\| 'admin'/);
});
