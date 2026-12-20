// Checkout draft privacy: session continuity is not user continuity. Drafts
// are scoped to the authenticated customer (or the unauthenticated guest
// continuity), the original unscoped key is never migrated, and every
// sign-out path erases all checkout drafts in the shared browser session.
export const CHECKOUT_DRAFT_KEY_PREFIX = 'checkout-draft';
export const CHECKOUT_DRAFT_VERSION = 1;

const GUEST_OWNER = 'guest';

const BILLING_FIELDS = [
  'firstName',
  'lastName',
  'country',
  'city',
  'state',
  'postalCode',
  'address',
  'phone',
  'email',
  'orderNotes',
] as const;

export type CheckoutDraftBilling = Partial<Record<(typeof BILLING_FIELDS)[number], string>>;

export function checkoutDraftKey(ownerId: string): string {
  return `${CHECKOUT_DRAFT_KEY_PREFIX}:${ownerId}`;
}

export function checkoutDraftOwnerId(user: unknown): string {
  if (!user || typeof user !== 'object' || Array.isArray(user)) return GUEST_OWNER;
  const record = user as Record<string, unknown>;
  const id = record._id ?? record.id;
  if (typeof id === 'string' && id.trim()) return `user:${id}`;
  if (typeof id === 'number' && Number.isFinite(id)) return `user:${id}`;
  const email = record.email;
  if (typeof email === 'string' && email.trim()) return `user:${email.trim().toLowerCase()}`;
  return GUEST_OWNER;
}

export function readCheckoutDraftOwnerId(): string {
  if (typeof window === 'undefined') return GUEST_OWNER;
  try {
    const raw = window.localStorage.getItem('user');
    return checkoutDraftOwnerId(raw ? JSON.parse(raw) : null);
  } catch {
    return GUEST_OWNER;
  }
}

export function currentCheckoutDraftKey(): string {
  return checkoutDraftKey(readCheckoutDraftOwnerId());
}

export function parseCheckoutDraft(rawText: string): CheckoutDraftBilling | null {
  let raw: unknown;
  try {
    raw = JSON.parse(rawText);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const wrapper = raw as Record<string, unknown>;
  if (wrapper.version !== CHECKOUT_DRAFT_VERSION) return null;
  const billing = wrapper.billingDetails;
  if (!billing || typeof billing !== 'object' || Array.isArray(billing)) return null;

  const input = billing as Record<string, unknown>;
  const clean: CheckoutDraftBilling = {};
  for (const field of BILLING_FIELDS) {
    const value = input[field];
    if (value === undefined) continue;
    if (typeof value !== 'string') return null;
    clean[field] = value;
  }
  return clean;
}

export function clearCheckoutDraft(ownerKey?: string): void {
  if (typeof window === 'undefined') return;
  try {
    // Order completion passes its owner key so one customer's completion does
    // not destroy another owner's still-private draft. Auth boundaries omit
    // the key and erase the whole shared-browser session instead.
    if (ownerKey) {
      window.sessionStorage.removeItem(ownerKey);
      return;
    }
    for (let index = window.sessionStorage.length - 1; index >= 0; index -= 1) {
      const key = window.sessionStorage.key(index);
      if (key === CHECKOUT_DRAFT_KEY_PREFIX || key?.startsWith(`${CHECKOUT_DRAFT_KEY_PREFIX}:`)) {
        window.sessionStorage.removeItem(key);
      }
    }
  } catch {
    // storage unavailable — sign-out must still proceed
  }
}
