# 🧠 Logic & Integration Flaws

**Date:** July 7, 2026
**Method:** Agent swarm (AUDIT-1 backend logic, AUDIT-2 frontend logic, AUDIT-3 integration) + orchestrator's own independent pass, all cross-verified against the code — see [`03_METHODOLOGY.md`](03_METHODOLOGY.md)
**Scope:** Correctness, security, data-integrity, and "does it work as a whole" flaws. UI/visual issues are in [`02_UI_IMPROVEMENTS.md`](02_UI_IMPROVEMENTS.md).

Every finding cites an exact `file:line`. Findings marked **✅ verified** were independently confirmed by re-reading the code (either by the orchestrator or by AUDIT-1's own verification pass); several were found by **2–3 independent agents**, noted as *(corroborated)*. Line numbers are accurate anchors that may drift slightly as code changes.

> ⚠️ **Deployment context:** this stack is **live on the public internet** (storefront + admin on Vercel, API on Render). The CRITICAL items below are not theoretical — they are exploitable now.

---

## Severity summary

| Severity | Count | Headline items |
|---|---:|---|
| **CRITICAL** | 10 | Free checkout via dummy endpoint · unauthenticated admin write routes · customer login modal never opens · payment IDOR · admin-login stores `undefined` · backend-URL drift · cart variant deletion |
| **HIGH** | 16 | Admin JWT never expires · validators defined but never used · guest cart never merges · no route guards · schema field mismatches · error handler leaks/gaps |
| **MEDIUM** | 15 | Cart is localStorage-only (backend cart dead) · no stock enforcement · duplicate `orderNotes` schema key · analytics always zero · currency legacy values |
| **LOW** | 12 | Public superadmin creds · dead code (`notFound.js`, `validator.js`, backups) · seed content mismatch · shipping threshold |

---

## 🔴 CRITICAL

### C-1 · Any logged-in user can mark any order "paid" for free (dummy payment endpoint live in prod)
**`backend/src/controllers/paymentController.js:140-216`, route `paymentRoutes.js:20`** — ✅ verified *(corroborated: Fable + AUDIT-1)*
`POST /api/payments/process` is the **dummy** processor: it flips `order.paymentStatus='paid'` and `status='processing'` on a `Math.random() < 0.1` coin-flip with **no real payment**. It's behind `protect` (any logged-in user) but performs no gateway charge.
**Failure scenario:** a customer places an order, calls `/api/payments/process` with their `orderId`, and receives goods without paying. This dummy path ships enabled in production alongside the real Razorpay path.
**Fix:** gate the dummy processor behind an env flag (`ENABLE_DUMMY_PAYMENTS`) that is off in production; rely on Razorpay verify / COD only.

### C-2 · Payment endpoints don't scope orders to the user (IDOR)
**`paymentController.js:151, 281, 321, 381, 443`** — ✅ verified (Fable)
`processPayment`, `getPaymentStatus`, `processCOD`, `createRazorpayOrder`, and `verifyRazorpayPayment` all do `Order.findOne({ _id: orderId })` with **no `user: req.user.id`**. Only `initiatePayment:74` scopes correctly.
**Failure scenario:** user B passes user A's `orderId` to `/api/payments/:orderId/status` and reads A's payment details, or calls `/process`/`/cod` to mutate A's order.
**Fix:** every lookup → `Order.findOne({ _id: orderId, user: req.user.id })`.

### C-3 · Product, Category, SiteConfig, and AboutUs write routes have ZERO authentication
**`productRoutes.js:38-50`, `categoryRoutes.js:31-71`, `siteConfigRoutes.js:17-63`, `aboutUsRoutes.js:20-41`** — ✅ verified *(corroborated: Fable + AUDIT-1 + AUDIT-3)*
20+ mutation endpoints apply no `protect`/`protectAdmin`. `siteConfigRoutes.js` even carries 8 literal `// TODO: add authentication` comments. `categoryRoutes.js` includes `POST /migrate`, `POST /fix-ids`, `PATCH /bulk-status`.
**Failure scenario:** an unauthenticated attacker runs `DELETE /api/products/:id`, `PUT /api/siteconfig/all` (rewrite the whole storefront/enable maintenance), or `PUT /api/aboutus` (inject phishing links). Full data corruption, no barrier. **The `protectAdmin` middleware already exists and is used elsewhere.**
**Fix:** `router.use(protectAdmin)` above the write blocks in all four files.

### C-4 · Customer login/registration never opens (auth modals not wired)
**No file imports `LoginModal`/`RegisterModal`; events dispatched from `App.tsx`, `Navbar`, `AccountPage.tsx:106,140`, `BillingPage.tsx:61`, `LogoutPage.jsx:33`, `ResetPasswordPage.tsx:206`** — ✅ verified *(corroborated: Fable + AUDIT-2 + AUDIT-4)*
Grep confirms **nothing** renders `LoginModal` or `RegisterModal`, and nothing listens for the `auth:openLogin`/`auth:openRegister` events those places dispatch. `App.tsx` also removed the `/login` and `/signup` routes ("handled via modals").
**Failure scenario:** a visitor clicks Login/Sign-up (or opens `/login`) → an event fires into the void → no modal appears → **customers cannot authenticate through the intended UI.** Reproduce live on the deployed storefront.
**Fix:** mount a global listener (in `App.tsx` or `Navbar`) that renders the modals on those events, or restore the auth routes/pages.

### C-5 · `App.tsx` has no auth state; Navbar shows no login/logout; logout doesn't log out
**`App.tsx:54-121`, `Navbar.tsx` ("Auth removed"), `LogoutConfirmation.tsx:12-14`** — AUDIT-2, ✅ spot-verified
There is no `auth:changed` listener wiring UI to auth state, the Navbar has no account/login controls, and `LogoutConfirmation.handleLogout` never calls `authService.logout()` — it just closes the dialog, leaving the token in localStorage.
**Failure scenario:** even if C-4 is fixed, a "logged-in" user has no way to see auth state or truly log out; the session token persists after "logging out" on a shared machine.
**Fix:** add a global auth-state hook/listener; render account/login/logout in Navbar; make logout call `authService.logout()`.

### C-6 · Duplicate admin-login page stores `"undefined"` and breaks the session
**backend `adminAuthController.js:67-79` returns `{success, token, admin}`; broken consumer `adminfrontend/src/pages/AdminLogin.tsx:52` reads `data.data`; working one `LoginPage.tsx:41` reads `data.admin`** — AUDIT-3, ✅ spot-verified
`AdminLogin.tsx` stores `JSON.stringify(undefined)` into `adminInfo`; later `JSON.parse(localStorage.adminInfo)` throws.
**Failure scenario:** logging in through the `AdminLogin.tsx` path yields `adminInfo="undefined"` → `JSON.parse` crashes → super-admin menu hidden / session appears broken.
**Fix:** delete the dead `AdminLogin.tsx` (also flagged in the UI doc) and keep `LoginPage.tsx`.

### C-7 · Three conflicting backend URLs across the repo
**`frontend/.env.production:2` & `adminfrontend/.env.production:2` → `ecommerce-monorepo-kzb8` (DEAD); `frontend/vercel.json` & `adminfrontend/vercel.json` → `backend-ghv0`; `render.yaml:75,104` & `.github/workflows/deploy.yml:54,128` → `ecommerce-backend`** — AUDIT-3, ✅ verified (matches the live drift the orchestrator already corrected in `vercel.json`)
At most one hostname is live. Tracked `.env.production` files still embed the **dead** `kzb8` URL, which is what silently shipped in the first Vercel build this session.
**Failure scenario:** whichever config a given build/deploy path reads determines which (possibly dead) backend it hits; three deploy paths disagree.
**Fix:** pick one authoritative URL; stop tracking `.env.production` (gitignore it); align `render.yaml`, `vercel.json`, and CI. *(The live Vercel builds are already corrected to `backend-ghv0`; the repo configs still need reconciling.)*

### C-8 · CI/Blueprint inject `VITE_API_BASE` but all code reads `VITE_API_BASE_URL`
**`render.yaml:68,97`, `.github/workflows/deploy.yml:54,65` set `VITE_API_BASE`; every service file reads `import.meta.env.VITE_API_BASE_URL`** — AUDIT-3, ✅ verified (render.yaml read directly)
Vite only exposes exact-name `VITE_*` vars, so the injected value is ignored and the app falls back to `/api`. Setting the value in the Render dashboard has no effect, and the `IMAGE_BASE_URL` derivation (strips `/api`) also breaks.
**Fix:** rename the key to `VITE_API_BASE_URL` in `render.yaml` and `deploy.yml`.

### C-9 · Cart deletes/updates the wrong variant (matches by productId only)
**`frontend/src/services/cartService.js:147-193`** — AUDIT-2, ✅ spot-verified
Item IDs are `productId + '_' + index`, but `updateCartItem`/`removeFromCart` split off only the `productId` and match the **first** entry. Two variants of the same product (e.g., 500 g vs 1 kg) collide.
**Failure scenario:** cart has "Almonds (raw)" and "Almonds (roasted)"; removing one removes both; incrementing one increments the other.
**Fix:** give each line item a stable unique id (composite `productId_color_size` or UUID) and match on it exactly.

### C-10 · Branding logo shape clash — logo silently disappears after seed
**seed `seed-site-config.js:13-16` writes `logo.light`/`logo.dark`; admin `BrandingTab.tsx:39` writes `logo.url`; type `types/SiteConfig.ts:8-13` declares `light/dark/alt`; runtime `Navbar.tsx:180` & `Footer.tsx:136` read `logo.url`** — AUDIT-3, ✅ spot-verified via grep
Four sources assume three different shapes.
**Failure scenario:** fresh seed → `logo.url` absent → site shows placeholder logo; admin saves branding → `logo.url` works but light/dark variants are lost; re-seed → breaks again. TypeScript passes but is misleading.
**Fix:** standardize on `logo: { url, alt }` across seed, model, type, admin, and components.

---

## 🟠 HIGH

### H-1 · Admin JWTs never expire, and share the customer `JWT_SECRET`
**`backend/src/middleware/adminAuth.js:85`, `adminAuthController.js:65`; both `auth.js:21` & `adminAuth.js:27` verify with the same `JWT_SECRET`** — ✅ verified *(corroborated: Fable + AUDIT-1 + AUDIT-3)*
`generateAdminToken` signs with no `expiresIn` (comment: "token never expires"); no refresh, no blacklist, no token-version. A leaked admin token is valid forever, and the only way to invalidate it (rotating `JWT_SECRET`) also logs out every customer.
**Fix:** add `expiresIn` + an Admin `tokenVersion`; use a separate `ADMIN_JWT_SECRET`.

### H-2 · 11 validators defined but imported by zero routes (all input validation is dead code)
**`backend/src/middleware/validator.js:242-254` exports `validateSignup`, `validateLogin`, `validateOrder`, `validateProduct`, `validateMongoId`, … ; no route file imports any** — AUDIT-1, ✅ verified (grep: only self-references)
Every endpoint runs with **no request validation**; malformed/oversized/mistyped payloads hit Mongoose directly.
**Fix:** wire the validators into their routes (`authRoutes`, `orderRoutes`, `productRoutes`, …).

### H-3 · Customer `protect` loads the user *with* the password hash
**`backend/src/middleware/auth.js:24`** (`User.findById(decoded.id)` — no `.select('-password')`; `adminAuth.js:30` does it correctly) — ✅ verified (Fable)
`req.user` carries the bcrypt hash; any handler echoing `req.user` leaks it.
**Fix:** `.select('-password')`.

### H-4 · Guest cart never merges into the account on login
**`frontend/src/services/authService.js:113-136`, `cartService.js` (whole file)** — AUDIT-2
Nothing reads `localStorage.guestCart` and pushes it to the backend after login/signup.
**Failure scenario:** guest fills a cart → logs in → cart appears empty; items lost.
**Fix:** on login/signup, POST guest items to the backend cart (ideally a `POST /api/cart/merge`), then clear `guestCart`.

### H-5 · No route guards — checkout/account/billing reachable while logged out
**`App.tsx:88-110`** — AUDIT-2, ✅ spot-verified (routes are unguarded)
`/checkout`, `/account`, `/cart`, `/wishlist` render regardless of auth.
**Failure scenario:** a logged-out user opens `/checkout` directly and drives the guest order flow in an unintended state.
**Fix:** add a `RequireAuth` wrapper (or in-page redirect that preserves `returnUrl`).

### H-6 · Checkout always uses the guest order endpoint, even when logged in
**`frontend/src/pages/CheckoutPage.tsx:185-194`** — AUDIT-2
Always calls `/api/orders/guest`; the authenticated `POST /api/orders` path is never used.
**Failure scenario:** a logged-in customer's orders are recorded as guest orders with no link to their account → empty order history.
**Fix:** branch on `authService.isAuthenticated()`.

### H-7 · `orderNotes` is declared twice in the Order schema (second silently wins)
**`backend/src/models/Order.js:57-60` (String) and `:127-149` (array of sub-docs)** — AUDIT-1, ✅ verified
Duplicate object key; the array definition overwrites the string. Any code expecting the string field breaks.
**Fix:** rename one (e.g., `customerNote` vs `orderNotes[]`).

### H-8 · Product schema is missing `tags`/`featured`/`features`, but controller & index use them
**`Product.js:187` text index references `tags`; `productController.js:86-99,359` filters by `tags`; `seedDatabase.js:74-89` maps `tags/featured/features`** — ✅ verified *(corroborated: AUDIT-1 + AUDIT-3 + Fable)*
Mongoose `strict` silently strips the undefined fields on insert.
**Failure scenario:** every tag filter/search returns empty; "featured" counts are wrong; the text index has a phantom field.
**Fix:** add the fields to the schema (or remove all references).

### H-9 · Order status enum can't represent returns/refunds
**`Order.js:80` enum `[pending, processing, shipped, delivered, cancelled]`; a `returnRequest` sub-doc exists at `:276-290`; `paymentStatus` has `refunded` but `status` has no `returned`** — AUDIT-1, ✅ verified
**Failure scenario:** an approved return has nowhere to move the order status; return state is inconsistent.
**Fix:** add `returned`/`refunded` to the status enum.

### H-10 · `connectDatabase()` isn't awaited — server accepts traffic before the DB connects
**`backend/server.js:226`** — AUDIT-1, ✅ verified
`app.listen` runs immediately; early requests during a slow Atlas handshake fail.
**Fix:** `connectDatabase().then(() => app.listen(...))`.

### H-11 · Global error handler hangs on non-dev/prod `NODE_ENV`; controllers bypass it entirely
**`backend/src/controllers/errorController.js:54,64`; all controllers self-`try/catch` and return `{success,...}` while the handler returns `{status,...}`** — AUDIT-1, ✅ verified
Under `NODE_ENV=test`/`staging` neither branch runs → the response hangs. Two incompatible error schemas coexist. `express-async-handler` is a dependency but unused.
**Fix:** default the else-branch to dev output; adopt one response schema; wrap handlers in `express-async-handler` and `next(new AppError(...))`.

### H-12 · Production error responses leak internal messages
**`backend/src/controllers/productController.js` catch blocks (`:174-179, 215-229, …`) send `error: error.message` unconditionally** — AUDIT-1, ✅ verified
**Fix:** gate `error.message` behind `NODE_ENV === 'development'` (as `authController` does).

### H-13 · Announcement / homepage key casing & shape mismatches (config renders defaults)
**announcement `text` vs `announcements[]`; `homePage` vs `homepage` casing; ContactUs reads the wrong social key** — AUDIT-3
Storefront components fall back to hardcoded defaults because the read path doesn't match the stored shape.
**Fix:** align keys/casing between seed, model, admin writes, and storefront reads.

### H-14 · Six components bypass `getImageUrl()`; frontend vs admin normalize image URLs differently
**AUDIT-3** (image pipeline) — placeholder exists only on the frontend; disk-vs-DB image model inconsistency after the Atlas migration.
**Failure scenario:** broken images depending on which component/app renders them.
**Fix:** route all image URLs through one shared helper; unify disk vs `Image` model serving.

### H-15 · No stock check before add-to-cart; no inventory decrement on order
**`cartService.js:81-145` (no `inStock` check); `orderController.js` never decrements stock; `Product.inStock` is a boolean, not a quantity** — ✅ verified *(corroborated: AUDIT-2 + Fable)*
**Failure scenario:** out-of-stock items are added and ordered; stock never reflects sales; unlimited overselling.
**Fix:** check availability on add; decrement numeric stock atomically at order creation.

### H-16 · Rapid/duplicate submits race (cart writes and payment/order creation)
**`cartService.js:81-145` (read-modify-write on localStorage); payment endpoints lack idempotency** — AUDIT-2 + Fable
**Failure scenario:** double-click adds two items or double-charges/creates duplicate order state.
**Fix:** debounce/guard submit buttons; atomic cart writes; idempotency keys on payment/order creation.

---

## 🟡 MEDIUM

- **M-1 · Cart is 100% localStorage; the backend cart is dead code.** `cartService.js:1-213` never calls `/api/cart`; `cartController.js` CRUD is unreachable → no cross-device cart. *(AUDIT-2)*
- **M-2 · ₹2,000 cart limit includes shipping.** `cartService.js:104-115` compares `total` (with shipping) not `subtotal` → blocks valid adds near the cap. *(AUDIT-2, ✅ verified)*
- **M-3 · Silent quantity capping.** `cartService.js:159-174` caps over-limit quantities without telling the user. *(AUDIT-2)*
- **M-4 · Decrement-from-1 does nothing.** `CartPage.jsx:37-39` early-returns instead of removing the item. *(AUDIT-2)*
- **M-5 · Cart error state never cleared on success.** `CartPage.jsx:111-115`. *(AUDIT-2)*
- **M-6 · No multi-tab cart sync / unstable line `_id`.** `cartService.js:28-64` (`_id = productId_index` shifts on removal → React remounts; `_ids` Set can desync). *(AUDIT-2)*
- **M-7 · Analytics always returns zeros.** analytics reads a shape/collection that runtime data never populates. *(AUDIT-3)*
- **M-8 · Admin `getMe` reads `admin` not `data`; category pagination shape is non-standard.** consumer/[response] shape drift. *(AUDIT-3)*
- **M-9 · Image upload deletes the disk file with no DB reconciliation; no SiteConfig caching (config re-fetched constantly).** *(AUDIT-3)*
- **M-10 · Type definitions don't match API shapes.** `types/*` vs actual `{success,data}` responses → misleading TS safety. *(AUDIT-2/3)*
- **M-11 · `ADMIN_FRONTEND_URL`/`ALLOWED_ORIGINS` absent from env templates; password-reset link falls back to localhost.** broken reset email in prod if `FRONTEND_URL` unset. *(AUDIT-3)*
- **M-12 · Tokens in localStorage (XSS-exfiltratable); no rate limiting on admin endpoints.** *(AUDIT-3)*
- **M-13 · No token-refresh mechanism / interceptor fires N expiry events for N concurrent calls.** `authService.js:41-50`. *(AUDIT-2)*
- **M-14 · Floating-point money.** prices/totals stored as floats → rounding drift; combined with the paise conversion in Razorpay this can mismatch. *(AUDIT-3 + Fable)*
- **M-15 · USD-legacy business logic in an INR store.** `orderController.js:41` free-shipping over `50` + flat `10`; `:67` default country `'United States'`. Storefront *display* is consistently ₹, so the mismatch is in backend logic/defaults. *(✅ verified, Fable)*

---

## 🔵 LOW

- **L-1 · Public superadmin credentials.** `superadmin` / `Admin@12345` documented in the README. *(AUDIT-3 + Fable)*
- **L-2 · Dead code:** `middleware/notFound.js` never imported (`server.js:190` handles it inline); `middleware/validator.js` (see H-2); `frontend/src/backup/`; unrouted `LoginPage.jsx`/`SignupPage.jsx`/`BillingPage.tsx`; `main.jsx` vs `main.tsx`. *(AUDIT-1/2)*
- **L-3 · `dataService.js` and `dataService.ts` both exist** (the `.ts` is used); risk of edits landing in the wrong one. *(AUDIT-2)*
- **L-4 · `restrictTo` role middleware defined but never used.** `auth.js:52`. *(AUDIT-1)*
- **L-5 · Seed content is gadget/"TechCart" data, not NutriNuts dry-fruits** → demo catalog mismatches the brand. *(AUDIT-3)*
- **L-6 · 6–7 seed scripts connect to `localhost:27017`** while the app DB is on port `28000`/Atlas → they seed the wrong database. *(AUDIT-3, ✅ verified)*
- **L-7 · SiteConfig seeding strategy conflict** (consolidated `key:'all'` vs per-key) and `frontend/src/data/siteConfig.json` holds only 1 of ~15 expected keys → per-key seed inserts `undefined`. *(AUDIT-3)*
- **L-8 · Orphan `/siteconfig-api` rewrite in `adminfrontend/vercel.json`;** CI deploys only one frontend to Vercel. *(AUDIT-3)*
- **L-9 · User schema: no `timestamps:true`, no email-format validation.** `User.js:47-121,52-57`. *(AUDIT-1, ✅ verified)*
- **L-10 · No `unhandledRejection`/`uncaughtException` handlers** in `server.js`. *(AUDIT-1)*
- **L-11 · Duplicate `CategoryModal` + `CategoryFormModal`; duplicate admin `AdminLogin`/`LoginPage`.** consolidation needed. *(AUDIT-3/UI)*
- **L-12 · `.jpg` vs `.svg` placeholder fallback mismatch;** image fallbacks differ per app. *(AUDIT-3)*

---

## Cross-validation note

Several findings were reached **independently by multiple agents plus the orchestrator**, which raises confidence:

| Finding | Found by |
|---|---|
| Unprotected admin write routes (C-3) | AUDIT-1, AUDIT-3, Fable |
| Auth modals never rendered (C-4) | AUDIT-2, AUDIT-4, Fable |
| Admin JWT never expires (H-1) | AUDIT-1, AUDIT-3, Fable |
| Product schema missing `tags`/`featured` (H-8) | AUDIT-1, AUDIT-3, Fable |
| No stock enforcement (H-15) | AUDIT-2, Fable |
| Currency legacy values (M-15) | AUDIT-3, Fable |

AUDIT-1 additionally ran its own verification pass and marked 9/10 sampled claims **CONFIRMED**, correctly downgrading one ("processPayment has no auth" → it *does* have `protect`, just no per-user scoping — captured accurately as C-1/C-2 here).

---

## Recommended remediation order

1. **C-3 unprotected admin routes** — one `router.use(protectAdmin)` per file; the middleware already exists. *(minutes, highest risk)*
2. **C-1 / C-2 payment** — gate the dummy processor behind an env flag; scope every payment lookup to the user.
3. **C-4 / C-5 customer auth** — wire the login/register modals + real logout + route guards (H-5), or the storefront has no working auth.
4. **C-7 / C-8 deploy config** — one backend URL everywhere; rename `VITE_API_BASE` → `VITE_API_BASE_URL`.
5. **C-6 admin-login dupe**, **C-9 cart variant bug**, **C-10 branding shape** — targeted fixes.
6. **H-1 admin token expiry**, **H-2 wire validators**, **H-3 password-hash leak**, **H-8/H-9 schema fields**.
7. **H-4/H-6/M-1 cart↔backend integration** — decide localStorage vs backend cart and make login/checkout consistent.
8. Backend hardening (H-10/H-11/H-12), then MEDIUM/LOW cleanup.

*Companion documents: [`02_UI_IMPROVEMENTS.md`](02_UI_IMPROVEMENTS.md) · [`03_METHODOLOGY.md`](03_METHODOLOGY.md)*
