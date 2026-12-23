// Idempotent fixture seeding for the playwright e2e harness (CI or local).
//
// The e2e suite exercises the REAL money path — product page, cart, checkout,
// order creation — so it needs a known in-stock product, a loginable customer
// and an admin. Everything here is upserted: safe to run repeatedly, and safe
// against a throwaway CI database. Never run against production: the customer
// password is a public test credential by design.
//
//   DATABASE=mongodb://localhost:27017/ecommerce_ci node scripts/seed-e2e-fixtures.js

const mongoose = require('mongoose');

const Category = require('../src/models/Category');
const Product = require('../src/models/Product');
const User = require('../src/models/User');
const Admin = require('../src/models/Admin');

const CUSTOMER_EMAIL = process.env.E2E_USER_EMAIL || 'e2e@test.local';
const CUSTOMER_PASSWORD = process.env.E2E_USER_PASSWORD || 'E2eTest@12345';

async function seed() {
  const uri = process.env.DATABASE || 'mongodb://localhost:27017/ecommerce_ci';
  if (!/localhost|127\.0\.0\.1|ecommerce_ci/.test(uri)) {
    console.error('Refusing to seed e2e fixtures into a non-local database:', uri.replace(/\/\/.*@/, '//<redacted>@'));
    process.exit(1);
  }
  await mongoose.connect(uri);

  // Category first — products require a categoryId.
  const category = await Category.findOneAndUpdate(
    { name: 'E2E Fixtures' },
    // slug must be explicit: upserts bypass the model's slug-generating
    // pre-save hook, and the unique slug index otherwise collides on null
    // against any other hook-bypassed category (CI red 2026-12-19).
    { $setOnInsert: { name: 'E2E Fixtures', slug: 'e2e-fixtures', description: 'Fixture category for end-to-end tests' } },
    { upsert: true, new: true }
  );

  const products = [
    {
      name: 'Almond Flour',
      slug: 'almond-flour',
      price: 449,
      description: 'Finely ground premium almonds — fixture product for end-to-end checkout tests.',
      category: category.name,
      categoryId: category._id,
      images: ['/images/placeholder.svg'],
      sizes: [{ name: '500g', price: 449 }],
      inStock: true,
      stockQuantity: 25
    }
  ];

  for (const p of products) {
    const { inStock, stockQuantity, ...insertRest } = p;
    await Product.findOneAndUpdate(
      { slug: p.slug },
      // reservedQuantity must reset too: abandoned e2e orders leave
      // reservations behind, so available stock (stock - reserved) otherwise
      // shrinks on every reseeded run until the fixture quietly unbuyables
      // itself. In a throwaway CI database there is no legitimate reservation
      // to preserve.
      { $set: { inStock, stockQuantity, reservedQuantity: 0 }, $setOnInsert: insertRest },
      { upsert: true, returnDocument: 'after', runValidators: false }
    );
  }

  // Admin fixture — must NOT rely on createSuperAdmin.js: that script refuses
  // to create anything once ANY priority-1 admin exists, and the smoke suite's
  // visibility check upserts its own priority-1 admin into the same database
  // earlier in the job (CI red layer three, 2026-12-19). Upsert by username
  // instead. passwordConfirm is validated only when both fields are set, and
  // the pre-save hook hashes once.
  const ADMIN_USER = process.env.E2E_ADMIN_USER || 'uitest-admin';
  const ADMIN_PASS = process.env.E2E_ADMIN_PASSWORD || 'UiTest@12345';
  const existingAdmin = await Admin.findOne({ username: ADMIN_USER });
  if (!existingAdmin) {
    await Admin.create({
      username: ADMIN_USER,
      password: ADMIN_PASS,
      name: 'E2E Fixture Admin',
      email: 'e2e-admin@test.local',
      priority: 2,
      isActive: true,
    });
  } else {
    // Hermetic reset (2026-12-23): the admin e2e suite contains a password-
    // rotation test that rotates this account's password and never rotates
    // back — every subsequent local run then fails login 12/13 while CI
    // stays green on its fresh database, hiding the divergence. Reset the
    // password through the model so the pre-save hook hashes exactly once.
    // Always reset (cheap) rather than sniffing drift — rotation is the
    // common case and an unnecessary reset is harmless.
    existingAdmin.password = ADMIN_PASS;
    if (existingAdmin.isActive === false) existingAdmin.isActive = true;
    await existingAdmin.save();
  }

  const existing = await User.findOne({ email: CUSTOMER_EMAIL });
  if (!existing) {
    // The model's pre-save hook hashes the password; passwordConfirm is only
    // validated when both fields are set.
    await User.create({
      name: 'E2E Harness',
      email: CUSTOMER_EMAIL,
      password: CUSTOMER_PASSWORD,
      passwordConfirm: CUSTOMER_PASSWORD,
      emailVerified: true
    });
  } else {
    // Hermetic reset (2026-12-23): prior suite runs mutate this user — address
    // management tests add addresses, profile tests rename it — and the dirt
    // then breaks OTHER tests on the next run (checkout validation assertions
    // fail because a saved address autofills the form; CI stays green because
    // CI is always fresh, hiding the divergence locally). Reset the mutable
    // profile state every seed so local re-runs match CI exactly. Orders and
    // reviews are left alone — tests key on fresh creations, not history.
    const dirty =
      (existing.addresses && existing.addresses.length > 0) ||
      existing.name !== 'E2E Harness';
    if (dirty) {
      await User.updateOne(
        { _id: existing._id },
        { $set: { addresses: [], name: 'E2E Harness' } }
      );
      console.log('e2e customer reset to pristine (addresses cleared, name restored)');
    }
  }

  // Seed a WhatsApp support number so the floating support button renders in
  // the harness — the button stays invisible until configured, which is how
  // two serious accessibility violations (white-on-brand-green contrast,
  // label/name mismatch) survived every surface scan: CI never rendered it.
  try {
    const SiteConfig = require('../src/models/SiteConfig');
    const existingConfig = await SiteConfig.findOne({ key: 'contactUs' });
    if (!existingConfig) {
      await SiteConfig.create({
        key: 'contactUs',
        config: { whatsapp: '9876543210', phone: '9876543210', email: 'support@test.local' },
        version: 1,
        isActive: true,
      });
    }
  } catch (e) {
    console.log('contactUs config seed skipped:', e.message);
  }

  const counts = {
    products: await Product.countDocuments({ slug: 'almond-flour' }),
    customer: await User.countDocuments({ email: CUSTOMER_EMAIL })
  };
  console.log('e2e fixtures ready:', JSON.stringify(counts));
  await mongoose.disconnect();
}

seed().catch((err) => {
  console.error('fixture seeding failed:', err.message);
  process.exit(1);
});
