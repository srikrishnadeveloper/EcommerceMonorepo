// Checkout draft privacy: the sessionStorage draft must not survive the end
// of an authenticated session — otherwise customer A's address and phone
// restore into customer B's checkout on a shared device. Every sign-out
// path (explicit logout, account-page logout, forced 401 clears) must erase
// it. The key lives here so the erase paths and the checkout page can never
// drift apart.
export const CHECKOUT_DRAFT_KEY = 'checkout-draft';

export function clearCheckoutDraft(): void {
  try {
    window.sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
  } catch {
    // storage unavailable — nothing to erase
  }
}
