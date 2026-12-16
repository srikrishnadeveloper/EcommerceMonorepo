const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// Every controller and route module must at least parse and load. The unit
// suites exercise individual modules, so a syntax error or bad require in an
// untested controller (orderController once shipped a broken line this way)
// would otherwise only surface in production boot.

const loadable = (dir) =>
  fs.readdirSync(path.join(__dirname, '..', 'src', dir))
    .filter((f) => f.endsWith('.js'))
    .map((f) => path.join(__dirname, '..', 'src', dir, f));

for (const file of [...loadable('controllers'), ...loadable('routes')]) {
  test(`${path.basename(file)} loads without error`, () => {
    assert.doesNotThrow(() => require(file), `${file} failed to load`);
  });
}
