// Bounded external calls: the Razorpay and SendGrid SDKs set no default
// timeout, so a stalled gateway connection would hold a payment-verification
// or refund request open indefinitely. A timeout only means the outcome is
// indeterminate to this process; it does not prove a write did not reach the
// gateway, so callers that wrap money-moving writes must reconcile before
// retrying or reporting failure.
class GatewayTimeoutError extends Error {
  constructor(label, ms) {
    super(`${label} timed out after ${ms}ms`);
    this.name = 'GatewayTimeoutError';
    this.isGatewayTimeout = true;
  }
}

const withTimeout = (promise, ms, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new GatewayTimeoutError(label, ms)), ms);
  Promise.resolve(promise).then(
    value => {
      clearTimeout(timer);
      resolve(value);
    },
    error => {
      clearTimeout(timer);
      reject(error);
    }
  );
});

const isGatewayTimeout = error => error?.isGatewayTimeout === true;

const GATEWAY_TIMEOUT_MS = 15000;

module.exports = { withTimeout, isGatewayTimeout, GatewayTimeoutError, GATEWAY_TIMEOUT_MS };
