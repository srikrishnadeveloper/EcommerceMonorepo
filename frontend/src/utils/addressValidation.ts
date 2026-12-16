// Shared shipping-address format validation, mirroring the server-side rules
// in backend/src/controllers/orderController.js. Keep both in sync.
export const PHONE_PATTERN = /^\+?[0-9][0-9\s()\-]{5,18}[0-9]$/;
export const POSTAL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9\s\-]{2,9}$/;
export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const isValidPhone = (phone: string): boolean => {
  const trimmed = phone.trim();
  if (!PHONE_PATTERN.test(trimmed)) return false;
  const digits = trimmed.replace(/[^0-9]/g, '');
  return digits.length >= 7 && digits.length <= 15;
};

export const isValidPostalCode = (postalCode: string): boolean =>
  POSTAL_PATTERN.test(postalCode.trim());

export const isValidEmail = (email: string): boolean =>
  EMAIL_PATTERN.test(email.trim());
