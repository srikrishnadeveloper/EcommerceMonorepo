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

require('../src/models/Order');
const mongoose = require('mongoose');
const Order = mongoose.model('Order');

// Legitimate exceptions, individually justified:
// - cancellation.refundStatus 'not_applicable': truthful initial state — a
//   fresh order genuinely has no refund obligation. (The noise was the old
//   'pending' default, which asserted a liability that never existed.)
// - orderNotes.type 'internal': note entries only exist when a real note is
//   created — the default classifies real notes, never invents false ones.
// - shippingInfo.shippingMethod 'standard': genuinely true initial state;
//   no other shipping method exists in any flow.
const ALLOWED_PATHS = new Set(['cancellation.refundStatus', 'orderNotes.type', 'shippingInfo.shippingMethod']);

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

test('no nested enum field carries a noise default', () => {
  const hits = collectEnumDefaults(Order.schema).filter((h) => h.nested && !ALLOWED_PATHS.has(h.path));
  assert.deepEqual(hits, []);
});

test('the three justified exceptions remain the only nested enum defaults', () => {
  const hits = collectEnumDefaults(Order.schema).filter((h) => h.nested).map((h) => h.path).sort();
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
