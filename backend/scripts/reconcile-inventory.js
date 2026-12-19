#!/usr/bin/env node
// Inventory drift reconciliation. The inventory system's counters are correct
// only if every transition's effects land exactly once; crashes in the wrong
// instant (now claim-first everywhere, but drift can predate the fixes or come
// from manual database edits) leave reservedQuantity out of sync with the
// reservations orders actually hold. This script recomputes the truth from
// the order ledger and reports drift — read-only by default, --fix corrects
// reserved counters. stockQuantity is NEVER touched: consumption is terminal
// and cannot be reconstructed, only reservations can.
//
// Usage:
//   DATABASE=mongodb://... node scripts/reconcile-inventory.js          — report only
//   DATABASE=mongodb://... node scripts/reconcile-inventory.js --fix    — correct reserved counters
//
// Exit code 1 when drift is found (so CI or ops alerting can gate on it),
// 0 when clean. With --fix, exit reflects the state AFTER correction.

require('dotenv').config();
const mongoose = require('mongoose');

const FIX = process.argv.includes('--fix');

async function main() {
  const uri = process.env.DATABASE;
  if (!uri) {
    console.error('DATABASE env var is required');
    process.exit(2);
  }
  await mongoose.connect(uri);
  const db = mongoose.connection.db;

  // The truth source: orders that currently hold a reservation. Cancelled
  // orders are dead — a stuck flag on one is an anomaly to report, not a
  // reservation to count.
  const holdingOrders = await db.collection('orders').find({
    inventoryReserved: true,
    inventoryUpdated: { $ne: true },
  }).project({ items: 1, status: 1, orderNumber: 1 }).toArray();

  const expected = new Map(); // productId -> { base: n, variants: Map(variantId -> n) }
  const anomalies = [];
  for (const order of holdingOrders) {
    if (order.status === 'cancelled') {
      anomalies.push(`order ${order.orderNumber || order._id} is cancelled but still claims inventoryReserved — its units were never released`);
      continue;
    }
    for (const item of order.items || []) {
      const pid = String(item.product?._id || item.product || '');
      if (!pid || pid === 'undefined') continue;
      if (!expected.has(pid)) expected.set(pid, { base: 0, variants: new Map() });
      const entry = expected.get(pid);
      entry.base += 0; // attribution below decides base vs variant
      entry.items = entry.items || [];
      entry.items.push({ quantity: item.quantity, selectedSize: item.selectedSize || '', selectedColor: item.selectedColor || '' });
    }
  }

  const products = await db.collection('products').find({ trackInventory: true }).project({
    name: 1, stockQuantity: 1, reservedQuantity: 1, hasVariants: 1, variants: 1,
  }).toArray();

  const { findMatchingVariant } = require('../src/utils/orderPricing');

  let driftCount = 0;
  const fixes = [];
  for (const product of products) {
    const pid = String(product._id);
    const entry = expected.get(pid);
    // Compute expected base/variant reservations for this product by matching
    // each holding order's item exactly the way the reservation path does.
    let expectedBase = 0;
    const expectedVariants = new Map();
    if (entry) {
      for (const item of entry.items) {
        if (product.hasVariants) {
          const variant = findMatchingVariant(product, item.selectedSize, item.selectedColor);
          if (variant) {
            const key = String(variant._id);
            expectedVariants.set(key, (expectedVariants.get(key) || 0) + item.quantity);
            continue;
          }
        }
        expectedBase += item.quantity;
      }
    }

    const actualBase = Number(product.reservedQuantity || 0);
    if (actualBase !== expectedBase) {
      driftCount += 1;
      console.log(`DRIFT ${product.name}: reservedQuantity=${actualBase} but open orders hold ${expectedBase} (delta ${actualBase - expectedBase > 0 ? '+' : ''}${actualBase - expectedBase})`);
      if (FIX) fixes.push({ _id: product._id, field: 'reservedQuantity', value: expectedBase });
    }

    if (product.hasVariants && Array.isArray(product.variants)) {
      for (const variant of product.variants) {
        const key = String(variant._id);
        const expectedV = expectedVariants.get(key) || 0;
        const actualV = Number(variant.reservedQuantity || 0);
        if (actualV !== expectedV) {
          driftCount += 1;
          console.log(`DRIFT ${product.name} [${variant.size || ''}${variant.size && variant.color ? '/' : ''}${variant.color || ''}]: variant reservedQuantity=${actualV} but open orders hold ${expectedV} (delta ${actualV - expectedV > 0 ? '+' : ''}${actualV - expectedV})`);
          if (FIX) fixes.push({ _id: product._id, variantId: variant._id, field: 'variants.$.reservedQuantity', value: expectedV });
        }
      }
    }

    // Structural anomalies independent of the order ledger
    if (Number(product.stockQuantity || 0) < 0) {
      anomalies.push(`${product.name}: negative stockQuantity (${product.stockQuantity})`);
    }
    if (!product.hasVariants && Number(product.stockQuantity || 0) - actualBase < 0) {
      anomalies.push(`${product.name}: reserved (${actualBase}) exceeds stock (${product.stockQuantity}) — available would go negative`);
    }
  }

  // Reservations attributed to products that no longer exist or are untracked
  for (const [pid] of expected) {
    if (!products.some((p) => String(p._id) === pid)) {
      const inAny = await db.collection('products').countDocuments({ _id: new mongoose.Types.ObjectId(pid) });
      anomalies.push(`orders hold reservations for ${inAny ? 'untracked' : 'deleted'} product ${pid} — those units are not counted anywhere`);
    }
  }

  for (const line of anomalies) {
    console.log(`ANOMALY ${line}`);
  }

  if (FIX && fixes.length > 0) {
    for (const fix of fixes) {
      if (fix.variantId) {
        await db.collection('products').updateOne(
          { _id: fix._id, 'variants._id': fix.variantId },
          { $set: { 'variants.$.reservedQuantity': fix.value } }
        );
      } else {
        await db.collection('products').updateOne(
          { _id: fix._id },
          { $set: { reservedQuantity: fix.value } }
        );
      }
    }
    console.log(`\nFIXED ${fixes.length} drifted reservation counter(s). Re-run without --fix to verify clean.`);
  }

  console.log(`\n${driftCount} drifted counter(s), ${anomalies.length} anomal${anomalies.length === 1 ? 'y' : 'ies'}, ${holdingOrders.length} reservation-holding orders examined across ${products.length} tracked products`);
  await mongoose.disconnect();
  process.exit(driftCount > 0 && !FIX ? 1 : (anomalies.length > 0 ? 1 : 0));
}

main().catch((error) => {
  console.error('reconcile-inventory failed:', error);
  process.exit(2);
});
