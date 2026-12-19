const test = require('node:test');
const assert = require('node:assert/strict');

// End-to-end oversell proof: 10 concurrent HTTP checkouts (distinct genuine
// orders — unique addresses, so the idempotency guard correctly stays out of
// the way) fight over a product with exactly 3 units in stock. Exactly 3
// orders may be created, never 4; the product must never oversell. This pins
// the whole chain — HTTP → validation → atomic reservation — not just the
// reservation primitive in isolation.

test('live: 10 concurrent checkouts over 3 units — exactly 3 win, zero oversell', async () => {
  const base = process.env.E2E_API_URL || 'http://localhost:5099/api';
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const Product = require('../src/models/Product');
    const Category = require('../src/models/Category');
    const Order = require('../src/models/Order');
    const suffix = Date.now().toString(36);

    const category = (await Category.findOne({ slug: 'e2e-fixtures' })) || (await Category.findOne({}));
    const product = await Product.create({
      name: `OversellE2E ${suffix}`, price: 50, categoryId: category._id,
      category: category.name, description: 'oversell e2e fixture',
      stockQuantity: 3, reservedQuantity: 0, trackInventory: true, inStock: true,
    });

    // dedicated per-run customer: sharing the e2e fixture customer means the
    // checkout-race test's cleanup (deleteMany by user) can delete THIS test's
    // orders mid-flight when the files run concurrently — proven suite failure
    const User = require('../src/models/User');
    const email = `oversell${suffix}@test.local`;
    await User.create({ name: 'Oversell', email, password: 'Oversell@12345', passwordConfirm: 'Oversell@12345', emailVerified: true });
    const login = await fetch(`${base}/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: 'Oversell@12345' }),
    });
    assert.equal(login.ok, true, `dedicated customer login must succeed — got ${login.status}`);
    const token = (await login.json()).token;

    const fire = (i) => fetch(`${base}/orders/items`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        items: [{ productId: product._id.toString(), quantity: 1 }],
        shippingAddress: {
          fullName: 'Oversell', phone: '9999999999',
          addressLine1: `${i} Oversell Lane ${suffix}`,
          city: 'c', state: 's', postalCode: '600001',
        },
        paymentMethod: 'upi',
      }),
    }).then((r) => r.status);

    const statuses = await Promise.all(Array.from({ length: 10 }, (_, i) => fire(i)));
    const created = statuses.filter((s) => s === 201 || s === 200).length;

    const after = await Product.findById(product._id);
    const ordersPlaced = await Order.countDocuments({ 'items.product': product._id });

    assert.equal(created, 3, `exactly 3 checkouts must succeed — fewer means checkout itself is broken (vacuous pin), more means oversell (statuses: ${statuses.join(',')})`);
    assert.equal(ordersPlaced, 3, `exactly 3 orders in the database — got ${ordersPlaced}`);
    assert.equal(after.reservedQuantity, ordersPlaced, `reservations must exactly match placed orders — ${after.reservedQuantity} vs ${ordersPlaced}`);
    assert.ok(after.reservedQuantity <= after.stockQuantity, `never oversell: reserved ${after.reservedQuantity} > stock ${after.stockQuantity}`);

    await Order.deleteMany({ 'items.product': product._id });
    await Product.deleteOne({ _id: product._id });
    await User.deleteOne({ email });
  } finally {
    await mongoose.disconnect();
  }
});
