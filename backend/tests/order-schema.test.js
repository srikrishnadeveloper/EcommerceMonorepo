const test = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const Order = require('../src/models/Order');

test('customer checkout notes coexist with admin order notes', () => {
  const order = new Order({
    user: new mongoose.Types.ObjectId(),
    customerNotes: 'Pack almonds and mixed dry fruits together.',
    orderNotes: [{ note: 'Internal fulfillment note', addedBy: 'system' }],
    items: [{
      product: new mongoose.Types.ObjectId(),
      name: 'Premium Mixed Dry Fruits',
      price: 799,
      quantity: 2,
      itemTotal: 1598
    }],
    subtotal: 1598,
    shipping: 0,
    total: 1598
  });

  assert.equal(order.customerNotes, 'Pack almonds and mixed dry fruits together.');
  assert.equal(order.orderNotes.length, 1);
  assert.equal(order.orderNotes[0].note, 'Internal fulfillment note');
  assert.equal(order.validateSync(), undefined);
});
