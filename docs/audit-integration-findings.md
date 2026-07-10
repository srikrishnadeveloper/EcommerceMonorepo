**Reconciled: 9 fixed, 42 still open, 8 partial (of 59 total).**

# Integration & System Findings

**Auditor:** AUDIT-3 (Integration / System)
**Date:** 2026-07-07
**Scope:** Cross-app seams between frontend, adminfrontend, backend, and deployment configs

> 8 parallel subagents ran across API contracts, CORS/env, auth tokens, images, SiteConfig, currency, seeding, and deployment. Findings are de-duplicated and grouped by severity.

---

## CRITICAL

### C-1: Three Conflicting Render Backend URLs Across the Entire Codebase

| File | Line | URL |
|------|------|-----|
| `frontend/.env.production` | 2 | `ecommerce-monorepo-kzb8.onrender.com/api` (DEAD) |
| `adminfrontend/.env.production` | 2 | `ecommerce-monorepo-kzb8.onrender.com/api` (DEAD) |
| `frontend/vercel.json` | 6,12,16 | `backend-ghv0.onrender.com` |
| `adminfrontend/vercel.json` | 4,10,14,18 | `backend-ghv0.onrender.com` |
| `render.yaml` | 75,78,104,107 | `ecommerce-backend.onrender.com` |
| `DEPLOYMENT.md` | 11,86,92 | `ecommerce-backend.onrender.com` |
| `.github/workflows/deploy.yml` | 54,65 | `ecommerce-backend.onrender.com` |
| `.github/workflows/deploy.yml` | 128 | `ecommerce-monorepo-kzb8.onrender.com` (DEAD) |

**STATUS: STILL OPEN** — All three conflicting URLs remain unchanged. No consolidation has occurred. `.env.production` files are gitignored (untracked) but still point at dead kzb8 URL on disk.

**Description:** Three distinct Render backend hostnames are in use. CLAUDE.md says `backend-ghv0` is current and `kzb8` is dead, yet `.env.production` files point at kzb8, `vercel.json` files point at ghv0, and `render.yaml` declares `ecommerce-backend` as the canonical name. At most one of these resolves to a live backend.

**Failure scenario:** Production builds reading `.env.production` embed the dead kzb8 URL. Vercel rewrites target `backend-ghv0`. A Render Blueprint deploy would create `ecommerce-backend`. Three different backends could be targeted simultaneously depending on the deployment path.

**Suggested fix:** Pick ONE authoritative backend URL. Add `.env.production` files to `.gitignore` (they should not be tracked — they duplicate Vercel dashboard env vars). Update `deploy.yml` line 128 fallback. Align `vercel.json` rewrites with `render.yaml`'s declared name.

---

### C-2: `render.yaml` and CI Use `VITE_API_BASE` but All Frontend Code Reads `VITE_API_BASE_URL`

| File(s) | Line | Uses |
|---------|------|------|
| `render.yaml` | 68, 97 | `VITE_API_BASE` |
| `.github/workflows/deploy.yml` | 54, 65 | `VITE_API_BASE` |
| `DEPLOYMENT.md` | 86, 92 | `VITE_API_BASE` |
| Every frontend/admin `.ts/.js` service file | 3-31 | `VITE_API_BASE_URL` |

**STATUS: STILL OPEN** — `render.yaml:68,97`, `deploy.yml:54,65`, and `DEPLOYMENT.md:86,92,193,247` still use `VITE_API_BASE`. All frontend/admin source code reads `VITE_API_BASE_URL` (correct). `deploy.yml:128` (Vercel deploy step) was fixed to use `VITE_API_BASE_URL`.

**Description:** Render Blueprint and GitHub Actions inject `VITE_API_BASE` (missing `_URL` suffix). Vite only exposes `VITE_`-prefixed vars by exact name match, so all builds silently get `undefined` and fall back to `/api`.

**Failure scenario:** Render builds embed the fallback `/api`. The Render rewrite proxies catch it in development, but the env var is effectively dead — an operator setting a value in the Render dashboard sees no effect. The `IMAGE_BASE_URL` derivation (which strips `/api` from the base URL) also produces wrong results.

**Suggested fix:** Change `key: VITE_API_BASE` to `key: VITE_API_BASE_URL` in `render.yaml` and `deploy.yml`. Update `DEPLOYMENT.md` tables.

---

### C-3: Admin Login Stores `data.data` But Backend Returns `{success, token, admin}` — Not `data`

| Side | File | Line |
|------|------|------|
| Backend response | `adminAuthController.js` | 67-79 |
| Broken consumer | `adminfrontend/src/pages/AdminLogin.tsx` | 52 |
| Working consumer | `adminfrontend/src/pages/LoginPage.tsx` | 41 |

**STATUS: STILL OPEN** — `AdminLogin.tsx:52` still reads `data.data` (should be `data.admin`). File was not removed. `LoginPage.tsx:41` correctly reads `data.admin`. Backend returns `{success, token, admin}` — no `data` wrapper.

**Description:** There are two duplicate admin login pages. `AdminLogin.tsx:52` reads `data.data` and stores `JSON.stringify(undefined)`. `LoginPage.tsx:41` correctly reads `data.admin`. The backend response shape is `{ success, message, token, admin: {...} }` — no `data` wrapper. After logging in via `AdminLogin.tsx`, all downstream code calling `JSON.parse(localStorage.getItem('adminInfo'))` crashes because the stored value is the string `"undefined"`.

**Failure scenario:** Super admin logs in via the broken login path → `adminInfo` becomes `"undefined"` → `JSON.parse("undefined")` throws → Admin Management menu is hidden even for priority-1 admins → session appears broken.

**Suggested fix:** Remove the duplicate `AdminLogin.tsx` page. Fix whichever login implementation is canonical to use `data.admin`.

---

### C-4: Product, Category, SiteConfig, and AboutUs Write Routes Have ZERO Authentication

| Routes | File | Lines |
|--------|------|-------|
| Product POST/PUT/DELETE/PATCH | `productRoutes.js` | 38-50 |
| Category POST/PUT/DELETE + bulk ops | `categoryRoutes.js` | 31-71 |
| SiteConfig all private routes | `siteConfigRoutes.js` | 17-63 (each has `// TODO: add auth`) |
| AboutUs PUT | `aboutUsRoutes.js` | 20-41 |

**STATUS: FIXED** — `protectAdmin` applied to all mutation routes in all four files. `productRoutes.js` uses `router.use(protectAdmin)`, others use inline middleware on each route. TODO comments in `siteConfigRoutes.js` are now stale (exist but misleading — auth was added).

**Description:** Every mutation endpoint for products, categories, site configuration, and about-us content is completely unprotected. No `protect`, `protectAdmin`, or `restrictTo` middleware is imported or applied. The `siteConfigRoutes.js` file even has TODO comments acknowledging the gap. An unauthenticated attacker can create/edit/delete products, categories, site config, and about-us content.

**Failure scenario:** Any unauthenticated user calls `POST /api/products`, `DELETE /api/categories/:id`, `PUT /api/siteconfig/maintenance` to enable maintenance mode, or `PUT /api/aboutus` to inject phishing links. Full admin-level data corruption with no auth barrier.

