const PREFIX = 'guest-order-token:';

export function storeGuestOrderToken(orderId: string, token?: string) {
  if (!orderId || !token) return;
  localStorage.setItem(`${PREFIX}${orderId}`, token);
}

export function getGuestOrderToken(orderId?: string) {
  if (!orderId) return '';
  return localStorage.getItem(`${PREFIX}${orderId}`) || '';
}
