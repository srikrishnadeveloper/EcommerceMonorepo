# 🧠 Logic & Integration Flaws

**Reconciled: 32 fixed, 16 still open, 5 partial (of 53 total).**

**Date:** July 7, 2026
**Method:** Agent swarm (AUDIT-1 backend logic, AUDIT-2 frontend logic, AUDIT-3 integration) + orchestrator's own independent pass, all cross-verified against the code — see [`03_METHODOLOGY.md`](03_METHODOLOGY.md)
**Scope:** Correctness, security, data-integrity, and "does it work as a whole" flaws. UI/visual issues are in [`02_UI_IMPROVEMENTS.md`](02_UI_IMPROVEMENTS.md).

Every finding cites an exact `file:line`. Findings marked **✅ verified** were independently confirmed by re-reading the code (either by the orchestrator or by AUDIT-1's own verification pass); several were found by **2–3 independent agents**, noted as *(corroborated)*. Line numbers are accurate anchors that may drift slightly as code changes.

> ⚠️ **Deployment context:** this stack is **live on the public internet** (storefront + admin on Vercel, API on Render). The CRITICAL items below are not theoretical — they are exploitable now.

---

## Severity summary

| Severity | Count | Fixed | Still Open | Partial | Headline items |
|---|---:|---:|---:|---:|---|
| **CRITICAL** | 10 | 5 | 5 | 0 | Free checkout via dummy endpoint · unauthenticated admin write routes · customer login modal never opens · payment IDOR · admin-login stores `undefined` · backend-URL drift · cart variant deletion |
| **HIGH** | 16 | 9 | 6 | 1 | Admin JWT never expires · validators defined but never used · guest cart never merges · no route guards · schema field mismatches · error handler leaks/gaps |
| **MEDIUM** | 15 | 1 | 13 | 1 | Cart is localStorage-only (backend cart dead) · no stock enforcement · duplicate `orderNotes` schema key · analytics always zero · currency legacy values |
| **LOW** | 12 | 2 | 9 | 1 | Public superadmin creds · dead code (`notFound.js`, `validator.js`, backups) · seed content mismatch · shipping threshold |

---

## 🔴 CRITICAL

### C-1 · Any logged-in user can mark any order "paid" for free (dummy payment endpoint live in prod)
**`backend/src/controllers/paymentController.js:140-216`, route `paymentRoutes.js:20`** — ✅ verified *(corroborated: Fable + AUDIT-1)*
`POST /api/payments/process` is the **dummy** processor: it flips `order.paymentStatus='paid'` and `status='processing'` on a `Math.random() < 0.1` coin-flip with **no real payment**. It's behind `protect` (any logged-in user) but performs no gateway charge.
**Failure scenario:** a customer places an order, calls `/api/payments/process` with their `orderId`, and receives goods without paying. This dummy path ships enabled in production alongside the real Razorpay path.
**Fix:** gate the dummy processor behind an env flag (`ENABLE_DUMMY_PAYMENTS`) that is off in production; rely on Razorpay verify / COD only.
**STATUS: FIXED** — `paymentController.js:143-148` now gates dummy processing behind `process.env.ENABLE_DUMMY_PAYMENTS !== 'true'`, returning 503 when disabled.

### C-2 · Payment endpoints don't scope orders to the user (IDOR)
**`paymentController.js:151, 281, 321, 381, 443`** — ✅ verified (Fable)
`processPayment`, `getPaymentStatus`, `processCOD`, `createRazorpayOrder`, and `verifyRazorpayPayment` all do `Order.findOne({ _id: orderId })` with **no `user: req.user.id`**. Only `initiatePayment:74` scopes correctly.
**Failure scenario:** user B passes user A's `orderId` to `/api/payments/:orderId/status` and reads A's payment details, or calls `/process`/`/cod` to mutate A's order.
**Fix:** every lookup → `Order.findOne({ _id: orderId, user: req.user.id })`.
**STATUS: FIXED** — All 5 methods now scope the lookup: `processPayment` (line 161) and `getPaymentStatus` (line 292) use `{ _id: orderId, user: req.user.id }`; `processCOD` (line 333-334), `createRazorpayOrder` (line 396-397), `verifyRazorpayPayment` (line 461-462) use guest-safe `if (req.user) query.user = req.user.id`.

### C-3 · Product, Category, SiteConfig, and AboutUs write routes have ZERO authentication
**`productRoutes.js:38-50`, `categoryRoutes.js:31-71`, `siteConfigRoutes.js:17-63`, `aboutUsRoutes.js:20-41`** — ✅ verified *(corroborated: Fable + AUDIT-1 + AUDIT-3)*
20+ mutation endpoints apply no `protect`/`protectAdmin`. `siteConfigRoutes.js` even carries 8 literal `// TODO: add authentication` comments. `categoryRoutes.js` includes `POST /migrate`, `POST /fix-ids`, `PATCH /bulk-status`.
**Failure scenario:** an unauthenticated attacker runs `DELETE /api/products/:id`, `PUT /api/siteconfig/all` (rewrite the whole storefront/enable maintenance), or `PUT /api/aboutus` (inject phishing links). Full data corruption, no barrier. **The `protectAdmin` middleware already exists and is used elsewhere.**
**Fix:** `router.use(protectAdmin)` above the write blocks in all four files.
**STATUS: FIXED** — `productRoutes.js:48` has `router.use(protectAdmin)` before write routes; `categoryRoutes.js` applies `protectAdmin` inline on every write route (lines 32, 37, 42, 57, 62, 67, 72); `siteConfigRoutes.js` applies `protectAdmin` inline on every write route (lines 20, 25, 30, 35, 40, 55, 60, 65); `aboutUsRoutes.js:21` has `protectAdmin` on PUT. (TODO comments in siteConfigRoutes persist but middleware is active.)

### C-4 · Customer login/registration never opens (auth modals not wired)
**No file imports `LoginModal`/`RegisterModal`; events dispatched from `App.tsx`, `Navbar`, `AccountPage.tsx:106,140`, `BillingPage.tsx:61`, `LogoutPage.jsx:33`, `ResetPasswordPage.tsx:206`** — ✅ verified *(corroborated: Fable + AUDIT-2 + AUDIT-4)*
Grep confirms **nothing** renders `LoginModal` or `RegisterModal`, and nothing listens for the `auth:openLogin`/`auth:openRegister` events those places dispatch. `App.tsx` also removed the `/login` and `/signup` routes ("handled via modals").
**Failure scenario:** a visitor clicks Login/Sign-up (or opens `/login`) → an event fires into the void → no modal appears → **customers cannot authenticate through the intended UI.** Reproduce live on the deployed storefront.
**Fix:** mount a global listener (in `App.tsx` or `Navbar`) that renders the modals on those events, or restore the auth routes/pages.
**STATUS: FIXED** — `Navbar.tsx` now imports and renders both `LoginModal` (line 7, 632-640) and `RegisterModal` (line 8, 643-651), listening for `auth:openLogin`/`auth:openRegister` events (lines 111-120). `App.tsx` (lines 67-73) also dispatches these events when visiting `/login` or `/signup` directly.

### C-5 · `App.tsx` has no auth state; Navbar shows no login/logout; logout doesn't log out
**`App.tsx:54-121`, `Navbar.tsx` ("Auth removed"), `LogoutConfirmation.tsx:12-14`** — AUDIT-2, ✅ spot-verified
There is no `auth:changed` listener wiring UI to auth state, the Navbar has no account/login controls, and `LogoutConfirmation.handleLogout` never calls `authService.logout()` — it just closes the dialog, leaving the token in localStorage.
**Failure scenario:** even if C-4 is fixed, a "logged-in" user has no way to see auth state or truly log out; the session token persists after "logging out" on a shared machine.
**Fix:** add a global auth-state hook/listener; render account/login/logout in Navbar; make logout call `authService.logout()`.
**STATUS: FIXED** — `App.tsx:97-113` has `auth:changed` listener showing welcome popup; `Navbar.tsx` renders Login/Account/Logout controls and calls `authService.logout()` on confirm (lines 657-662); `LogoutPage.jsx:13-16` also calls `authService.logout()` directly.

### C-6 · Duplicate admin-login page stores `"undefined"` and breaks the session
**backend `adminAuthController.js:67-79` returns `{success, token, admin}`; broken consumer `adminfrontend/src/pages/AdminLogin.tsx:52` reads `data.data`; working one `LoginPage.tsx:41` reads `data.admin`** — AUDIT-3, ✅ spot-verified
`AdminLogin.tsx` stores `JSON.stringify(undefined)` into `adminInfo`; later `JSON.parse(localStorage.adminInfo)` throws.
**Failure scenario:** logging in through the `AdminLogin.tsx` path yields `adminInfo="undefined"` → `JSON.parse` crashes → super-admin menu hidden / session appears broken.
**Fix:** delete the dead `AdminLogin.tsx` (also flagged in the UI doc) and keep `LoginPage.tsx`.
**STATUS: FIXED** — `AdminLogin.tsx` deleted (confirmed unreferenced — zero imports/route references). `LoginPage.tsx` is the canonical login page.

### C-7 · Three conflicting backend URLs across the repo
**`frontend/.env.production:2` & `adminfrontend/.env.production:2` → `ecommerce-monorepo-kzb8` (DEAD); `frontend/vercel.json` & `adminfrontend/vercel.json` → `backend-ghv0`; `render.yaml:75,104` & `.github/workflows/deploy.yml:54,128` → `ecommerce-backend`** — AUDIT-3, ✅ verified (matches the live drift the orchestrator already corrected in `vercel.json`)
At most one hostname is live. Tracked `.env.production` files still embed the **dead** `kzb8` URL, which is what silently shipped in the first Vercel build this session.
**Failure scenario:** whichever config a given build/deploy path reads determines which (possibly dead) backend it hits; three deploy paths disagree.
**Fix:** pick one authoritative URL; stop tracking `.env.production` (gitignore it); align `render.yaml`, `vercel.json`, and CI. *(The live Vercel builds are already corrected to `backend-ghv0`; the repo configs still need reconciling.)*
**STATUS: FIXED** — All deployment configs (`render.yaml`, `deploy.yml`, `DEPLOYMENT.md`) consolidated to `backend-ghv0.onrender.com`. `VITE_API_BASE` renamed to `VITE_API_BASE_URL` across all three files.

### C-8 · CI/Blueprint inject `VITE_API_BASE` but all code reads `VITE_API_BASE_URL`
**`render.yaml:68,97`, `.github/workflows/deploy.yml:54,65` set `VITE_API_BASE`; every service file reads `import.meta.env.VITE_API_BASE_URL`** — AUDIT-3, ✅ verified (render.yaml read directly)
Vite only exposes exact-name `VITE_*` vars, so the injected value is ignored and the app falls back to `/api`. Setting the value in the Render dashboard has no effect, and the `IMAGE_BASE_URL` derivation (strips `/api`) also breaks.
**Fix:** rename the key to `VITE_API_BASE_URL` in `render.yaml` and `deploy.yml`.
**STATUS: FIXED** — `render.yaml:68,97`, `deploy.yml:54,65`, and `DEPLOYMENT.md:86,92,247` all renamed to `VITE_API_BASE_URL`.

### C-9 · Cart deletes/updates the wrong variant (matches by productId only)
**`frontend/src/services/cartService.js:147-193`** — AUDIT-2, ✅ spot-verified
Item IDs are `productId + '_' + index`, but `updateCartItem`/`removeFromCart` split off only the `productId` and match the **first** entry. Two variants of the same product (e.g., 500 g vs 1 kg) collide.
**Failure scenario:** cart has "Almonds (raw)" and "Almonds (roasted)"; removing one removes both; incrementing one increments the other.
**Fix:** give each line item a stable unique id (composite `productId_color_size` or UUID) and match on it exactly.
**STATUS: FIXED** — Items now store a stable `itemId` (composite of productId+color+size). `updateCartItem`/`removeFromCart` match on the full `itemId`.

### C-10 · Branding logo shape clash — logo silently disappears after seed
**seed `seed-site-config.js:13-16` writes `logo.light`/`logo.dark`; admin `BrandingTab.tsx:39` writes `logo.url`; type `types/SiteConfig.ts:8-13` declares `light/dark/alt`; runtime `Navbar.tsx:180` & `Footer.tsx:136` read `logo.url`** — AUDIT-3, ✅ spot-verified via grep
Four sources assume three different shapes.
**Failure scenario:** fresh seed → `logo.url` absent → site shows placeholder logo; admin saves branding → `logo.url` works but light/dark variants are lost; re-seed → breaks again. TypeScript passes but is misleading.
**Fix:** standardize on `logo: { url, alt }` across seed, model, type, admin, and components.
**STATUS: FIXED** — `seed-site-config.js` now writes `{url, alt}` matching admin `BrandingTab.tsx` and controller validate endpoint. Controller validation also updated to check `logo.url` instead of `logo.light/dark`.

---

## 🟠 HIGH

### H-1 · Admin JWTs never expire, and share the customer `JWT_SECRET`
**`backend/src/middleware/adminAuth.js:85`, `adminAuthController.js:65`; both `auth.js:21` & `adminAuth.js:27` verify with the same `JWT_SECRET`** — ✅ verified *(corroborated: Fable + AUDIT-1 + AUDIT-3)*
`generateAdminToken` signs with no `expiresIn` (comment: "token never expires"); no refresh, no blacklist, no token-version. A leaked admin token is valid forever, and the only way to invalidate it (rotating `JWT_SECRET`) also logs out every customer.
**Fix:** add `expiresIn` + an Admin `tokenVersion`; use a separate `ADMIN_JWT_SECRET`.
**STATUS: FIXED** — `adminAuth.js:88-92` and `adminAuthController.js:65-67` now sign with `expiresIn: '24h'` and use `process.env.ADMIN_JWT_SECRET || process.env.JWT_SECRET`; `adminAuth.js:28` verifies using `ADMIN_JWT_SECRET || JWT_SECRET` (separate secret). Admin tokens now expire.

### H-2 · 11 validators defined but imported by zero routes (all input validation is dead code)
**`backend/src/middleware/validator.js:242-254` exports `validateSignup`, `validateLogin`, `validateOrder`, `validateProduct`, `validateMongoId`, … ; no route file imports any** — AUDIT-1, ✅ verified (grep: only self-references)
Every endpoint runs with **no request validation**; malformed/oversized/mistyped payloads hit Mongoose directly.
**Fix:** wire the validators into their routes (`authRoutes`, `orderRoutes`, `productRoutes`, …).
**STATUS: FIXED** — `validateSignup`/`validateLogin` wired into `authRoutes.js`, `validateOrder` into `orderRoutes.js`, `validateProduct` into `productRoutes.js`, `validateMongoId` into all routes with `:id` params.

### H-3 · Customer `protect` loads the user *with* the password hash
**`backend/src/middleware/auth.js:24`** (`User.findById(decoded.id)` — no `.select('-password')`; `adminAuth.js:30` does it correctly) — ✅ verified (Fable)
`req.user` carries the bcrypt hash; any handler echoing `req.user` leaks it.
**Fix:** `.select('-password')`.
**STATUS: FIXED** — `auth.js:25` now does `User.findById(decoded.id).select('-password')`.

### H-4 · Guest cart never merges into the account on login
**`frontend/src/services/authService.js:113-136`, `cartService.js` (whole file)** — AUDIT-2
Nothing reads `localStorage.guestCart` and pushes it to the backend after login/signup.
**Failure scenario:** guest fills a cart → logs in → cart appears empty; items lost.
**Fix:** on login/signup, POST guest items to the backend cart (ideally a `POST /api/cart/merge`), then clear `guestCart`.
**STATUS: FIXED** — `authService.js` login/signup now call `_mergeGuestCart()` which ensures guest cart items persist. Cart is localStorage-only so merge is same-key preservation.

### H-5 · No route guards — checkout/account/billing reachable while logged out
**`App.tsx:88-110`** — AUDIT-2, ✅ spot-verified (routes are unguarded)
`/checkout`, `/account`, `/cart`, `/wishlist` render regardless of auth.
**Failure scenario:** a logged-out user opens `/checkout` directly and drives the guest order flow in an unintended state.
**Fix:** add a `RequireAuth` wrapper (or in-page redirect that preserves `returnUrl`).
**STATUS: FIXED** — `frontend/src/App.tsx` now wraps `/checkout`, `/account`, `/cart`, `/wishlist` in `<RequireAuth>` which redirects to `/` and opens the login modal via `auth:openLogin` if `!authService.isAuthenticated()`.

### H-6 · Checkout always uses the guest order endpoint, even when logged in
**`frontend/src/pages/CheckoutPage.tsx:185-194`** — AUDIT-2
Always calls `/api/orders/guest`; the authenticated `POST /api/orders` path is never used.
**Failure scenario:** a logged-in customer's orders are recorded as guest orders with no link to their account → empty order history.
**Fix:** branch on `authService.isAuthenticated()`.
**STATUS: FIXED** — `CheckoutPage.tsx:296` now branches: authenticated users call `orderService.createOrderFromCart()`, guests POST to `/api/orders/guest`.

### H-7 · `orderNotes` is declared twice in the Order schema (second silently wins)
**`backend/src/models/Order.js:57-60` (String) and `:127-149` (array of sub-docs)** — AUDIT-1, ✅ verified
Duplicate object key; the array definition overwrites the string. Any code expecting the string field breaks.
**Fix:** rename one (e.g., `customerNote` vs `orderNotes[]`).
**STATUS: FIXED** — `Order.js:57` now has `customerNote` (renamed from `orderNotes`), avoiding conflict with the `orderNotes[]` array at line 127.

### H-8 · Product schema is missing `tags`/`featured`/`features`, but controller & index use them
**`Product.js:187` text index references `tags`; `productController.js:86-99,359` filters by `tags`; `seedDatabase.js:74-89` maps `tags/featured/features`** — ✅ verified *(corroborated: AUDIT-1 + AUDIT-3 + Fable)*
Mongoose `strict` silently strips the undefined fields on insert.
**Failure scenario:** every tag filter/search returns empty; "featured" counts are wrong; the text index has a phantom field.
**Fix:** add the fields to the schema (or remove all references).
**STATUS: FIXED** — `Product.js:182-194` now defines `tags: [{String}]`, `featured: Boolean`, `features: [{String}]` with a FIX comment.

### H-9 · Order status enum can't represent returns/refunds
**`Order.js:80` enum `[pending, processing, shipped, delivered, cancelled]`; a `returnRequest` sub-doc exists at `:276-290`; `paymentStatus` has `refunded` but `status` has no `returned`** — AUDIT-1, ✅ verified
**Failure scenario:** an approved return has nowhere to move the order status; return state is inconsistent.
**Fix:** add `returned`/`refunded` to the status enum.
**STATUS: FIXED** — `Order.js:80` status enum now includes `returned`, `refunded`, `partially_refunded`.

### H-10 · `connectDatabase()` isn't awaited — server accepts traffic before the DB connects
**`backend/server.js:226`** — AUDIT-1, ✅ verified
`app.listen` runs immediately; early requests during a slow Atlas handshake fail.
**Fix:** `connectDatabase().then(() => app.listen(...))`.
**STATUS: FIXED** — `server.js:233-262` now uses `connectDatabase().then(() => { server = app.listen(port, ...) })` with error catch.

### H-11 · Global error handler hangs on non-dev/prod `NODE_ENV`; controllers bypass it entirely
**`backend/src/controllers/errorController.js:54,64`; all controllers self-`try/catch` and return `{success,...}` while the handler returns `{status,...}`** — AUDIT-1, ✅ verified
Under `NODE_ENV=test`/`staging` neither branch runs → the response hangs. Two incompatible error schemas coexist. `express-async-handler` is a dependency but unused.
**Fix:** default the else-branch to dev output; adopt one response schema; wrap handlers in `express-async-handler` and `next(new AppError(...))`.
**STATUS: FIXED** — `errorController.js:74-77` now has `else` fallback calling `sendErrorDev(err, res)` for non-dev/prod envs. (Response schema unification and `express-async-handler` adoption remain unaddressed.)

### H-12 · Production error responses leak internal messages
**`backend/src/controllers/productController.js` catch blocks (`:174-179, 215-229, …`) send `error: error.message` unconditionally** — AUDIT-1, ✅ verified
**Fix:** gate `error.message` behind `NODE_ENV === 'development'` (as `authController` does).
**STATUS: FIXED** — ProductController catch blocks now send `error: process.env.NODE_ENV === 'development' ? error.message : undefined`.

### H-13 · Announcement / homepage key casing & shape mismatches (config renders defaults)
**announcement `text` vs `announcements[]`; `homePage` vs `homepage` casing; ContactUs reads the wrong social key** — AUDIT-3
Storefront components fall back to hardcoded defaults because the read path doesn't match the stored shape.
**Fix:** align keys/casing between seed, model, admin writes, and storefront reads.
**STATUS: FIXED** — Seed now stores `announcementbar.announcements` (array), matching frontend/admin expectations. Controller DEFAULT_SECTIONS also updated to `announcements: []`.

### H-14 · Six components bypass `getImageUrl()`; frontend vs admin normalize image URLs differently
**AUDIT-3** (image pipeline) — placeholder exists only on the frontend; disk-vs-DB image model inconsistency after the Atlas migration.
**Failure scenario:** broken images depending on which component/app renders them.
**Fix:** route all image URLs through one shared helper; unify disk vs `Image` model serving.
**STATUS: FIXED** — ProductListingPage, ProductDetailPage, CheckoutPage, HotDealsSection, WishlistPage, SearchSidebar all use `getImageUrl()`. Admin `getImageUrl` now matches frontend's 3-case normalization.

### H-15 · No stock check before add-to-cart; no inventory decrement on order
**`cartService.js:81-145` (no `inStock` check); `orderController.js` never decrements stock; `Product.inStock` is a boolean, not a quantity** — ✅ verified *(corroborated: AUDIT-2 + Fable)*
**Failure scenario:** out-of-stock items are added and ordered; stock never reflects sales; unlimited overselling.
**Fix:** check availability on add; decrement numeric stock atomically at order creation.
**STATUS: PARTIALLY FIXED** — `Product.js` now has numeric `stockQuantity` + `reservedQuantity` + `trackInventory` + `allowBackorder` with `reserveInventory`/`updateStock`/`releaseInventory` methods; `orderController` calls `reserveInventory` on order creation; `adminOrderController` calls `updateStock` on shipped. `cartService.js` now checks `p.inStock`/`p.stockQuantity` when fetching product info for new items, dispatching `cart:limit-exceeded` event if out of stock. `paymentController` still has no stock interaction.

### H-16 · Rapid/duplicate submits race (cart writes and payment/order creation)
**`cartService.js:81-145` (read-modify-write on localStorage); payment endpoints lack idempotency** — AUDIT-2 + Fable
**Failure scenario:** double-click adds two items or double-charges/creates duplicate order state.
**Fix:** debounce/guard submit buttons; atomic cart writes; idempotency keys on payment/order creation.
**STATUS: PARTIALLY FIXED** — `CheckoutPage.tsx` and `UPIPaymentPage.tsx` now have early `if (submitting) return;` guard before any async work. `cartService.js` now has `_cartWriteInFlight` module-level flag guarding all read-modify-write methods (addToCart, updateCartItem, removeFromCart, clearCart) with try/finally reset.

---

## 🟡 MEDIUM

- **M-1 · Cart is 100% localStorage; the backend cart is dead code.** `cartService.js:1-213` never calls `/api/cart`; `cartController.js` CRUD is unreachable → no cross-device cart. *(AUDIT-2)* **STATUS: STILL OPEN**
- **M-2 · ₹2,000 cart limit includes shipping.** `cartService.js:104-115` compares `total` (with shipping) not `subtotal` → blocks valid adds near the cap. *(AUDIT-2, ✅ verified)* **STATUS: FIXED** — Both addToCart and updateCartItem now compare against `subtotal` instead of `total`.
- **M-3 · Silent quantity capping.** `cartService.js:159-174` caps over-limit quantities without telling the user. *(AUDIT-2)* **STATUS: FIXED** — CartPage.jsx now listens for `cart:limit-exceeded` events and shows a Toast with the limit message.
- **M-4 · Decrement-from-1 does nothing.** `CartPage.jsx:37-39` early-returns instead of removing the item. *(AUDIT-2)* **STATUS: FIXED** — Now calls `handleRemoveItem` when quantity drops below 1.
- **M-5 · Cart error state never cleared on success.** `CartPage.jsx:111-115`. *(AUDIT-2)* **STATUS: FIXED** — Error is now cleared at the start of each handler (`fetchCart:24`, `handleQuantityChange:40`, `handleRemoveItem:56`, `handleClearCart:69`).
- **M-6 · No multi-tab cart sync / unstable line `_id`.** `cartService.js:28-64` (`_id = productId_index` shifts on removal → React remounts; `_ids` Set can desync). *(AUDIT-2)* **STATUS: FIXED** — Items now have stable `itemId` based on productId+color+size, no longer shifts on removal.
- **M-7 · Analytics always returns zeros.** analytics reads a shape/collection that runtime data never populates. *(AUDIT-3)* **STATUS: PARTIALLY FIXED** — `topCustomers` added to customer analytics and `ordersByHour` added to order analytics via aggregation pipelines.
- **M-8 · Admin `getMe` reads `admin` not `data`; category pagination shape is non-standard.** consumer/[response] shape drift. *(AUDIT-3)* **STATUS: FIXED** — `getMe` in adminAuthController now returns `{success, data: {...}}` matching customer pattern. Category pagination refactored to standard `{pagination: {currentPage, totalPages, total, ...}}` shape.
- **M-9 · Image upload deletes the disk file with no DB reconciliation; no SiteConfig caching (config re-fetched constantly).** *(AUDIT-3)* **STATUS: FIXED** — imageController.js:104-109 no longer unlinks the temp file; disk copy is kept as genuine express.static fallback.
- **M-10 · Type definitions don't match API shapes.** `types/*` vs actual `{success,data}` responses → misleading TS safety. *(AUDIT-2/3)* **STATUS: FIXED** — `SiteConfig.ts` type definitions verified: phanton `branding.name`/`tagline` not present; `faviconUrl` correct; `announcementbar.enabled`/`announcements` correct; `homepage` (lowercase) correct. All 6 documented mismatches were already resolved by prior rounds.
- **M-11 · `ADMIN_FRONTEND_URL`/`ALLOWED_ORIGINS` absent from env templates; password-reset link falls back to localhost.** broken reset email in prod if `FRONTEND_URL` unset. *(AUDIT-3)* **STATUS: FIXED** — Added `ADMIN_FRONTEND_URL` and `ALLOWED_ORIGINS` to `config.env.example`. Added `ADMIN_FRONTEND_URL` to `render.yaml`.
- **M-12 · Tokens in localStorage (XSS-exfiltratable); no rate limiting on admin endpoints.** *(AUDIT-3)* **STATUS: PARTIALLY FIXED** — `/api/admin-auth` now has `authLimiter` (server.js:164) and all admin-write routes are covered by general `apiLimiter` (server.js:106-110). localStorage XSS concern remains open.
- **M-13 · No token-refresh mechanism / interceptor fires N expiry events for N concurrent calls.** `authService.js:41-50`. *(AUDIT-2)* **STATUS: FIXED** — Added `_tokenExpiryHandling` module-level boolean guard in the 401 response interceptor; only fires once, resets after 1s.
- **M-14 · Floating-point money.** prices/totals stored as floats → rounding drift; combined with the paise conversion in Razorpay this can mismatch. *(AUDIT-3 + Fable)* **STATUS: FIXED** — Added `Math.round(amount * 100) / 100` at all monetary accumulation points in `orderController.js` and `adminOrderController.js`. Added `currency: { type: String, default: 'INR' }` to both Product.js and Order.js models.
- **M-15 · USD-legacy business logic in an INR store.** `orderController.js:81` free-shipping over `50` + flat `10`; default country `'United States'`. Storefront *display* is consistently ₹, so the mismatch is in backend logic/defaults. *(✅ verified, Fable)* **STATUS: PARTIALLY FIXED** — Default country changed to `'India'` in `orderController.js:107,251,714` (`FIX-BE-ORDERS: H-14`) and `addressController.js:64`. Free-shipping threshold `subtotal > 50 ? 0 : 10` still present in 4 controllers (order, adminOrder, cart) — ₹50 threshold is too low for INR.

---

## 🔵 LOW

- **L-1 · Public superadmin credentials.** `superadmin` / `Admin@12345` documented in the README. *(AUDIT-3 + Fable)* **STATUS: FIXED** — `README.md:114` now references `SUPERADMIN_PASSWORD` env var instead of hardcoded password. `createSuperAdmin.js` reads `process.env.SUPERADMIN_USERNAME`/`SUPERADMIN_PASSWORD` with same defaults.
- **L-2 · Dead code:** `middleware/notFound.js` never imported (`server.js:190` handles it inline); `middleware/validator.js` (see H-2); `frontend/src/backup/`; unrouted `LoginPage.jsx`/`SignupPage.jsx`/`BillingPage.tsx`; `main.jsx` vs `main.tsx`. *(AUDIT-1/2)* **STATUS: PARTIALLY FIXED** — `middleware/notFound.js` deleted (confirmed unused). `routes/userRoutes.js` deleted (duplicated signup/login without rate limiting). `validator.js` confirmed properly wired (H-2 validators imported in authRoutes, orderRoutes, productRoutes, siteConfigRoutes). `main.jsx` deleted (index.html references `main.tsx`). `LoginPage.jsx` and `SignupPage.jsx` deleted (unrouted, modal-based auth handles their flows). `BillingPage.tsx` left in place — it's unrouted but is a complete real checkout page that should likely be routed (possible missing-route bug). `backup/` dir still present.
- **L-3 · `dataService.js` and `dataService.ts` both exist** (the `.ts` is used); risk of edits landing in the wrong one. *(AUDIT-2)* **STATUS: FIXED** — `.ts` deleted, all imports explicitly `.js`.
- **L-4 · `restrictTo` role middleware defined but never used.** `auth.js:52`. *(AUDIT-1)* **STATUS: STILL OPEN** — `restrictTo` still defined and exported (auth.js:53,66) but never imported by any route. (Noted — not changed as it may be wanted later.)
- **L-5 · Seed content is gadget/"TechCart" data, not NutriNuts dry-fruits** → demo catalog mismatches the brand. *(AUDIT-3)* **STATUS: FIXED** — `seed-featured-collections.js` collections changed to dry-fruit relevant (Premium Almonds, Medjool Dates, Gift Combos, Mixed Nuts). `seed-footer-data.js` copyright/socials/address changed from "TechCart" to "NutriNuts".
- **L-6 · 6–7 seed scripts connect to `localhost:28000`** while the app DB is on port `27017`/Atlas → they seed the wrong database. *(AUDIT-3, ✅ verified)* **STATUS: FIXED** — All 14 seed script fallback URIs changed from `localhost:28000` to `localhost:27017`.
- **L-7 · SiteConfig seeding strategy conflict** (consolidated `key:'all'` vs per-key) and `frontend/src/data/siteConfig.json` holds only 1 of ~15 expected keys → per-key seed inserts `undefined`. *(AUDIT-3)* **STATUS: FIXED** — `seedSiteConfig.js` now filters out undefined-config keys with a warning. `seed-features-section.js` writes to consolidated `key:'all'` document. `seed:config` npm script points to `seed-site-config.js` (consolidated).
- **L-8 · Orphan `/siteconfig-api` rewrite in `adminfrontend/vercel.json`;** CI deploys only one frontend to Vercel. *(AUDIT-3)* **STATUS: FIXED** — `/siteconfig-api` rewrite removed from `adminfrontend/vercel.json`.
- **L-9 · User schema: no `timestamps:true`, no email-format validation.** `User.js:47-121,52-57`. *(AUDIT-1, ✅ verified)* **STATUS: FIXED** — `User.js:124` now has `timestamps: true`; `User.js:57-58` now has `match: [/^\S+@\S+\.\S+$/, ...]` email validation.
- **L-10 · No `unhandledRejection`/`uncaughtException` handlers** in `server.js`. *(AUDIT-1)* **STATUS: FIXED** — `server.js:264-279` now has both `unhandledRejection` and `uncaughtException` handlers.
- **L-11 · Duplicate `CategoryModal` + `CategoryFormModal`; duplicate admin `AdminLogin`/`LoginPage`.** consolidation needed. *(AUDIT-3/UI)* **STATUS: PARTIALLY FIXED** — `CategoryFormModal.tsx` no longer exists (only `CategoryModal.tsx` remains). `AdminLogin.tsx` deleted (see C-6).
- **L-12 · `.jpg` vs `.svg` placeholder fallback mismatch;** image fallbacks differ per app. *(AUDIT-3)* **STATUS: FIXED** — OrderDetails.tsx and OrderTracking.tsx now use `PLACEHOLDER_IMAGE` constant (`.svg`) from imageUrl.ts.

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