**Suggested fix:** Apply `protectAdmin` middleware to all mutation routes in these four route files. Use `router.use(protectAdmin)` above each protected block.

---

### C-5: Branding Logo Field Three-Way Shape Clash — Seed `light/dark` vs Admin `url` vs Frontend Type `light/dark/alt`

| Side | File | Line | Assumes |
|------|------|------|---------|
| Seed data | `seed-site-config.js` | 13-16 | `branding.logo.light`, `branding.logo.dark` |
| Admin BrandingTab | `BrandingTab.tsx` | 39 | `branding.logo.url` |
| Frontend type def | `types/SiteConfig.ts` | 8-13 | `logo: { light, dark, alt }` |
| Frontend Navbar | `Navbar.tsx` | 180 | `brandData?.logo?.url` |
| Frontend Footer | `Footer.tsx` | 136 | `configData.branding?.logo?.url` |

**STATUS: STILL OPEN** — Seed stores `{light, dark, alt}`, Admin expects `{url, alt}`, Frontend types declare `{light, dark, alt}` but runtime reads `logo.url`. Controller validate endpoint also checks for `light/dark`. All four sides remain unreconciled.

**Description:** The seed stores `logo.light`/`logo.dark`, the admin panel writes `logo.url`, the TypeScript type declares `light/dark/alt`, but runtime components (Navbar, Footer) read `logo.url`. After seeding, the logo field exists but at the wrong path — `logo.url` is absent so the site logo falls back to placeholder. After an admin saves branding, the seed's `light`/`dark` values are overwritten and lost.

**Failure scenario:** Fresh seed → site logo shows placeholder. Admin saves branding → logo works, but dark/light variants are lost. Re-seed → logo breaks again. TypeScript type-checking passes but is misleading.

**Suggested fix:** Align on one shape. Recommended: `logo: { url: string; alt: string }` everywhere. Update the seed to use `logo.url`. Update `frontend/src/types/SiteConfig.ts` to match.

---

### C-6: `tags` and `featured` Fields Missing from Product Schema But Used in Controller Queries and Seed

| Field | Seed | Controller/Schema |
|-------|------|-------------------|
| `tags` | `seedDatabase.js:76` maps it | `productController.js:86-89,99,359` queries/filters on it; `Product.js:187` defines text index on it — but **field not in schema** |
| `featured` | `seedDatabase.js:74,78` maps it; `seedDatabase.js:89` filters by it | **Field not in schema** |
| `features` | `seedDatabase.js:74` maps it | **Field not in schema** |

**STATUS: FIXED** — `tags: [String]`, `featured: { type: Boolean, default: false }`, and `features: [String]` added to `Product.js:182-194` with `FIX-BE-MODELS` comment.

**Description:** The Product Mongoose schema has no `tags`, `featured`, or `features` fields. Mongoose's `strict: true` (default) silently strips these on insert. The controller filters by `tags` (always returning zero results) and the text index references `tags` (may fail or be misleading). The seed's summary count filters by `featured` which is `undefined` for all documents.

**Failure scenario:** Any tag-based search or filter always returns empty. The text search index is broken. Featured collection queries return all products instead of featured-only.

**Suggested fix:** Either add `tags: [String]`, `featured: { type: Boolean, default: false }`, and `features: [String]` to the Product schema, or remove all references from the controller and seed.

---

### C-7: SiteConfig Seeding Strategy Conflict — Consolidated vs Per-Key + `siteConfig.json` Has Only 1/15 Expected Keys

| File | Strategy |
|------|----------|
| `seed-site-config.js` | Consolidated `{ key: 'all', config: { ... } }` with lowercase keys |
| `seedSiteConfig.js` | Per-key documents, reads `frontend/src/data/siteConfig.json` |
| `seed-footer-data.js` | Writes to consolidated `all` |
| `seed-features-section.js` | Per-key `homepage` document |
| Controller `siteConfigController.js` | Prefers `all`, falls back to per-key |

**STATUS: STILL OPEN** — Controller was made resilient (prefers consolidated `key:'all'`, falls back to per-key), but seed scripts still conflict. `seedSiteConfig.js` still creates 14 `undefined`-config per-key documents from incomplete `siteConfig.json`. `seed-features-section.js` writes per-key `homepage` (not consolidated). `seed-footer-data.js` uses consolidated but with wrong MongoDB port fallback (28000).

**Description:** Multiple seed scripts use conflicting storage strategies. Critically, `seedSiteConfig.js` reads `frontend/src/data/siteConfig.json` which contains ONLY `{ hero: { slides: [] } }` — 1 key of the 15 it destructures. All other keys resolve to `undefined`, so the seed inserts documents with `config: undefined` for branding, navigation, footer, etc. The controller merges these strategies at read time but the seed data is structurally broken.

**Failure scenario:** After running `seedSiteConfig.js`, queries for `/api/siteconfig/branding` return `null`/`undefined`. Navbar, Footer, AnnouncementBar all render hardcoded fallback defaults. The admin panel shows empty branded fields. Running seeds in different orders silently clobbers data.

**Suggested fix:** (1) Adopt one strategy — the consolidated `key:'all'` approach (since admin uses `PUT /siteconfig/all`). (2) Remove or fix `seedSiteConfig.js` to have full inline data or point at a complete JSON file. (3) Reconcile all seed scripts to write to `key:'all'` with consistent lowercase keys.

---

## HIGH

### H-1: Admin JWT Tokens Never Expire

| File | Line |
|------|------|
| `adminAuth.js` | 85 |
| `adminAuthController.js` | 65 |
| `adminAuthRoutes.js` | 64 |

**STATUS: FIXED** — All three admin signing sites (`adminAuth.js:87-92`, `adminAuthController.js:67`, `adminAuthRoutes.js:66`) now include `{ expiresIn: '24h' }`.

**Description:** Admin tokens are signed without `expiresIn`. A comment in `adminAuth.js` says "No expiresIn = token never expires". There is no refresh mechanism, no blacklist, and no token version to force invalidation. A leaked admin token grants indefinite access. `Finding C-4` (no auth on several route files) amplifies this: even if auth were added, the token would be eternal.

**Failure scenario:** An admin token leaked via XSS, browser sync, or network interception works forever. The only way to invalidate all tokens is to change `JWT_SECRET` (which also invalidates all customer tokens, per H-2).

**Suggested fix:** Add `expiresIn` (e.g., `24h`). Implement a token version field on the Admin model. Add a refresh endpoint.

---

### H-2: Customer and Admin Token Systems Share the Same `JWT_SECRET` and Identical Payload Shape

| Side | File | Line |
|------|------|------|
| Customer sign | `authController.js` | 350-352 |
| Admin sign | `adminAuthController.js` | 65 |
| Customer verify | `auth.js` | 21 |
| Admin verify | `adminAuth.js` | 27 |

**STATUS: PARTIALLY FIXED** — Admin tokens now sign/verify with `ADMIN_JWT_SECRET` (falls back to `JWT_SECRET`). Customer tokens use `JWT_SECRET` only. Payload shapes remain identical (`{id: ...}`) with no `type` discriminator. `ADMIN_JWT_SECRET` is missing from `config.env.example`, so default behavior (no env var set) still shares `JWT_SECRET`.

