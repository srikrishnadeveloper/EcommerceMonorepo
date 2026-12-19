const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

// Schema/query consistency gate — 2026-12-19. Three production defects in one
// class: growth utilities queried isVerified (schema: emailVerified, two
// revenue features silently dead for their entire lifetime) and customer
// analytics counted users by a createdAt the schema never stamped. Mongoose
// strict mode strips unknown fields on write, so a query on a nonexistent
// field matches NOTHING, silently, forever. This test cross-checks every
// static Model.query({...}) literal's top-level keys against the model's
// schema paths so the class cannot regress.

const models = {};
for (const f of fs.readdirSync(path.join(__dirname, '..', 'src', 'models'))) {
  if (f.endsWith('.js')) {
    const m = require(path.join(__dirname, '..', 'src', 'models', f));
    if (m.modelName) models[m.modelName] = m;
  }
}

function fieldExistsInSchema(model, key) {
  if (!models[model]) return true; // unknown model — not ours to judge
  const paths = models[model].schema.paths;
  if (key in paths) return true;
  if (['_id', 'id', '__v'].includes(key)) return true;
  if (key.startsWith('$')) return true;
  // nested root: schema stores 'refundInfo.amount' — a query on
  // 'refundInfo.processedAt' is valid when any refundInfo.* path exists
  const root = key.split('.')[0];
  return Object.keys(paths).some((p) => p === root || p.startsWith(root + '.'));
}

function scanSource(file) {
  const src = fs.readFileSync(file, 'utf8');
  const misses = [];
  const re = /(User|Product|Order|Coupon|Review|Category|SiteConfig|BackInStockSubscription|NewsletterSubscription|ContactInquiry|Admin)\s*\.\s*(find|findOne|countDocuments|updateOne|updateMany|distinct|deleteOne|deleteMany|findOneAndUpdate)\s*\(\s*\{([^}]*)\}/g;
  let m;
  while ((m = re.exec(src))) {
    const [, model, , body] = m;
    // strip nested object literals crudely so only depth-1 keys survive
    let stripped = '';
    let depth = 0;
    for (const ch of body) {
      if (ch === '{') depth++;
      else if (ch === '}') depth--;
      else if (depth === 0) stripped += ch;
    }
    const keyRe = /(?:^|,)\s*(?:'([^']+)'|"([^"]+)"|([A-Za-z_$][\w$]*))\s*:/g;
    let km;
    while ((km = keyRe.exec(stripped))) {
      const key = km[1] || km[2] || km[3];
      if (!key || key.startsWith('$')) continue;
      if (!fieldExistsInSchema(model, key)) {
        misses.push(`${path.basename(file)}: ${model} query key '${key}' is not in the schema`);
      }
    }
  }
  return misses;
}

function walk(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) out.push(...walk(p));
    else if (f.endsWith('.js')) out.push(...scanSource(p));
  }
  return out;
}

test('every static model query references only schema-backed fields', () => {
  const misses = walk(path.join(__dirname, '..', 'src'));
  assert.deepStrictEqual(misses, [], `schema/query mismatches:\n${misses.join('\n')}`);
});

test('User schema carries timestamps (customer analytics depend on createdAt)', () => {
  assert.ok(models.User.schema.options.timestamps, 'timestamps must be enabled');
  assert.ok('createdAt' in models.User.schema.paths, 'createdAt path must exist');
});
