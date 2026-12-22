/*
 * End-to-end guest checkout smoke test. Assumes the API server is already
 * running against the same MongoDB database named by DATABASE.
 */
const mongoose = require('mongoose');
const Product = require('../src/models/Product');
const Category = require('../src/models/Category');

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
  const categoryId = new mongoose.Types.ObjectId();
  const activeCategory = await Category.create({
    _id: categoryId,
    name: `CI Guest Smoke Category ${suffix}`,
    status: 'active',
  });
  assert(activeCategory.slug === `ci-guest-smoke-category-${suffix}`, 'category slug should be generated before required-field validation');
  const product = await Product.create({
    name: `CI Guest Smoke ${suffix}`,
    price: 100,
    description: 'Temporary CI smoke-test product',
    category: 'ci-smoke',
    categoryId,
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
    categoryId,
    images: ['/ci-smoke.png'],
    inStock: true,
    trackInventory: true,
    stockQuantity: 1,
    reservedQuantity: 0,
  });

  const trackedVariantProduct = await Product.create({
    name: `CI Variant Inventory Smoke ${suffix}`,
    price: 90,
    description: 'Temporary CI variant inventory smoke-test product',
    category: 'ci-smoke',
    categoryId,
    images: ['/ci-smoke.png'],
    inStock: true,
    trackInventory: true,
    hasVariants: true,
    variants: [{
      size: 'M',
      color: { name: 'Blue', value: '#0000ff' },
      stockQuantity: 1,
      reservedQuantity: 0,
      inStock: true,
      isActive: true,
    }],
  });

  let orderId;
  let trackedOrderReserved = false;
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

    const [baseA, baseB] = await Promise.all([
      Product.findById(trackedProduct._id),
      Product.findById(trackedProduct._id),
    ]);
    const baseRace = await Promise.allSettled([baseA.reserveInventory(1), baseB.reserveInventory(1)]);
    assertEqual(baseRace.filter((result) => result.status === 'fulfilled').length, 1, 'base inventory race winners');
    assertEqual(baseRace.filter((result) => result.status === 'rejected').length, 1, 'base inventory race losers');
    let refreshedTracked = await Product.findById(trackedProduct._id);
    assertEqual(refreshedTracked.reservedQuantity, 1, 'base race reserved quantity');
    await refreshedTracked.releaseInventory(1);
    refreshedTracked = await Product.findById(trackedProduct._id);
    assertEqual(refreshedTracked.reservedQuantity, 0, 'base release reserved quantity');
    assertEqual(refreshedTracked.inStock, true, 'base release stock flag');

    const variantId = trackedVariantProduct.variants[0]._id.toString();
    const [variantA, variantB] = await Promise.all([
      Product.findById(trackedVariantProduct._id),
      Product.findById(trackedVariantProduct._id),
    ]);
    const variantRace = await Promise.allSettled([
      variantA.reserveVariantInventory(variantId, 1),
      variantB.reserveVariantInventory(variantId, 1),
    ]);
    assertEqual(variantRace.filter((result) => result.status === 'fulfilled').length, 1, 'variant inventory race winners');
    assertEqual(variantRace.filter((result) => result.status === 'rejected').length, 1, 'variant inventory race losers');
    let refreshedVariant = await Product.findById(trackedVariantProduct._id);
    assertEqual(refreshedVariant.variants[0].reservedQuantity, 1, 'variant race reserved quantity');
    await refreshedVariant.releaseVariantInventory(variantId, 1);
    refreshedVariant = await Product.findById(trackedVariantProduct._id);
    assertEqual(refreshedVariant.variants[0].reservedQuantity, 0, 'variant release reserved quantity');
    assertEqual(refreshedVariant.variants[0].inStock, true, 'variant release stock flag');

    const trackedOrder = await request('/api/orders/guest', {
      method: 'POST',
      body: JSON.stringify({
        items: [{ productId: trackedProduct._id.toString(), quantity: 1 }],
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
    assert(trackedOrder.status === 201, `tracked guest order status ${trackedOrder.status}: ${JSON.stringify(trackedOrder.body)}`);
    trackedOrderReserved = true;
    assertEqual(trackedOrder.body?.data?.inventoryReserved, true, 'new order reservation flag');
    refreshedTracked = await Product.findById(trackedProduct._id);
    assertEqual(refreshedTracked.reservedQuantity, 1, 'checkout reservation quantity');
    await mongoose.connection.collection('orders').deleteOne({ _id: new mongoose.Types.ObjectId(trackedOrder.body.data._id) });
    await refreshedTracked.releaseInventory(1);
    trackedOrderReserved = false;
    refreshedTracked = await Product.findById(trackedProduct._id);
    assertEqual(refreshedTracked.reservedQuantity, 0, 'manual smoke reservation cleanup');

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
    assertEqual(create.body.data.total, 270, 'variant-priced total mismatch');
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
    if (trackedOrderReserved) {
      const cleanupTracked = await Product.findById(trackedProduct._id);
      if (cleanupTracked) await cleanupTracked.releaseInventory(1);
    }
    await Product.deleteOne({ _id: product._id });
    await Product.deleteOne({ _id: trackedProduct._id });
    await Product.deleteOne({ _id: trackedVariantProduct._id });
    await mongoose.disconnect();
  }
})().catch((error) => {
  console.error(error);
  process.exit(1);
});
