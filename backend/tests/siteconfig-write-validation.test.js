const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

// Write-validation contract pins: /api/siteconfig/validate existed for years
// as a manual-only endpoint while the upsert write path accepted arbitrary
// JSON — malformed shapes (wrong key names, mistyped values) silently entered
// the store and broke storefront rendering invisibly (the partial-config
// destruction family). The validator is now enforced on every write.

const src = readFileSync(join(__dirname, '..', 'src', 'controllers', 'siteConfigController.js'), 'utf8');

test('validation core is a pure function shared by both endpoints', () => {
  assert.match(src, /const validateConfigPayload = \(config\) => \{/, 'pure validator exists');
  assert.match(src, /validateConfigPayload\(config\)/, 'manual endpoint uses the shared core');
});

test('the upsert write path enforces validation before persisting', () => {
  // The upsert handler must call the validator and reject on errors —
  // ordering matters: the 400 must be possible before findOneAndUpdate runs.
  const upsertStart = src.indexOf('const upsertSiteConfig = async');
  const upsertEnd = src.indexOf('const deleteSiteConfig');
  const upsert = src.slice(upsertStart, upsertEnd);
  const validatePos = upsert.indexOf('validateConfigPayload(validationSubject)');
  const persistPos = upsert.indexOf('findOneAndUpdate');
  assert.ok(validatePos !== -1, 'upsert validates the write');
  assert.ok(validatePos < persistPos, 'validation runs before persistence');
  assert.match(upsert, /res\.status\(400\)/, 'invalid shapes are refused with 400');
});

test('per-key writes validate in their section wrapper so section rules apply', () => {
  // The validator understands the consolidated shape (config.announcementbar.x);
  // a per-key write must be wrapped as { [key]: config } or every rule silently
  // evaluates against undefined and never fires.
  assert.match(src, /\{ \[configKey\]: config \}/, 'per-key writes wrapped for validation');
});

test('unknown sections stay permissive — validation is strict only where semantics exist', () => {
  // Custom keys produce no errors by construction (the validator only knows
  // branding/navigation/hero/announcementbar); tightening this pin if future
  // keys gain semantics is intentional.
  const validateStart = src.indexOf('const validateConfigPayload');
  const validateEnd = src.indexOf('return { errors, warnings }');
  const core = src.slice(validateStart, validateEnd);
  assert.doesNotMatch(core, /unknown key/i, 'no blanket rejection of unrecognized sections');
});
