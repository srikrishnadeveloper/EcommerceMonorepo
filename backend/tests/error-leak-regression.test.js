const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Error-leakage regression: internal error text must never reach API clients
// verbatim. History: this class was fixed three times and kept recurring in
// new idioms — `error: err.message` properties, `details:` fields, and
// concatenations each evaded the sweep that fixed the previous idiom. A static
// scan is the only durable protection: it enumerates the variable ANYWHERE in
// response construction rather than one syntactic pattern.
//
// Legitimate uses this scan permits:
//  - dev-gated detail: `NODE_ENV === 'development' ? error.message : undefined`
//  - operational discrimination: `error.statusCode ? error.message : 'Server Error'`
//  - exact-match whitelists: `error.message === 'Razorpay keys are missing...'`
//  - validation messages: `err.message` inside Object.values(error.errors) maps
//  - logging: console.error / console.warn lines

const controllersDir = path.join(__dirname, '..', 'src', 'controllers');

function scanFile(file) {
  const src = fs.readFileSync(file, 'utf8');
  const lines = src.split('\n');
  const violations = [];
  lines.forEach((line, i) => {
    if (!/(err|error)\.message/.test(line)) return;
    if (/console\.(error|warn|log)/.test(line)) return;
    if (/NODE_ENV/.test(line)) return;
    if (/error\.statusCode \?/.test(line)) return;
    if (/=== ['"]/.test(line) || /!== ['"]/.test(line)) return; // exact-match whitelist comparisons
    if (/\.map\(/.test(line) && /errors\)/.test(line)) return; // Object.values(error.errors).map validation extraction
    if (/^\s*(\/\/|\*)/.test(line)) return; // comments
    // A response-construction use: the line assigns/passes err.message as a
    // value inside an object literal, concatenation, or ternary fallback.
    if (/(:|\|\||\+)\s*(err|error)\.message/.test(line) || /(err|error)\.message\s*\|\|/.test(line)) {
      violations.push(`${path.basename(file)}:${i + 1}: ${line.trim()}`);
    }
  });
  return violations;
}

test('controllers never echo raw internal error text to API clients', () => {
  // errorController.js is the discrimination module itself: sendErrorDev is
  // dev-only by dispatch and sendErrorProd passes err.message only for
  // isOperational errors (AppError instances deliberately constructed with
  // user-safe messages). Verified correct by inspection — exempting it here
  // is scoping, not a hole: every OTHER controller is still scanned.
  const files = fs.readdirSync(controllersDir).filter((f) => f.endsWith('.js') && f !== 'errorController.js');
  const all = [];
  for (const f of files) {
    all.push(...scanFile(path.join(controllersDir, f)));
  }
  assert.deepEqual(all, [], `raw error-message leaks in response construction:\n${all.join('\n')}`);
});
