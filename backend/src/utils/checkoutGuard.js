const crypto = require('node:crypto');
const mongoose = require('mongoose');

// Checkout idempotency guard — born 2026-12-19 after the double-submit race
// was proven live on the cart path (two concurrent checkouts = two orders).
// The cart path is protected by the atomic cart claim, but items-based
// checkouts (the storefront's real checkout, plus guest checkout) carry no
// server-side consumable state — the only correct protection is an
// idempotency guard: an atomic insert keyed on the exact order shape.
//
// Semantics:
//  - the FIRST submission of an identical order shape acquires the guard
//  - concurrent/immediate duplicates lose and get an honest 409
//  - failure paths release the guard explicitly so correct-and-retry works
//  - success leaves the guard to TTL-expire (2 minutes) — long enough to
//    absorb double-clicks and retry storms, short enough that a customer
//    deliberately reordering the same items is never blocked

const checkoutGuardSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true },
  createdAt: { type: Date, default: Date.now },
});
// Single declarations throughout — `unique: true` already creates the key
// index (adding `index: true` on the same field is a duplicate definition,
// and mongoose refuses to apply options from duplicates), likewise the TTL
// lives only here, not in the field definition.
checkoutGuardSchema.index({ createdAt: 1 }, { expireAfterSeconds: 120 });

const CheckoutGuard =
  mongoose.models.CheckoutGuard || mongoose.model('CheckoutGuard', checkoutGuardSchema);

function canonicalOrderFingerprint(parts) {
  const canonicalItems = (parts.items || [])
    .map((item) => [
      String(item.product || item.productId || ''),
      String(item.quantity ?? ''),
      String(item.selectedSize || ''),
      String(item.selectedColor || ''),
    ].join(':'))
    .sort()
    .join('|');
  const addr = parts.shippingAddress || {};
  const addrFp = [addr.fullName, addr.phone, addr.addressLine1, addr.city, addr.postalCode]
    .map((v) => String(v || '').trim().toLowerCase())
    .join('|');
  return crypto
    .createHash('sha256')
    .update([parts.payer, canonicalItems, addrFp].join('::'))
    .digest('hex');
}

async function acquireCheckoutGuard(fingerprint) {
  try {
    await CheckoutGuard.create({ key: fingerprint });
    return true;
  } catch (error) {
    if (error && error.code === 11000) return false;
    // a guard-store failure must never block checkout — fail open and log
    console.error('Checkout guard acquire error (failing open):', error.message);
    return true;
  }
}

async function releaseCheckoutGuard(fingerprint) {
  try {
    await CheckoutGuard.deleteOne({ key: fingerprint });
  } catch (error) {
    console.error('Checkout guard release error:', error.message);
  }
}

module.exports = { canonicalOrderFingerprint, acquireCheckoutGuard, releaseCheckoutGuard };
