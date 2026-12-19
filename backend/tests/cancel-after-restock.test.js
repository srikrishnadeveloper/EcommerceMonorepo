const test = require('node:test');
const assert = require('node:assert/strict');

// Cancel-after-restock double-restore defense. A delivered order consumes its
// inventory; an approved return restocks those same units; cancelling the
// order afterwards used to restore them AGAIN because the cancel path only
// checked inventoryUpdated and never the return's restocked flag — phantom
// stock, silent oversell. The cancel path now skips restoration when the
// return already restocked the units.

test('live: cancelling a delivered order whose return was restocked does not double-restore', async () => {
  const base = process.env.E2E_API_URL || 'http://localhost:5099/api';
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  try {
    const Order = require('../src/models/Order');
    const Product = require('../src/models/Product');
    const Category = require('../src/models/Category');
    const suffix = Date.now().toString(36);

    const category = (await Category.findOne({ slug: 'e2e-fixtures' })) || (await Category.findOne({}));
    const product = await Product.create({
      name: `CancelRestock ${suffix}`, price: 100, categoryId: category._id,
      category: category.name, description: 'cancel-restock fixture',
      stockQuantity: 8, reservedQuantity: 0, trackInventory: true, inStock: true,
      // stock 8 models: 10 initial minus 2 consumed at shipping time
    });
    const order = await Order.create({
      guestEmail: `cancelrestock${suffix}@test.local`, guestName: 'Race',
      items: [{ product: product._id, name: 'x', price: 100, quantity: 2, itemTotal: 200 }],
      subtotal: 200, shipping: 0, total: 200,
      shippingAddress: { fullName: 'R', addressLine1: `5 Cancel ${suffix}`, city: 'c', state: 's', postalCode: '1', phone: '9' },
      paymentMethod: 'upi', paymentStatus: 'paid', status: 'delivered',
      inventoryReserved: false, inventoryUpdated: true,
      returnRequest: {
        requested: true, status: 'approved', restocked: true,
        reason: 'defective', requestedAt: new Date(),
      },
      timeline: [],
    });

    const login = await fetch(`${base}/admin-auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'uitest-admin', password: 'UiTest@12345' }),
    });
    // never skip silently: a missing fixture turning this pin green is the
    // vacuous-pass trap — the CI fixture seeder must provide the admin
    assert.equal(login.ok, true, `admin login must succeed (fixture seeded?) — got ${login.status}`)
    const token = (await login.json()).token;

    const res = await fetch(`${base}/admin/orders/${order._id}/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ status: 'cancelled', notes: 'post-return cancellation' }),
    });
    assert.equal(res.status, 200, `cancel should succeed — got ${res.status}`);

    const after = await Product.findById(product._id);
    assert.equal(
      after.stockQuantity, 8,
      `stock must NOT move when the return already restocked the units — got ${after.stockQuantity}, phantom +${after.stockQuantity - 8}`
    );

    await Order.deleteOne({ _id: order._id });
    await Product.deleteOne({ _id: product._id });
  } finally {
    await mongoose.disconnect();
  }
});
