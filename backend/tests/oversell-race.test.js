const test = require('node:test');
const assert = require('node:assert/strict');

// Adversarial oversell pin: N concurrent reservations competing for fewer
// units than N want. The atomic conditional findOneAndUpdate makes oversell
// structurally impossible, but nothing in the suite fired the actual race
// before this pin — the guarantee was only source-inspected, never stressed.
// Here 10 parallel reservations fight over 3 units: exactly 3 units may be
// reserved in total, and the losers must fail honestly.

test('concurrent reservations never oversell the last units', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const Product = conn.model('Product', require('../src/models/Product').schema);
    const stamp = Date.now();
    const anyCat = await conn.db.collection('categories').findOne({});
    const anyCat2 = await conn.db.collection('categories').findOne({});
    const created = await Product.create({
      categoryId: anyCat ? anyCat._id : new mongoose.Types.ObjectId(),
      name: `Race Probe ${stamp}`,
      slug: `race-probe-${stamp}`,
      price: 10,
      description: 'oversell race probe',
      category: 'test',
      images: [],
      trackInventory: true,
      allowBackorder: false,
      inStock: true,
      stockQuantity: 3,
      reservedQuantity: 0,
    });
    const product = await Product.findById(created._id);

    // 10 racers each want 1 unit; only 3 can win
    const racers = Array.from({ length: 10 }, () =>
      product.reserveInventory(1).then(
        () => 'won',
        () => 'lost'
      )
    );
    const outcomes = await Promise.all(racers);
    const winners = outcomes.filter((o) => o === 'won').length;
    assert.ok(winners <= 3, `oversell: ${winners} winners for 3 units`);

    const after = await Product.findById(created._id).lean();
    assert.ok(
      after.reservedQuantity <= 3,
      `reservedQuantity ${after.reservedQuantity} exceeds stock 3 — oversell happened`
    );
    // exactness: every unit must end up reserved (the race has enough demand)
    assert.strictEqual(after.reservedQuantity, 3, 'all 3 units should be reserved exactly');
    assert.strictEqual(winners, 3, 'exactly 3 racers may win');

    // and the truth-flip: inStock must now be false — nothing available
    const final = await Product.findById(created._id);
    const avail = Math.max(0, (final.stockQuantity || 0) - (final.reservedQuantity || 0));
    assert.strictEqual(avail, 0);
    assert.strictEqual(!!final.inStock, false, 'inStock must flip false when fully reserved');

    await Product.deleteOne({ _id: created._id });
  } finally {
    await conn.close();
  }
});

test('backorder-enabled products may oversell deliberately — honest design', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  const conn = await mongoose.createConnection(process.env.DATABASE).asPromise();
  try {
    const Product = conn.model('Product', require('../src/models/Product').schema);
    const stamp = Date.now();
    const anyCat2 = await conn.db.collection("categories").findOne({});
    const created = await Product.create({
      categoryId: anyCat2 ? anyCat2._id : new mongoose.Types.ObjectId(),
      name: `Backorder Probe ${stamp}`,
      slug: `backorder-probe-${stamp}`,
      price: 10,
      description: 'backorder probe',
      category: 'test',
      images: [],
      trackInventory: true,
      allowBackorder: true,
      inStock: true,
      stockQuantity: 1,
      reservedQuantity: 0,
    });
    const product = await Product.findById(created._id);
    // two reservations for one unit — backorder means both succeed BY DESIGN
    await product.reserveInventory(1);
    await product.reserveInventory(1);
    const after = await Product.findById(created._id).lean();
    assert.strictEqual(after.reservedQuantity, 2, 'backorder reservations are allowed past stock');
    await Product.deleteOne({ _id: created._id });
  } finally {
    await conn.close();
  }
});