**Description:** Both systems sign with `process.env.JWT_SECRET` and both store `{ id: ObjectId }` as the payload. The only separation is which Mongoose model the middleware queries (`User` vs `Admin`). A leaked secret compromises both entirely. There is no `aud` claim, no separate signing key, and no token type marker.

**Failure scenario:** Secret leak → attacker forges tokens for any user or admin. MongoDB injection that creates an Admin doc with a customer's `_id` → customer token authenticates as admin.

**Suggested fix:** Use separate signing secrets for customer and admin tokens, or add different payload claims (`{ id, type: 'admin' }` vs `{ id, type: 'user' }`) and validate in each middleware.

---

### H-3: Featured Products Endpoint Does Not Exist

| Side | File | Line |
|------|------|------|
| Consumer (TS) | `frontend/src/services/dataService.ts` | ~132 |
| Consumer (JS) | `frontend/src/services/dataService.js` | 144-151 |
| Backend | `productRoutes.js` | — (no `/featured` route) |

**STATUS: PARTIALLY FIXED** — Backend now has `GET /products/featured` route (aliases to `getHotDealProducts`). TS service no longer calls it; JS `dataService.js` still defines `getFeaturedProducts` but zero components import it.

**Description:** Both the TS and JS data services call `GET /products/featured`. No such route exists on the backend. The backend has `bestseller` and `hotDeal` concepts but no `featured` flag or route.

**Failure scenario:** The homepage featured section (if wired up) always throws a 404 and shows nothing.

**Suggested fix:** Add a `/featured` backend route, or change the frontend to query an existing endpoint like `?bestseller=true`.

---

### H-4: Product Stats Path `/stats` vs `/stats/overview`

| Side | File | Line |
|------|------|------|
| Backend defines | `productRoutes.js` | 29 — `GET /stats` |
| Admin calls | `adminfrontend/src/services/api.ts` | 132 — `GET /products/stats/overview` |

**STATUS: STILL OPEN** — Backend still defines `GET /stats`; admin API still calls `/products/stats/overview`. Mismatch unchanged.

**Description:** The admin API calls `/products/stats/overview` but the backend only has `/products/stats`. The call always 404s. Currently dead code (not wired to a UI page), but will break if activated.

**Suggested fix:** Align paths — either change backend to `/stats/overview` or admin to `/stats`.

---

### H-5: SiteConfig Admin Uses Wrong HTTP Methods and Routes

| Backend (`siteConfigRoutes.js`) | Admin API (`api.ts:139-163`) |
|--------------------------------|------------------------------|
| `PUT /siteconfig/:key` | `api.put('/siteconfig', configData)` — no `:key` |
| No PATCH routes exist | `api.patch('/siteconfig/theme')`, `api.patch('/siteconfig/features')`, `api.patch('/siteconfig/maintenance')` |
| `DELETE /siteconfig/:key` | No delete calls in admin |

**STATUS: PARTIALLY FIXED** — Admin switched from PATCH to PUT for `updateTheme`, `updateFeatures`, `updateMaintenance` (now matches `PUT /siteconfig/:key`). But main `update()` still calls `PUT /siteconfig` (bare, no key) which the controller rejects with 400 (requires `req.params.key`).

**Description:** The admin sends `PUT /siteconfig` (no key), which doesn't match `PUT /siteconfig/:key`. It also sends PATCH requests for which no routes exist. Any admin attempt to save site configuration receives a 404 or 405.

**Suggested fix:** Add `PUT /siteconfig` and `PATCH /siteconfig/:key` routes to the backend, or align admin API calls with existing route patterns.

---

### H-6: Announcement Bar Seed Uses Single `text` String but Frontend/Admin Expect `announcements` Array

| Side | File | Line |
|------|------|------|
| Seed | `seed-site-config.js` | 40-41 — `text: 'Free shipping...'` (single string) |
| Frontend reads | `AnnouncementBar.tsx` | 25-26 — `announcementData?.announcements` (array) |
| Admin manages | `AnnouncementTab.tsx` | — `announcements: string[]` |

**STATUS: STILL OPEN** — Seed still stores `announcementbar.text` (string). Frontend and admin both read/write `announcementbar.announcements` (array). No change to seed.

**Description:** The seed stores `announcementbar.text` (string), but the frontend iterates `announcements[]` (array). Since `announcements` is undefined, the component uses hardcoded fallback messages. Admin edits fix it only after a manual save.

**Failure scenario:** After seeding, the announcement bar shows three generic fallback messages ("Welcome to our store...", "Summer Sale...", "New arrivals...") instead of the seeded message.

**Suggested fix:** Change seed to store `announcements: ['Free shipping on all orders over ₹500!']` (array).

---

### H-7: FeatureSection Reads `config.homePage` (Capital P) but Data Is at `config.homepage` (Lowercase)

| Side | File | Line |
|------|------|------|
| Frontend reads | `FeatureSection.tsx` | 53 — `config.homePage?.featuresSection` |
| Seed/admin store | `seed-site-config.js`, admin HompageTab | `homepage.*` (lowercase) |
| Type definition | `types/SiteConfig.ts` | 90 — `homePage: HomePage` (capital P, wrong) |

**STATUS: STILL OPEN** — `FeatureSection.tsx` still reads `config.homePage?.featuresSection` (capital P). Seed stores `homepage` (lowercase). TypeScript type `SiteConfig.ts` also says `homePage` (capital P, wrong).

**Description:** `FeatureSection.tsx` accesses `config.homePage?.featuresSection` with a capital P, but the actual data lives at `config.homepage` (all lowercase). The component always falls back to its hardcoded default content ("Electronics & Gadgets", "Fashion & Style", etc.) regardless of admin configuration. The TypeScript type also has the wrong casing, so the type checker is also misaligned.

**Failure scenario:** Admin configures the Features/Why-Choose-Us section → FeatureSection on homepage always shows hardcoded "Electronics & Gadgets" content.

**Suggested fix:** Change `config.homePage?.featuresSection` to `config.homepage?.featuresSection` in `FeatureSection.tsx:53`. Update the type definition to `homepage: HomePage`.

---

### H-8: Contact Us Page Reads `footer.socialMedia` But Admin Writes `contactUs.socialMedia`

| Side | File | Line |
|------|------|------|
| Admin ContactUsTab writes | `ContactUsTab.tsx` | 28 — `contactUs.socialMedia` (array of `{platform, url, icon}`) |
| Frontend ContactUs reads | `ContactUs.tsx` | 103 — `siteConfig.footer?.socialMedia` (object with named keys) |
| Admin FooterTab manages | `FooterTab.tsx` | 118-140 — `footer.socialMedia` (object `{youtube, facebook, ...}`) |

**STATUS: STILL OPEN** — Three-way mismatch persists: ContactUsTab writes `contactUs.socialMedia` (array), ContactUs page reads `footer.socialMedia` (object with named keys), FooterTab manages `footer.socialMedia` (object). None reconciled.

**Description:** The Contact Us admin tab manages `contactUs.socialMedia` as an array, but the Contact Us storefront page reads from `footer.socialMedia` (an object managed by the Footer tab). Changes made in Contact Us tab have zero effect on the storefront. The social media data lives in two different locations with different shapes.

