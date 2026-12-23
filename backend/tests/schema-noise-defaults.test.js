const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Regression pin for the materialized-noise schema-default class.
//
// Mongoose materializes subdocument field defaults onto every new document.
// A default on a status-ish enum inside a subdocument writes false event
// state onto entities that never experienced the event — the artifact that
// flooded refund liabilities (33/46 rows noise), return decisions (110/115
// noise) and payment reconciliations (104/115 noise) before removal. The
// paymentInfo.method 'card' default even caused a real production bug:
// UPI/COD orders rendered as card in admin views and emails.
//
// The pin introspects the compiled schema tree structurally and fails if
// any nested enum field regains a default outside the justified exceptions.

const mongoose = require('mongoose');
const fs2 = require('fs');
const path2 = require('path');
// Register every model so the sweep covers the whole schema fleet, not just Order.
for (const f of fs2.readdirSync(path2.join(__dirname, '..', 'src', 'models'))) {
  if (f.endsWith('.js')) require(path2.join(__dirname, '..', 'src', 'models', f));
}

// Legitimate exceptions, individually justified — every one is truthful
// initial state, never false event state:
// - Order cancellation.refundStatus 'not_applicable': a fresh order genuinely
//   has no refund obligation. (The noise was the old 'pending' default, which
//   asserted a liability that never existed.)
// - Order orderNotes.type 'internal': note entries only exist when a real
//   note is created — the default classifies real notes, never invents them.
// - Order shippingInfo.shippingMethod 'standard': genuinely true initial
//   state; no other shipping method exists in any flow.
// - EmailCampaign recipients.status 'pending': recipient entries are created
//   when the campaign queues them — at that moment the email genuinely has
//   not been sent. Truthful initial state of a real entry.
// - User addresses.label 'Home': a product convenience default on entries
//   that only exist when the user adds an address; not event state at all.
const ALLOWED_PATHS = new Set([
  'Order:cancellation.refundStatus',
  'Order:orderNotes.type',
  'Order:shippingInfo.shippingMethod',
  'EmailCampaign:recipients.status',
  'User:addresses.label'
]);

const collectEnumDefaults = (schema, prefix = '', hits = []) => {
  schema.eachPath((pathname, schematype) => {
    if (schematype.schema && !pathname.includes('$')) {
      collectEnumDefaults(schematype.schema, prefix + pathname + '.', hits);
    }
    const isEnum = Array.isArray(schematype.options?.enum);
    const hasDefault = schematype.defaultValue !== undefined && schematype.defaultValue !== null;
    if (isEnum && hasDefault) {
      hits.push({
        path: prefix + pathname,
        nested: prefix !== '' || pathname.includes('.')
      });
    }
  });
  return hits;
};

const collectAll = () => {
  const all = [];
  for (const name of mongoose.modelNames()) {
    for (const h of collectEnumDefaults(mongoose.model(name).schema)) {
      if (h.nested) all.push({ qualified: `${name}:${h.path}`, path: h.path });
    }
  }
  return all;
};

test('no nested enum field in any model carries a noise default', () => {
  const hits = collectAll().filter((h) => !ALLOWED_PATHS.has(h.qualified));
  assert.deepEqual(hits, []);
});

test('the justified exceptions remain the only nested enum defaults fleet-wide', () => {
  const hits = collectAll().map((h) => h.qualified).sort();
  assert.deepEqual(hits, [...ALLOWED_PATHS].sort());
});

test('event write paths still set their statuses explicitly', () => {
  const orderController = readFileSync(join(__dirname, '..', 'src', 'controllers', 'orderController.js'), 'utf8');
  assert.match(orderController, /returnRequest\s*=\s*\{[\s\S]{0,200}status:\s*'pending'/);
});

test('cancellation write paths still set refundStatus explicitly', () => {
  const adminOrder = readFileSync(join(__dirname, '..', 'src', 'controllers', 'adminOrderController.js'), 'utf8');
  assert.match(adminOrder, /refundStatus:\s*order\.paymentStatus\s*===\s*'paid'/);
});

test('payment-race write path sets reconciliation resolution explicitly', () => {
  const paymentController = readFileSync(join(__dirname, '..', 'src', 'controllers', 'paymentController.js'), 'utf8');
  assert.match(paymentController, /resolution:\s*'pending_refund_or_manual_fulfillment'/);
});

test('checkout write path sets paymentInfo method and status explicitly', () => {
  const orderController = readFileSync(join(__dirname, '..', 'src', 'controllers', 'orderController.js'), 'utf8');
  assert.match(orderController, /method:\s*normalized[\s\S]{0,60}status:\s*'initiated'/);
});
