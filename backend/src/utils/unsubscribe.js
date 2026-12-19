const crypto = require('crypto');

// Stateless HMAC-signed unsubscribe links: the token is sha256-hmac of the
// lowercased email keyed on the server JWT secret, so no token storage is
// needed and links never expire into a broken state. Not reversible, not
// guessable without the secret.
function signUnsubscribeEmail(email) {
  const normalized = String(email || '').trim().toLowerCase();
  return crypto
    .createHmac('sha256', String(process.env.JWT_SECRET || ''))
    .update(`unsubscribe:${normalized}`)
    .digest('hex');
}

function verifyUnsubscribeToken(email, token) {
  if (!email || !token || typeof token !== 'string') return false;
  const expected = signUnsubscribeEmail(email);
  if (expected.length !== token.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}

function unsubscribeUrlFor(email) {
  const base = (process.env.STOREFRONT_URL || process.env.FRONTEND_URL || '').replace(/\/$/, '');
  const apiBase = process.env.PUBLIC_API_URL || base;
  if (!apiBase) return undefined;
  const token = signUnsubscribeEmail(email);
  return `${apiBase}/api/marketing/unsubscribe?e=${encodeURIComponent(String(email).trim().toLowerCase())}&t=${token}`;
}

// Footer appended to every campaign email. Plain, honest, one click — no
// login, no confirmation maze.
function appendUnsubscribeFooter(html, email) {
  const url = unsubscribeUrlFor(email);
  if (!url) return html;
  const footer = `
    <div style="margin-top: 32px; padding-top: 16px; border-top: 1px solid #e5e5e5; font-size: 12px; color: #888; text-align: center;">
      You received this email because you shopped or subscribed at NutriNuts.
      <a href="${url}" style="color: #888; text-decoration: underline;">Unsubscribe from marketing emails</a>
    </div>`;
  if (html.includes('</body>')) return html.replace('</body>', `${footer}</body>`);
  return html + footer;
}

module.exports = { signUnsubscribeEmail, verifyUnsubscribeToken, unsubscribeUrlFor, appendUnsubscribeFooter };
