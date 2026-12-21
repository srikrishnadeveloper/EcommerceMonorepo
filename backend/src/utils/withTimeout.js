// Bounded external calls: the Razorpay and SendGrid SDKs set no default
// timeout, so a stalled gateway connection would hold a payment-verification
// or refund request open indefinitely — inventory stays reserved, the customer
// watches a spinner, and the handler never reaches the release-on-failure
// path. Promise.race is the robust shape here because the SDKs do not expose
// their axios instances for cancellation or timeout configuration.
const withTimeout = (promise, ms, label) => Promise.race([
  promise,
  new Promise((_, reject) => {
    setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  })
]);

const GATEWAY_TIMEOUT_MS = 15000;

module.exports = { withTimeout, GATEWAY_TIMEOUT_MS };
