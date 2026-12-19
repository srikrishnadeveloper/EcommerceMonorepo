const test = require('node:test');
const assert = require('node:assert');

// The moderation queue is the enforcement half of the anti-abuse gate: if
// status transitions don't flow into product aggregates, approving a review
// would never publish it and rejecting one would never hide it — the queue
// would be decorative. This pins the full lifecycle at the model level.
test('review moderation: pending invisible, approve publishes aggregate, reject removes it', async () => {
  if (!process.env.DATABASE) return;
  const mongoose = require('mongoose');
  await mongoose.connect(process.env.DATABASE);
  const db = mongoose.connection.db;
  const prod = await db.collection('products').findOne({});
  assert.ok(prod, 'seeded product required');
  const Review = require('../src/models/Review');
  require('../src/models/Product');

  const uid = new mongoose.Types.ObjectId();
  const stamp = Date.now();
  let review;
  try {
    await db.collection('users').insertOne({
      _id: uid, name: 'RM', email: `rm-${stamp}@test.local`, password: 'x',
      emailVerified: true, role: 'user', cart: [], wishlist: [], createdAt: new Date(), updatedAt: new Date()
    });
    review = await Review.create({
      product: prod._id, user: uid, rating: 5, comment: 'moderation lifecycle probe',
      status: 'pending'
    });

    // Give the post-save hook a tick to settle, then read the product.
    await new Promise((r) => setTimeout(r, 150));
    let fresh = await db.collection('products').findOne({ _id: prod._id });
    const pendingReviews = fresh.reviews || 0;
    const baseline = await db.collection('reviews').countDocuments({ product: prod._id, status: 'approved', _id: { $ne: review._id } });
    assert.strictEqual(pendingReviews, baseline, 'a pending review must not count toward the public aggregate');

    review.status = 'approved';
    await review.save();
    await new Promise((r) => setTimeout(r, 150));
    fresh = await db.collection('products').findOne({ _id: prod._id });
    assert.strictEqual(fresh.reviews, baseline + 1, 'approving publishes the review into the aggregate');

    review.status = 'rejected';
    await review.save();
    await new Promise((r) => setTimeout(r, 150));
    fresh = await db.collection('products').findOne({ _id: prod._id });
    assert.strictEqual(fresh.reviews, baseline, 'rejecting removes the review from the aggregate again');

    await Review.findByIdAndDelete(review._id);
    await new Promise((r) => setTimeout(r, 150));
    fresh = await db.collection('products').findOne({ _id: prod._id });
    assert.strictEqual(fresh.reviews, baseline, 'deletion recalculates to the true baseline');
    review = null;
  } finally {
    if (review) await Review.findByIdAndDelete(review._id).catch(() => {});
    await db.collection('users').deleteOne({ _id: uid });
    await mongoose.disconnect();
  }
});

// Static pin — the 2026-12-19 slug-resolution fix. Storefront product pages
// live at slug URLs, so eligibility checks arrive as slugs; the controller
// must resolve them BEFORE the ObjectId validity gate or every check 400s.
test('canReviewProduct resolves slugs before the ObjectId gate', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/controllers/reviewController.js'), 'utf8');
  const fnStart = src.indexOf('const canReviewProduct');
  assert.ok(fnStart > 0, 'canReviewProduct exists');
  const body = src.slice(fnStart, fnStart + 3000);
  const slugPos = body.indexOf('Product.findOne({ slug:');
  const gatePos = body.indexOf('ObjectId.isValid(rawProductId)');
  assert.ok(slugPos > 0, 'slug resolution present');
  assert.ok(gatePos > 0, 'objectid gate present');
  assert.ok(slugPos < gatePos + 400, 'resolution must wrap the gate, not follow rejection');
  // the lookups downstream must use the RESOLVED id, not the raw param
  assert.ok(!body.slice(slugPos).includes("'items.product': rawProductId"), 'order lookup must not use the raw param');
});

// Same class in the write path: the review form submits the slug as productId,
// so createReview must resolve slugs too — otherwise submission is impossible
// on every product page (verified end-to-end 2026-12-19: 201 by slug).
test('createReview resolves slug productIds from the form', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/controllers/reviewController.js'), 'utf8');
  const fnStart = src.indexOf('const createReview');
  assert.ok(fnStart > 0, 'createReview exists');
  const body = src.slice(fnStart, fnStart + 2500);
  assert.ok(body.includes('Product.findOne({ slug: rawProductId })'), 'slug resolution present');
  assert.ok(body.includes('findById(productId)'), 'existence check uses resolved id');
});