**Failure scenario:** Admin fills in social media in the Contact Us tab → nothing appears on the Contact Us page. Admin must go to the Footer tab instead.

**Suggested fix:** Either (a) make the Contact Us page read from `contactUs.socialMedia`, or (b) remove the social media section from `ContactUsTab` and point to the Footer tab.

---

### H-9: Admin Always Saves `version: 1`, Breaking Version Tracking

**File:** `adminfrontend/src/components/SiteConfigPanel.tsx:123-124`

**STATUS: STILL OPEN** — `SiteConfigPanel.tsx:122-125` still hardcodes `version: 1`. Does not read current version from fetched config.

**Description:** The admin panel hardcodes `version: 1` on every save instead of reading and incrementing the current version. This defeats the auto-incrementing version field on the SiteConfig model. The server-side upsert uses the provided version, so the version stays at 1 forever after the first admin save.

**Failure scenario:** Version field is always 1. Backup/restore and history features lose meaningful tracking. No conflict detection for concurrent admin edits.

**Suggested fix:** Send `(config.version || 0) + 1` on save instead of hardcoded `1`.

---

### H-10: About Us Uses Separate API Endpoint, Excluded from Consolidated Config Export

| Side | File | Line |
|------|------|------|
| Admin AboutUsTab | `AboutUsTab.tsx` | 69 — reads/writes via `/api/aboutus` |
| Backend route | `aboutUsRoutes.js` | 8-9 — separate `SiteConfig` document with `key: 'aboutUs'` |
| Frontend AboutUs | `AboutUs.tsx` | 81 — fetches `/api/aboutus` directly |
| Seed writes to wrong collection | `seed-aboutus.js` | — writes to SiteConfig collection, not the `AboutUs` model's collection |

**STATUS: PARTIALLY FIXED** — `aboutUsRoutes.js` now uses `SiteConfig` model (key: `aboutUs`) so storage is consolidated into the `siteconfigs` collection. Seed also targets `SiteConfig`. Still uses separate `/api/aboutus` endpoint (not part of consolidated `/api/siteconfig/all` export). Orphan `AboutUs.js` model exists but is never imported.

