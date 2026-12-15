/*
 * End-to-end guest checkout smoke test. Assumes the API server is already
 * running against the same MongoDB database named by DATABASE.
 */
const mongoose = require('mongoose');
const Product = require('../src/models/Product');

const baseUrl = process.env.SMOKE_BASE_URL || `http://localhost:${process.env.PORT || 5099}`;
const database = process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci';

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function assertEqual(actual, expected, message) {
  if (actual !== expected) throw new Error(`${message}: expected ${expected}, got ${actual}`);
}

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  let body = null;
  try { body = await response.json(); } catch { /* empty */ }
  return { status: response.status, body };
}

(async () => {
  await mongoose.connect(database);
  const suffix = Date.now().toString(36);
  const product = await Product.create({
    name: `CI Guest Smoke ${suffix}`,
    price: 100,
    description: 'Temporary CI smoke-test product',
    category: 'ci-smoke',
    categoryId: new mongoose.Types.ObjectId(),
    images: ['/ci-smoke.png'],
    inStock: true,
    trackInventory: false,
    sizes: [{ name: 'M', price: 120 }],
    variants: [{
      size: 'M',
      color: { name: 'Red', value: '#ff0000' },
      price: 130,
      stockQuantity: 10,
      isActive: true,
    }],
  });

  const trackedProduct = await Product.create({
    name: `CI Tracked Smoke ${suffix}`,
    price: 80,
    description: 'Temporary CI inventory smoke-test product',
    category: 'ci-smoke',
    categoryId: new mongoose.Types.ObjectId(),
    images: ['/ci-smoke.png'],
    inStock: true,
    trackInventory: true,
    stockQuantity: 1,
    reservedQuantity: 0,
  });

  let orderId;
  try {
    const overstock = await request('/api/orders/guest', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ productId: trackedProduct._id.toString(), quantity: 2 }],
        customerEmail: 'GuestSmoke@Example.com',
        customerName: 'CI Guest',
        shippingAddress: {
          fullName: 'CI Guest',
          addressLine1: '1 Test Street',
          city: 'Chennai',
          state: 'TN',
          postalCode: '600001',
          phone: '9999999999',
        },
      }),
    });
    assert(overstock.status === 400, `overstock guest order status ${overstock.status}: ${JSON.stringify(overstock.body)}`);
    assert(String(overstock.body?.message || '').includes('Only 1 unit'), 'overstock inventory message missing');

    const create = await request('/api/orders/guest', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ productId: product._id.toString(), quantity: 2, selectedSize: 'M', selectedColor: 'Red' }],
        customerEmail: 'GuestSmoke@Example.com',
        customerName: 'CI Guest',
        shippingAddress: {
          fullName: 'CI Guest',
          addressLine1: '1 Test Street',
          city: 'Chennai',
          state: 'TN',
          postalCode: '600001',
          phone: '9999999999',
        },
      }),
    });
    assert(create.status === 201, `guest order create status ${create.status}: ${JSON.stringify(create.body)}`);
    assert(create.body?.data?.guestAccessToken, 'guest access token missing from creation response');
    assertEqual(create.body.data.total, 260, 'variant-priced total mismatch');
    assertEqual(create.body.data.guestAccessTokenHash, undefined, 'token hash leaked in creation response');
    orderId = create.body.data._id;
    const token = create.body.data.guestAccessToken;

    const wrongLookup = await request(`/api/orders/guest/${orderId}?accessToken=${'0'.repeat(48)}`);
    assert(wrongLookup.status === 404, `wrong guest token lookup status ${wrongLookup.status}`);

    const correctLookup = await request(`/api/orders/guest/${orderId}?accessToken=${token}`);
    assert(correctLookup.status === 200, `correct guest token lookup status ${correctLookup.status}`);
    assertEqual(correctLookup.body?.data?.guestAccessTokenHash, undefined, 'token hash leaked in lookup response');

    const wrongTracking = await request(`/api/orders/guest/${orderId}/tracking?accessToken=${'0'.repeat(48)}`);
    assert(wrongTracking.status === 404, `wrong guest token tracking status ${wrongTracking.status}`);
    const correctTracking = await request(`/api/orders/guest/${orderId}/tracking?accessToken=${token}`);
    assert(correctTracking.status === 200, `correct guest token tracking status ${correctTracking.status}`);
    assert(Array.isArray(correctTracking.body?.data?.tracking), 'guest tracking timeline missing');
    assertEqual(correctTracking.body?.data?.order?.guestAccessTokenHash, undefined, 'token hash leaked in tracking response');

    const badTxn = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId, upiTransactionId: 'bad!', guestAccessToken: token }),
    });
    assert(badTxn.status === 400, `invalid UPI transaction status ${badTxn.status}`);

    const wrongUpi = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId, upiTransactionId: 'ABC123456789', guestAccessToken: '0'.repeat(48) }),
    });
    assert(wrongUpi.status === 404, `wrong-token UPI submit status ${wrongUpi.status}`);

    const goodUpi = await request('/api/payment-settings/submit-upi', {
      method: 'POST',
      body: JSON.stringify({ orderId, upiTransactionId: 'ABC123456789', guestAccessToken: token }),
    });
    assert(goodUpi.status === 200, `guest UPI submit status ${goodUpi.status}: ${JSON.stringify(goodUpi.body)}`);

    console.log('Guest order smoke test passed');
  } finally {
    if (orderId) {
      await mongoose.connection.collection('orders').deleteOne({ _id: new mongoose.Types.ObjectId(orderId) });
    }
    await Product.deleteOne({ _id: product._id });
    await Product.deleteOne({ _id: trackedProduct._id });
    await mongoose.disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