**Description:** About Us content lives in a separate document (`key: 'aboutUs'`) not included in the consolidated `all` config. The admin AboutUsTab uses a different endpoint than all other tabs. About Us data is excluded from export/import, backup/restore, and the Raw JSON viewer. The seed script `seed-aboutus.js` writes to the wrong place (SiteConfig collection instead of the AboutUs model's `aboutuses` collection), so the actual AboutUs model creates its own default TechCart-branded document on first access.

**Failure scenario:** Admin exports site config and restores on another environment — About Us content is lost. The About Us page shows generic "TechCart" content instead of NutriNuts content.

**Suggested fix:** Migrate About Us into the consolidated `all` config. Update admin AboutUsTab and frontend AboutUs to use the standard SiteConfig save/fetch mechanism. Fix the seed to target the correct collection.

---

### H-11: Three Product Detail Components Bypass `getImageUrl()` — Images Break Cross-Origin

| Component | File | Line |
|-----------|------|------|
| ProductListingPage | `ProductListingPage.tsx` | 418, 514 — `src={product.images[0]}` |
| ProductDetailPage | `ProductDetailPage.tsx` | 552, 573, 703, 830 — `src={image}` |
| CheckoutPage | `CheckoutPage.tsx` | 406 — `src={item.product.images?.[0] \|\| '/images/placeholder.svg'}` |
| HotDealsSection | `HotDealsSection.tsx` | 89-100 — local `resolveImageSrc()` |
| WishlistPage | `WishlistPage.tsx` | 9-15 — local `resolveImageSrc()` |
| SearchSidebar | `SearchSidebar.tsx` | 44-46 — local `getProductImage()` |

**STATUS: STILL OPEN** — All 6 components still bypass `getImageUrl()`. `ProductListingPage.tsx`, `ProductDetailPage.tsx`, `CheckoutPage.tsx` use raw paths. `HotDealsSection.tsx`, `WishlistPage.tsx`, `SearchSidebar.tsx` have local helpers that miss `IMAGE_BASE_URL`.

**Description:** The most critical product display components use raw `product.images[0]` directly as `src`, bypassing the centralized `getImageUrl()` utility that prepends `IMAGE_BASE_URL`. Three additional components implement their own image-resolution functions with different logic, none of which include cross-origin base URL prepending. The centralized `getImageUrl()` in `frontend/src/utils/imageUrl.ts` was specifically designed to fix cross-origin image loading, but it's not being used where it matters most.

**Failure scenario:** On same-origin dev (Vite proxy), images work accidentally. In production (Vercel frontend + Render backend), every product thumbnail, detail image, checkout item image, hot-deal image, wishlist image, and search-result image renders as a broken 404.

**Suggested fix:** Replace all raw `src={product.images[0]}` with `src={getImageUrl(product.images[0])}` in all listed components. Delete the three local `resolveImageSrc`/`getProductImage` implementations.

---

### H-12: Frontend vs Admin `getImageUrl` Have Different Path Normalization Logic

| Side | File | Line | Behavior |
|------|------|------|----------|
| Frontend | `frontend/src/utils/imageUrl.ts` | 34-38 | 3-case normalization: `/images/` → base + path; bare path starting with `/` → base + `/images/` + path; else → base + `/images/` + path |
| Admin | `adminfrontend/src/utils/imageUrl.ts` | 37 | Simple concat: `base + (starts with '/' ? '' : '/') + path` — no `/images/` prefix enforcement |

**STATUS: STILL OPEN** — Frontend has 3-tier normalization (coerces to `/images/` prefix). Admin does simple concat with only `/` separator — no `/images/` prefix enforcement. Unchanged.

**Description:** The admin's `getImageUrl` does not enforce the `/images/` prefix for bare filenames. The frontend version does. If a product image is stored as `almond-1.png` (without `/images/` prefix), the frontend correctly resolves to `/images/almond-1.png` but the admin produces `/almond-1.png` which 404s.

**Failure scenario:** Products with images stored as bare filenames display correctly on the storefront but show broken images in the admin dashboard.

**Suggested fix:** Align admin's `getImageUrl()` with the frontend's 3-case normalization logic.

---

### H-13: `placeholder.svg` Only Exists on Frontend Build, Not on Backend

**Files:** `frontend/public/images/placeholder.svg` exists. Backend `images/` directory has no `placeholder.svg`. `frontend/src/utils/imageUrl.ts:9` uses `PLACEHOLDER_IMAGE = '/images/placeholder.svg'`.

**STATUS: FIXED** — `placeholder.svg` exists in repo-root `images/` directory (`images/placeholder.svg`), which is where `server.js` mounts `express.static` from (`path.join(__dirname, '..', 'images')`).

**Description:** The placeholder image path resolves via `IMAGE_BASE_URL` to the backend origin. The backend's `/images/` directory does not contain `placeholder.svg`. When running cross-origin (Vercel frontend + Render backend), the placeholder itself becomes a broken image.

**Failure scenario:** Every product without an image displays a broken placeholder in production.

**Suggested fix:** Copy `placeholder.svg` to the backend's `images/` directory, or change `PLACEHOLDER_IMAGE` to an inline data-URI SVG.

---

### H-14: Default Country Mismatch — Authenticated Orders Default to "United States", Guest Orders to "India"

| Side | File | Line | Default |
|------|------|------|---------|
| Authenticated createDirectOrder | `orderController.js` | 67 | `country: shippingAddress.country \|\| 'United States'` |
| Authenticated createOrderFromCart | `orderController.js` | 167 | Same |
| Guest createGuestOrder | `orderController.js` | 633 | `country: 'India'` (correct for this store) |

**STATUS: FIXED** — All three functions (`createDirectOrder:107`, `createOrderFromCart:251`, `createGuestOrder:714`) now default to `'India'`. Carry `FIX-BE-ORDERS: H-14` comments.

**Description:** Authenticated order creation defaults shipping country to `'United States'` while guest orders correctly default to `'India'`. The store sells Indian dry fruits with INR pricing and Razorpay/UPI payment, so `'India'` is the correct default everywhere.

**Failure scenario:** An authenticated user who doesn't explicitly fill in country gets `United States` stored as their shipping address, potentially causing incorrect shipping cost/tax calculations.

**Suggested fix:** Change all authenticated order defaults from `'United States'` to `'India'`.

---

### H-15: No Currency Field on Product or Order Models — `PAYMENT_CURRENCY` Not Used in Frontend

| Side | File | Issue |
|------|------|-------|
| Product model | `Product.js` | `price: Number` with no currency field |
| Order model | `Order.js` | All amount fields are bare `Number` |
| Backend | `paymentController.js:6` | `PAYMENT_CURRENCY` env var exists but only used in payment |
| Frontend | CheckoutPage, OrderManagement, etc. | Hardcode `currency: 'INR'` everywhere |

**STATUS: STILL OPEN** — Product.js and Order.js have no `currency` field. `PAYMENT_CURRENCY` env var exists but is only used in Razorpay code path (dummy payment path hardcodes `'INR'`). 13 frontend/admin files hardcode `currency: 'INR'`.

**Description:** No currency is stored alongside any monetary value. If `PAYMENT_CURRENCY` were ever changed to `'USD'`, there would be no way to tell which currency a stored order amount is in. All frontend display code hardcodes `currency: 'INR'` rather than reading from the backend.

**Failure scenario:** Changing `PAYMENT_CURRENCY` to `'USD'` → backend creates orders in USD but frontend formats with `₹` symbol and Indian number grouping. No audit trail of what currency historical prices/orders are in.

**Suggested fix:** Add an optional `currency: { type: String, default: 'INR' }` field to Product and Order schemas. Expose the active currency via API and use it in all frontend `Intl.NumberFormat` calls.

---

### H-16: Seed Data Contains Generic Tech/Gadget Content (TechCart) for a NutriNuts Dry-Fruit Store

| File | Issue |
|------|-------|
| `seed-featured-collections.js` | Collections: "Electronics & Gadgets", "Fashion & Style", "Home & Living", "Sports & Fitness" with links to `/collections/electronics` |
| `seed-footer-data.js` | Copyright "© 2024 TechCart. All Rights Reserved."; social handles `@techcart`; address "123 Tech Street, San Francisco" |
| `seed-aboutus.js` | Writes to wrong collection but content is TechCart-branded |
| `frontend/src/components/Footer.tsx` | Default fallback content also says "TechCart" |

**STATUS: PARTIALLY FIXED** — `seed-aboutus.js` was NutriNuts-ified. But `seed-featured-collections.js` still has "Electronics & Gadgets", `seed-footer-data.js` still has "TechCart" copyright/socials, and `Footer.tsx` fallback still says "TechCart".

**Description:** The seed scripts and component defaults were copied from a generic e-commerce template and never customized for the NutriNuts dry-fruit brand. The homepage displays "Electronics & Gadgets — Discover cutting-edge electronics" on a dry-fruit store.

**Failure scenario:** Homepage shows irrelevant tech/gadget content. Footer shows "TechCart" copyright. Button links like `/collections/electronics` lead to 404s.

**Suggested fix:** Replace with dry-fruits-relevant collections (e.g., "Premium Almonds", "Medjool Dates", "Gift Combos"). Update footer seed to use "NutriNuts" with correct social handles and contact info.

---

### H-17: Seed Scripts Use Inconsistent MongoDB Port (6 use 28000, 4 use 27017)

| Scripts using 28000 | Scripts using 27017 |
|---------------------|---------------------|
| `seed-dummy-data.js`, `seed-aboutus.js`, `seed-footer-data.js`, `createSuperAdmin.js`, `seed-features-section.js` | `seed-featured-collections.js`, `seed-testimonials-section.js`, `seedSiteConfig.js`, `seed-product-pages.js` |

**STATUS: STILL OPEN** — 5 scripts still default to 28000 (`seed-dummy-data.js`, `seed-aboutus.js`, `seed-footer-data.js`, `createSuperAdmin.js`, `seed-features-section.js`), 4 default to 27017. Also uses inconsistent env var names (`DATABASE` vs `MONGODB_URI`). Two scripts have no env var fallback at all.

**Description:** The runtime app uses `mongoose.connect(DATABASE)` which defaults to port 27017 (`database.js:7`). Six seed scripts hardcode `mongodb://localhost:28000/ecommerce` as fallback. Running these seeds without `DATABASE` env var connects to a different database than the app reads from.

**Failure scenario:** Running `node scripts/createSuperAdmin.js` without env vars → admin created on port 28000 → app queries port 27017 → login fails with "Invalid credentials" despite the admin existing.

**Suggested fix:** Change all seed fallback URIs to `'mongodb://localhost:27017/ecommerce'` to match `database.js`.

---

## MEDIUM

### M-1: Admin `getMe` Returns `{admin: {...}}` Instead of Standard `{data: {...}}`

| Side | File | Line |
|------|------|------|
| Admin controller | `adminAuthController.js` | 96 — `{ success: true, admin: { ... } }` |
| Customer controller | `authController.js` | — `{ success: true, data: user }` (standard pattern) |

**STATUS: STILL OPEN** — `adminAuthController.js:96-109` still returns `{success, admin: {...}}`. No change.

**Description:** The admin `getMe` response uses `admin` as the root payload key while the customer endpoint uses `data`. This is inconsistent. Currently `App.tsx` only checks HTTP status, so no immediate breakage, but any future code reading `response.data` from admin getMe will get `undefined`.

**Suggested fix:** Change `adminAuthController.getMe` to return `data: { ... }` instead of `admin: { ... }`.

---

### M-2: Category Pagination Uses Flat Fields Instead of Standard Nested `pagination` Shape

**Files:** `categoryController.js:63-69, 184-197` — returns `{ success, count, total, page, pages, data }` instead of `{ success, data, pagination: { currentPage, totalPages, ... } }`.

**STATUS: STILL OPEN** — `categoryController.js:63-69,184-197` still return flat `count`/`total`/`page`/`pages` fields, not nested `pagination` object.

**Description:** Every other paginated endpoint (products, orders, reviews) uses `{ success, data, pagination: { currentPage, totalPages, total, ... } }`. Category endpoints use flat fields. Consumers expecting the standard pattern get `undefined` for pagination.

**Suggested fix:** Refactor category responses to use the standard pagination shape.

---

### M-3: Frontend Cart and Wishlist Completely Bypass Backend APIs

| Side | File | Behavior |
|------|------|----------|
| Backend | `cartController.js`, `wishlistController.js` | Full CRUD with auth — dead code from frontend's perspective |
| Frontend | `cartService.js`, `wishlistService.js` | Pure localStorage — never calls `/api/cart/*` or `/api/wishlist/*` |

**STATUS: STILL OPEN** — `cartService.js` and `wishlistService.js` still pure localStorage. Backend `cartController.js` full CRUD exists but frontend never calls it.

**Description:** The frontend has abandoned the backend cart and wishlist APIs entirely. Authenticated users' server-side carts (stored in `User.cart`) are never synced. Cart is lost on localStorage clear or device change. Backend inventory reservation logic is never triggered.

**Failure scenario:** User adds items to cart on phone → checks out on desktop → cart is empty. Clearing browser data loses cart. No cross-device sync.

**Suggested fix:** Add backend-sync fallback for authenticated users: call backend APIs when a token exists, fall back to localStorage for guests.

---

### M-4: Admin Analytics Dashboard Expects Nested Shape That Doesn't Match Backend

| Side | File | Line |
|------|------|------|
| Backend analytics | `analyticsController.js` | Returns `{ success, data: { metrics } }` from `AnalyticsService` |
| Admin transform | `Analytics.tsx` | 228-345 — expects `dashboardData.revenue.totalRevenue`, `dashboardData.orders.totalOrders`, etc. |

**STATUS: STILL OPEN** — Backend returns `{success, data: {revenue, orders, customers, products, conversion, geographic}}`. Admin `Analytics.tsx:228-345` transform expects `dashboardData.revenue.totalRevenue` etc. — these match. But `customersData?.topCustomers` and `ordersData?.ordersByHour` do not exist in backend responses (gracefully degrade to empty via optional chaining).

**Description:** The admin analytics page defines a rich nested `AnalyticsMetrics` interface but the backend returns a different shape. The transform function uses optional chaining, so it degrades gracefully to zeros. Analytics charts always show all-zero metrics despite data existing.

**Failure scenario:** Admin dashboard shows empty charts and all-zero metrics despite having real orders/products/customers.

**Suggested fix:** Align backend `AnalyticsService.getDashboardMetrics()` shape with what `Analytics.tsx` expects.

---

### M-5: Image Upload Deletes Disk File After DB Upsert — Disk Fallback Is a Dead Path

**File:** `backend/src/controllers/imageController.js:90-109` — `fs.readFile` → `Image.findOneAndUpdate(upsert)` → `fs.unlink(file.path)` (deletes temp file)

**STATUS: PARTIALLY FIXED** — Log message corrected from `/api/images` to `/images` (`server.js:239-242`, L-17 fix). But `imageController.js:105-109` still deletes temp file after MongoDB upsert — disk fallback remains dead for uploaded images.

**Description:** The upload controller intentionally deletes the uploaded file from disk after storing it in MongoDB. The `express.static('/images', ...)` fallback on `server.js:136` will never find uploaded images because they were deleted. The log at line 232 misleadingly says "Images served from: [disk path]" which is false for uploaded images.

**Failure scenario:** If the MongoDB Image lookup fails (connection drop, model error), the `next()` falls through to `express.static` which also fails — double 404 despite the image existing in the database.

**Suggested fix:** Either keep disk copies as a true fallback or remove the misleading log message.

---

### M-6: Server.js Image Middleware Uses `name: filename` Without Path Normalization

**File:** `backend/server.js:124` — `await Image.findOne({ name: filename })`

**STATUS: STILL OPEN** — `server.js:123` still does `Image.findOne({ name: filename })` with raw URL param, no basename extraction or path normalization.

**Description:** The image-serving middleware does a simple `{ name: filename }` lookup where `filename` comes from the URL parameter. Seed scripts store names with relative paths (e.g., `herosection/hero-1.png`) while uploads store only basenames. There is no path normalization between the URL request path and the DB query, making the lookup brittle.

**Suggested fix:** Add path normalization (strip leading directories, use consistent basename matching).

---

### M-7: OrderConfirmationPage Labels `order.total` as "Subtotal"

**File:** `frontend/src/pages/OrderConfirmationPage.tsx:154-157`

**STATUS: STILL OPEN** — Still labels `order.total` as "Subtotal" at `OrderConfirmationPage.tsx:153-157`. No breakdown shown.

**Description:** The page row labeled "Subtotal" outputs `order.total` (grand total including shipping). The subtotal, shipping, and total breakdown are never shown.

**Suggested fix:** Show full breakdown (Subtotal, Shipping, Total) or relabel to "Total".

---

### M-8: Floating-Point Arithmetic on All Monetary Values

**Files (representative):** `orderController.js:39-42`, `cartService.js:20-23`, `adminOrderController.js:790-796`, `PaymentManagement.tsx:574`

**STATUS: STILL OPEN** — No `Math.round()` or `.toFixed(2)` added at any of the four cited monetary accumulation points. Raw `Number` arithmetic throughout.

**Description:** All price calculations use raw JavaScript `Number` (IEEE 754 double) without rounding. With many line items, rounding errors accumulate. Razorpay uses integer paisa — a 1-paisa mismatch between stored total and payment amount would fail.

**Suggested fix:** Round at each accumulation point (`Math.round(amount * 100) / 100`). Consider storing amounts in integer paisa internally.

---

### M-9: Razorpay Returns Paisa Amount with No Frontend Parsing

**File:** `backend/src/controllers/paymentController.js:390-414` — `createRazorpayOrder` returns `razorpayOrder.amount` in paisa.

**STATUS: STILL OPEN** — Response at `paymentController.js:430` still returns `razorpayOrder.amount` (raw paisa). No `amountRupees` field added.

**Description:** The backend returns `amount` in paisa (correct for Razorpay SDK). If a future developer implements frontend Razorpay checkout and displays this amount as-is, it would show 100x the correct value.

**Suggested fix:** Add `amountRupees` field alongside `amount`, or document clearly that the value is in smallest currency unit.

---

### M-10: No SiteConfig Caching Layer — Redundant Fetches on Every Page Load

**Files:** `siteConfigService.js:174-176` — `refreshConfig`, `refreshAll`, `clearCache` are all no-ops. `dataService.ts:201-203` adds `_t=${Date.now()}` cache-busting.

**STATUS: STILL OPEN** — `siteConfigService.js:219-221` — `refreshConfig`, `refreshAll`, `clearCache` are all still empty no-ops. `dataService.ts:201-203` still appends `_t=${Date.now()}` cache-busting on every call.

**Description:** Every page load triggers 4-6 separate API calls for different SiteConfig sections (branding, navigation, announcementbar, hero, footer). There is zero effective caching — the timestamp param prevents even HTTP caching. The `useSiteConfig` hook creates independent state per instance, so multiple components fetch the same data independently.

**Failure scenario:** Homepage triggers 4-6 API calls per load. With high traffic, unnecessary backend load and slower page rendering.

**Suggested fix:** Implement a client-side config cache (singleton Map with TTL, or React context that fetches `/api/siteconfig` once per session).

---

### M-11: Frontend `SiteConfig.ts` Type Definitions Don't Match Actual Data Shape

**File:** `frontend/src/types/SiteConfig.ts`

**Known mismatches:** `branding.name`/`branding.tagline` declared but don't exist; `branding.logo` declared as `{light, dark, alt}` but data is `{url, alt}`; `branding.favicon` vs actual `faviconUrl`; `announcementBar` (camelCase) vs `announcementbar` (lowercase); `homePage` (capital P) vs `homepage`; `contactUs.socialMedia` shape mismatches; `announcementBar.isActive` vs actual `enabled`.

**STATUS: PARTIALLY FIXED** — Runtime code has workarounds (lowercase lookups, `faviconUrl`, dual `enabled`/`isActive` checks). But TypeScript type definitions in `SiteConfig.ts` remain incorrect on all 6 documented mismatches (`branding.name`/`tagline` phantom fields, `favicon` vs `faviconUrl`, `announcementBar` casing, `isActive` vs `enabled`, `announcements` vs `text` string, `homePage` casing).

**Failure scenario:** TypeScript users see incorrect autocomplete. No compile-time checks surface mismatches. Future developers write code against wrong types.

**Suggested fix:** Update the type definitions to match the actual data shape produced by seed data and the admin panel.

---

### M-12: `ADMIN_FRONTEND_URL` and `ALLOWED_ORIGINS` Missing from All Env Files

| File | Missing |
|------|---------|
| `backend/config.env` | `ADMIN_FRONTEND_URL` (read by `server.js:55`), `ALLOWED_ORIGINS` (read by `server.js:66`) |
| `backend/config.env.example` | Both missing |
| `render.yaml` | `ALLOWED_ORIGINS` missing |

**STATUS: PARTIALLY FIXED** — `render.yaml` now has `ALLOWED_ORIGINS` declared. But `ADMIN_FRONTEND_URL` missing from `config.env`, `config.env.example`, and `render.yaml`. `ALLOWED_ORIGINS` also missing from both env files.

**Description:** The backend CORS middleware reads `ADMIN_FRONTEND_URL` and `ALLOWED_ORIGINS` at startup. Neither is defined in any env file or example. In production, the admin CORS origin will always be `undefined`, and the only working origins are the hardcoded fallback list (which includes stale Vercel preview URLs) or the universal `*.vercel.app` wildcard.

**Failure scenario:** Admin dashboard deployed to a non-Vercel URL has all API calls rejected by CORS.

**Suggested fix:** Add both variables to `config.env.example` and `render.yaml` with proper default values.

---

### M-13: Test and Backup Files with Hardcoded `localhost:5001`

**Files:** `frontend/tests/checkout.spec.ts:15,26`, `frontend/tests/product-listing-config.spec.ts:60+`, `frontend/src/backup/*`, `frontend/tests/setup/create-storage-state.js:10`

**STATUS: STILL OPEN** — `checkout.spec.ts` still hardcodes `API_URL = 'http://localhost:5001'`. `product-listing-config.spec.ts` has 3 hardcoded URLs. `frontend/src/backup/` directory (3 stale files) still exists.

**Description:** Several Playwright test files and dead backup files hardcode `http://localhost:5001` instead of reading from env.

**Failure scenario:** Changing the backend port breaks E2E tests. Backup files could be accidentally imported.

**Suggested fix:** Replace with `process.env.E2E_API_URL \|\| 'http://localhost:5001'`. Delete backup files.

---

### M-14: Password Reset URL Falls Back to `localhost:5177` in Production

**File:** `backend/src/controllers/authController.js:453` — `const frontendUrl = process.env.FRONTEND_URL \|\| 'http://localhost:5177'`

**STATUS: FIXED** — Uses `FRONTEND_URL` env var with `localhost:5177` fallback only when unset. Var is documented in env files and `render.yaml` (albeit `sync: false`). Expected behavior for a configurable variable.

**Description:** If `FRONTEND_URL` is not set in production, the password reset email contains a link to `localhost:5177`. The `render.yaml` has `FRONTEND_URL` marked `sync: false`, so it requires manual configuration.

**Failure scenario:** User requests password reset → email contains `http://localhost:5177/reset-password/<token>` → link doesn't resolve → user can never reset their password.

**Suggested fix:** Verify `FRONTEND_URL` is set in production. Add a startup warning if it contains `localhost` in production mode.

---

### M-15: Customer Tokens Stored in `localStorage` (XSS-Vulnerable)

**Files:** `frontend/src/services/authService.js` — all `localStorage.getItem`/`setItem` calls for `'token'`

**STATUS: STILL OPEN** — All auth operations (signup, login, resetPassword, updatePassword) in `authService.js` still store JWT in `localStorage`. No `httpOnly` cookie mechanism implemented.

**Description:** The frontend stores JWTs in `localStorage`, accessible to any JavaScript on the same origin. There is no `httpOnly` cookie option. The admin frontend uses the same pattern.

**Failure scenario:** Any XSS vulnerability (product review rendering, search results, third-party widget) → attacker steals token from localStorage → persistent session access.

**Suggested fix:** Use `httpOnly` secure cookies. At minimum, implement strict CSP headers.

---

### M-16: Admin Frontend Has No Client-Side Token Validation (Unlike Customer Frontend)

**File:** `adminfrontend/src/services/api.ts:22-24` — blindly attaches `localStorage.getItem('adminToken')` without checking expiry.

**STATUS: STILL OPEN** — Admin `api.ts:21-24` interceptors still blindly attach `adminToken` without any `isTokenValid()` check. No JWT expiry validation on client side.

**Description:** The customer frontend's `authService.js` calls `isTokenValid()` before attaching a token. The admin frontend does not. If admin tokens ever get an expiry (per H-1), the admin frontend will silently send expired tokens instead of redirecting to login.

**Suggested fix:** Add client-side JWT payload validation to the admin axios interceptor.

---

### M-17: Admin Login Has No Rate Limiting (Explicitly Bypassed)

**File:** `backend/server.js:107` — `if (req.path === '/admin-auth/login') return next();`

**STATUS: FIXED** — `server.js:165` now applies `authLimiter` to `/api/admin-auth` with explicit `FIX-BE-CONFIG: M-17` comment. Commented-out line removed.

**Description:** The global rate limiter is explicitly bypassed for admin login. There's a commented-out `authLimiter` on admin-auth routes at line 166. Combined with the well-known default credentials (`superadmin`/`Admin@12345`), this enables brute-force attacks.

**Suggested fix:** Uncomment and enable the `authLimiter` on admin-auth routes.

---

## LOW

### L-1: `restrictTo` Middleware Never Imported or Used in Any Route

**STATUS: STILL OPEN** — Defined at `auth.js:53-66`, exported, but zero imports or uses across the entire codebase.

**File:** `backend/src/middleware/auth.js:52-63` — defined and exported but zero imports throughout the codebase.

### L-2: User `role: 'admin'` Enum Value That's Never Assignable

**STATUS: STILL OPEN** — `User.js:60-64` still has `enum: ['user', 'admin']` with no code path that sets `role` to `'admin'`.

**File:** `backend/src/models/User.js:58-62` — `role: { enum: ['user', 'admin'] }` but no code path can set `role` to `'admin'`.

### L-3: Super Admin Default Credentials Hardcoded in Seed

**STATUS: STILL OPEN** — `createSuperAdmin.js:10-18` still hardcodes `superadmin`/`Admin@12345`. No `.env` override mechanism.

**File:** `backend/scripts/createSuperAdmin.js:11-18` — `username: 'superadmin'`, `password: 'Admin@12345'`. Publicly visible in a public GitHub repo.

### L-4: No Admin Logout Server-Side Invalidation

**STATUS: STILL OPEN** — `adminAuthController.js:263-275` still returns success without any token blacklist, version bump, or invalidation.

**File:** `backend/src/controllers/adminAuthController.js:261-273` — logout is a no-op. Token remains valid indefinitely.

### L-5: Legacy `userRoutes.js` Duplicates Auth Endpoints Without Rate Limiting

**STATUS: STILL OPEN** — Routes at `userRoutes.js:6-7` still define `/signup` and `/login` duplicating auth routes.

**File:** `backend/src/routes/userRoutes.js:6-10` — `POST /users/signup` and `POST /users/login` bypass rate limiters applied in `server.js`.

### L-6: Default `JWT_SECRET` Placeholder in `config.env`

**STATUS: STILL OPEN** — `config.env:3` still reads `your-jwt-secret-change-this`. Never changed.

**File:** `backend/config.env:3` — `your-jwt-secret-change-this`. CLAUDE.md confirms this was seeded from example and never changed.

### L-7: Frontend `onSale` Query Param Unsupported

**STATUS: FIXED** — Backend `productController.js:72` now handles `req.query.onSale === 'true'` with `$expr` filter.

**File:** `frontend/src/services/dataService.ts:132-139` — calls `?onSale=true` but backend `productController.js` doesn't handle `onSale`.

### L-8: `test-server.js` Has Stale MongoDB Port (28000) and Incomplete CORS

**STATUS: STILL OPEN** — `test-server.js:74` still uses port 28000; CORS origin list still omits 8090/8091.

**File:** `backend/test-server.js` — port 28000 (stale); CORS missing admin dev ports 8090, 8091.

### L-9: `DEPLOYMENT.md` URL Example Self-Contradictory

**STATUS: STILL OPEN** — `DEPLOYMENT.md:92-102` still shows `ecommerce-backend.onrender.com` as example. Unchanged.

**File:** `DEPLOYMENT.md:94-106` — shows `ecommerce-backend.onrender.com` as if it's a real URL but it's actually a placeholder that Render will auto-generate differently.

### L-10: `VERCEL_DEPLOYMENT.md` Option B References Root `vercel.json` That Doesn't Exist

**STATUS: STILL OPEN** — `VERCEL_DEPLOYMENT.md:79` still references creating a root `vercel.json` that doesn't exist.

**File:** `VERCEL_DEPLOYMENT.md:76-101` — Option B instructs creating a root `vercel.json` that doesn't exist and isn't part of the project.

### L-11: Orphan `/siteconfig-api` Rewrite in `adminfrontend/vercel.json`

**STATUS: STILL OPEN** — `adminfrontend/vercel.json:17-19` still has the orphan `/siteconfig-api/:path*` rewrite.

**File:** `adminfrontend/vercel.json:17-19` — rewrites `/siteconfig-api/:path*` but no code references this path.

### L-12: GitHub Workflow Deploys Admin to Vercel but Not Frontend (Asymmetric)

**STATUS: STILL OPEN** — `deploy.yml:103-129` still deploys admin to Vercel with no corresponding frontend step.

**File:** `.github/workflows/deploy.yml:103-129` — admin gets Vercel deploy step; frontend doesn't.

### L-13: Price Display Without `toFixed(2)` in ProductDetailPage

**STATUS: STILL OPEN** — `ProductDetailPage.tsx:423` still uses `₹{displayPrice}` without `.toFixed(2)`.

**File:** `frontend/src/components/ProductDetailPage.tsx` — uses `₹{displayPrice}` without `.toFixed(2)`, inconsistent with other pages.

### L-14: Shipping Threshold ₹50 Is Unrealistically Low

**STATUS: STILL OPEN** — All occurrences in `orderController.js` still use `subtotal > 50` as threshold. Unchanged.

**9 locations across** `orderController.js`, `adminOrderController.js`, `cartController.js`, `cartService.js`. For a dry-fruit store where individual items cost ₹200-₹2000, nearly every order gets free shipping.

### L-15: `footerNav` Seeded But No Admin UI or Frontend Consumer

**STATUS: STILL OPEN** — `seed-site-config.js:33` still seeds `footerNav`. Zero frontend consumers exist.

**Seed:** `seed-site-config.js:33-36` creates `navigation.footerNav`. **Nowhere consumed.** Footer's Policies section is hardcoded.

### L-16: SEO Configuration Is Dead Code

**STATUS: STILL OPEN** — `useSEO` hook and `getSEO` service method exist but zero consumers anywhere.

`useSEO` hook and `getSEO` service method exist. No admin tab, no seed data, no frontend consumer, no meta tag rendering.

### L-17: Log Message Says `/api/images` But Static Serving Is at `/images`

**STATUS: FIXED** — `server.js:239-242` has `FIX-BE-CONFIG: L-17` comment; log now correctly says "at /images".

**File:** `backend/server.js:231` — log says "at /api/images" but `express.static` is mounted at `/images` (line 136).

### L-18: OrderDetails/OrderTracking Use `.jpg` Fallback But Only `.svg` Exists

**STATUS: STILL OPEN** — `OrderDetails.tsx:88` and `OrderTracking.tsx:229` still hardcode `.jpg`. Only `.svg` exists on disk.

**Files:** `OrderDetails.tsx:88`, `OrderTracking.tsx:229` — hardcode `/images/placeholder.jpg`. Only `/images/placeholder.svg` exists.

---

## Summary

| Severity | Count |
|----------|-------|
| CRITICAL | 7 (merged from ~14 raw) |
| HIGH | 17 (merged from ~26 raw) |
| MEDIUM | 17 (merged from ~20 raw) |
| LOW | 18 |

**Total de-duplicated findings: 59**

**Key cross-cutting themes:**
1. **Deployment URL chaos** — three different Render backend URLs, wrong env var names in CI/CD (C-1, C-2)
2. **Auth is missing on critical mutation endpoints** — products, categories, site config, about us are wide open (C-4)
3. **Token model fragility** — eternal admin tokens, shared secret, no role separation (H-1, H-2)
4. **SiteConfig data shape is a three-way mismatch** — seed vs admin vs frontend types disagree on every section (C-5, H-6, H-7, H-8, H-9, H-10, M-10, M-11)
5. **Images break in production** — core product components bypass the URL resolver, placeholder is missing from backend (H-11, H-12, H-13)
6. **Seed scripts are inconsistent and incomplete** — wrong ports, wrong content, wrong storage strategies, missing fields (C-6, C-7, H-16, H-17)
7. **No currency model** — prices have no currency field, frontend hardcodes INR everywhere (H-15)
8. **Cart/wishlist are purely client-side** — backend cart API is dead code (M-3)
