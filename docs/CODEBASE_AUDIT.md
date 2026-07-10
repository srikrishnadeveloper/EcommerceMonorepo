# 🔍 Codebase Audit — Full System Review

**Date:** July 7, 2026
**Scope:** Entire monorepo (`backend/`, `frontend/`, `adminfrontend/`, `docs/`, scripts)
**Purpose:** Document what exists, what state it is in, and what needs further development.

---

## 1. System Overview

**NutriNuts** — a full-stack e-commerce platform for premium dry fruits & nuts, organized as a monorepo with three applications sharing one MongoDB database.

| App | Stack | Port | Purpose |
|---|---|---|---|
| `backend/` | Node.js, Express 4, Mongoose 8 | 5001 | REST API |
| `frontend/` | React 19, Vite 5, Tailwind 3, TypeScript (partial) | 5177 | Customer storefront |
| `adminfrontend/` | React 19, Vite 7, Tailwind 3, Radix/Shadcn-style UI, Recharts | 8091 | Admin dashboard |

- **Database:** MongoDB at `mongodb://localhost:28000/ecommerce`
- **Static images:** shared root `images/` folder, served by the backend at `/images` (and uploads via `/api/images`)
- **Launcher:** `start-workspace.ps1` starts all three services
- **Email:** SendGrid (`@sendgrid/mail`)
- **Payments:** Razorpay SDK + dummy simulator + manual UPI + COD

### Git / repo state

- Fresh monorepo history (3 commits) after consolidating three previously separate repos (see `MONOREPO_SETUP.md`).
- Old individual repos preserved on GitHub: `e-commerce-` (frontend), `e-commerce-backend`, `e-commerce_adminfrontend`.
- `.gitignore` covers node_modules, builds, env files (`config.env`), test artifacts.

---

## 2. Backend Inventory (`backend/`)

Entry point: `server.js`. Highlights: Helmet, CORS allowlist (localhost ports 5173–5178, 8090–8091, overridable via `ALLOWED_ORIGINS`), tiered rate limiting, global error handler (`AppError` + `errorController`), `/api/health` endpoint, static image serving.

### 2.1 Models (11)

| Model | Purpose |
|---|---|
| `User` | Customers: auth, addresses, cart, wishlist embedded |
| `Admin` | Separate admin accounts with roles / super-admin flag |
| `Product` | Catalog items: pricing, stock, images, categories, flags (hot deal, bestseller) |
| `Category` | Product categories with status toggling |
| `Order` | Orders: items, totals, status flow, shipping, returns, payment info |
| `Review` | Product reviews: rating, verified purchase, helpful votes, reports |
| `SiteConfig` | Versioned site configuration (branding, hero, footer, etc.) with backups |
| `PaymentSettings` | UPI/QR configuration + pending verification queue |
| `ContactInquiry` | Contact form submissions |
| `AboutUs` | About Us page content |
| `Analytics` | Analytics data storage |

### 2.2 API surface (21 route files → 22 controllers)

**Customer-facing:**
- `/api/auth` — signup, login, me, updateMe, updatePassword, forgotPassword, resetPassword (SendGrid reset emails work)
- `/api/products` — list, detail, search, hot deals, bestsellers, related, stats, by-category + **CRUD (see §5.1 — unprotected)**
- `/api/categories` — list + CRUD/migration utilities (**unprotected**)
- `/api/cart`, `/api/wishlist`, `/api/addresses` — all JWT-protected (`protect`)
- `/api/orders` — create, list, detail, returns (protected)
- `/api/payments` — initiate, process (dummy), COD, Razorpay order + signature verify, status (protected)
- `/api/payment-settings` — public UPI info + `submit-upi` (protected); admin verification endpoints (`protectAdmin`)
- `/api/reviews` — public read; create/update/delete/helpful/report/can-review (protected)
- `/api/contact`, `/api/aboutus`, `/api/siteconfig` (reads public)

**Admin-facing:**
- `/api/admin-auth` — login, me, logout; create/list/deactivate admins (super-admin only) ✅ protected
- `/api/admin/customers` ✅, `/api/admin/orders` ✅, `/api/admin/emails` (bulk email) ✅, `/api/analytics` ✅, `/api/export` ✅ — all behind `protectAdmin`
- `/api/siteconfig` writes, `/api/images` upload/delete — ❌ **NOT protected** (see §5.1)

### 2.3 Middleware
`auth.js` (customer JWT `protect`), `adminAuth.js` (`protectAdmin`, `requireSuperAdmin`), `rateLimiter.js` (apiLimiter + stricter authLimiter / createAccountLimiter / passwordResetLimiter), `validator.js`, `errorHandler.js`, `notFound.js`.

### 2.4 Services & utils
`analyticsService.js`, `email.js` (SendGrid wrapper), `orderEmails.js` (order lifecycle emails), `appError.js`.

### 2.5 Scripts (~30 in `backend/scripts/`)
Seeding (products, site config, footer, testimonials, about-us, policies, featured collections, dummy data), admin creation (`createSuperAdmin.js`, `createAdmin.js`), email tests (SendGrid, bulk, forgot-password), DB checks, one-off fixes. Many are one-off/debug scripts that could be pruned.

### 2.6 Environment (`config.env`, example provided)
`DATABASE`, `JWT_SECRET`, `JWT_EXPIRES_IN=90d`, `SENDGRID_API_KEY`, `EMAIL_FROM`, `FRONTEND_URL`, `RAZORPAY_KEY_ID/SECRET` (placeholders by default).

---

## 3. Customer Storefront Inventory (`frontend/`)

Entry: `index.html` → `src/main.tsx` → `App.tsx` (React Router 7).

### 3.1 Routes
| Route | Component | Notes |
|---|---|---|
| `/`, `/home` | HomePage | HeroCarousel, ServiceFeatures, HotDeals, TwoBox, Testimonials — all SiteConfig-driven |
| `/products`, `/shop` | ProductListingPage | Filters + SearchSidebar |
| `/product/:id` | ProductDetailPage | Static rating display only — no review UI (§5.2) |
| `/cart` → `/checkout` → `/upi-payment` → `/order-confirmation` | Full purchase flow | |
| `/order-tracking/:orderId` | OrderTracking | Status timeline |
| `/wishlist`, `/account`, `/logout` | | Account = profile + orders + addresses |
| `/reset-password/:token` | ResetPasswordPage | Pairs with forgot-password modal |
| `/faq`, `/about`, `/contact`, `/policies`, `/refund-policy`, `/terms-conditions`, `/privacy-policy` | Content pages | |
| `*` | NotFoundPage | |

Auth is modal-based (LoginModal/RegisterModal); direct visits to `/login`//`/signup` redirect home and open the modal. Welcome popup shows once per user after login.

### 3.2 Services
`authService.js`, `cartService.js`, `wishlistService.js`, `orderService.js`, `addressService.ts`, `dataService.ts` (+ legacy `dataService.js`), `siteConfigService.js`. Mixed JS/TS — migration incomplete (§5.3).

### 3.3 Tests
Playwright E2E in `frontend/tests/e2e/`: `checkout.spec.ts`, `comprehensive.spec.ts`, `account-page-responsive.spec.ts`, `product-listing-config.spec.ts` + auth storage-state setup. **Only 4 spec files** — README's "505 tests" table is aspirational/stale.

---

## 4. Admin Dashboard Inventory (`adminfrontend/`)

Entry: `App.tsx` — simple token gate (localStorage `adminToken`) → `LoginPage` or `Dashboard`. No client-side router; navigation is state-driven via `Sidebar`.

### 4.1 Pages / sections
| Section | File | Function |
|---|---|---|
| Dashboard home | `components/Dashboard.tsx` + `dashboard/*` | Product grid, category grid, pagination |
| Product mgmt | `modals/ProductModal.tsx`, `ProductDetails.tsx` | CRUD with image selector |
| Category mgmt | `pages/CategoryManagement.tsx` + modals | CRUD + status toggles |
| Order mgmt | `pages/OrderManagement.tsx`, `OrderDetailModal` | Status updates, returns |
| Order analytics | `pages/OrderAnalytics.tsx` | Recharts |
| Analytics | `pages/Analytics.tsx`, `charts/RevenueChart.tsx` | Revenue charts |
| Customers | `pages/CustomerManagement.tsx`, `CustomerDetailModal` | View/manage users |
| Payments | `pages/PaymentManagement.tsx` | UPI verification queue, QR upload |
| Images | `pages/ImageManagement.tsx`, `ImageSelectorModal` | Upload/browse/delete |
| Bulk email | `pages/BulkEmailSender.tsx`, `services/emailService.ts` | SendGrid campaigns |
| Exports | `pages/ExportReports.tsx` | CSV/report downloads |
| Admin users | `pages/AdminManagement.tsx` | Create/deactivate admins (super-admin) |
| About Us | `pages/AboutUsManagement.tsx` | Content editor |
| Site config | `components/SiteConfigPanel.tsx` + `siteconfig/*` | **10 tabs:** Branding, Hero, Homepage, Navigation, Footer, Announcement, About Us, Contact Us, Product Pages, raw JSON (Monaco editor) |

Note: two login pages exist (`pages/AdminLogin.tsx` and `pages/LoginPage.tsx`) — one is likely dead code.

---

## 5. Findings — What Needs Further Development

### 5.1 🔴 CRITICAL: Unprotected admin write endpoints

`protectAdmin` middleware exists and works, but is **not applied** to these routes — anyone on the network can call them without any token:

| Route file | Exposed operations |
|---|---|
| `backend/src/routes/productRoutes.js` | POST create, PUT update, DELETE, PATCH status — no auth at all |
| `backend/src/routes/categoryRoutes.js` | Full CRUD, `POST /migrate`, `POST /fix-ids`, bulk status |
| `backend/src/routes/imageRoutes.js` | `POST /upload` (10 files), `DELETE /*` — arbitrary upload/delete |
| `backend/src/routes/siteConfigRoutes.js` | POST/PUT/DELETE config, backup/restore — file contains **10 literal `TODO: add authentication` comments** |

**Fix:** add `protectAdmin` to the write routes in each file (the middleware already exists — roughly one line per route file). This should be done **before any deployment**.

### 5.2 🟠 Reviews UI missing on storefront

The review backend is complete (7 endpoints: create, update, delete, helpful, report, can-review with verified-purchase check, my-reviews). But `ProductDetailPage.tsx` only renders a static star count from `product.rating` / `product.reviews`. Missing:
- Review list on product page
- "Write a review" form (gated by `GET /api/reviews/can-review/:productId`)
- Helpful / report buttons
- Rating aggregation display

Backend work: done. Frontend work: not started.

### 5.3 🟠 Incomplete JS→TS migration + dead code (frontend)

| Dead / duplicate file | Live counterpart | Notes |
|---|---|---|
| `src/main.jsx` | `src/main.tsx` | index.html loads `main.tsx` |
| `src/components/LoginModal.jsx` | `LoginModal.tsx` | |
| `src/services/dataService.js` | `dataService.ts` | |
| `src/backup/` (3 files) | — | Old AccountPage versions + old addressService |
| `src/pages/LoginPage.jsx`, `SignupPage.jsx` | — | Unrouted; auth moved to modals |
| `src/pages/BillingPage.tsx` | — | Not referenced in App.tsx routes |
| `src/pages/PrivacyPolicyPage.tsx`, `RefundPolicyPage.tsx`, `TermsConditionsPage.tsx` | `PoliciesPage.tsx` | Routes all point at PoliciesPage |
| adminfrontend: `pages/AdminLogin.tsx` or `pages/LoginPage.tsx` | one of the two | Only one is used |

Still plain JS: `authService.js`, `cartService.js`, `orderService.js`, `wishlistService.js`, `siteConfigService.js`, `hooks/useFavicon.js`, `hooks/useSiteConfig.js`.

### 5.4 🟠 Payments not production-ready

- Razorpay client code (order creation + HMAC signature verification) exists but keys are placeholders; the controller explicitly rejects placeholder keys.
- Default flow is the **dummy simulator** (`PAY_...`/`TXN_...` IDs).
- No Razorpay **webhook** handler — payment confirmation relies only on client-side verify call.
- Manual UPI flow (customer submits transaction ID → admin verifies) works but is inherently manual.
- **Currency inconsistency:** backend/Razorpay assumes INR (paise), parts of the frontend still display `$`. The project's own tracker lists "Dollar → INR" as an open task.

### 5.5 🟡 Stale documentation

`docs/02_Tasks_and_TODOs.md` marks these as *todo* although they are **already implemented**:
- Task 9 "Admin authentication" — done (`adminAuthController`, `Admin` model, `protectAdmin`, seed scripts, admin login page)
- Task 11 "SMTP & forgot-password flow" — done (SendGrid, forgotPassword/resetPassword endpoints, reset page, rate-limited)
- Task 12 "Admin dashboard panels" — done (site config editor, image manager, bulk email all exist)

README discrepancies:
- Claims "505 tests" — 4 Playwright spec files exist; backend has **no test script and no unit tests**
- Claims JWT 7-day expiry — actual `JWT_EXPIRES_IN=90d`
- References `npm run install:all` — **no root package.json exists**
- Documents default super-admin credentials (`superadmin` / `Admin@12345`) — must be rotated before production

### 5.6 🟡 Remaining genuinely-open tasks from the project tracker

- Dynamic "Shop Now" category routing in `FeatureSection.tsx` / `TwoBoxSection.tsx` (currently static links)
- Size→color variant disable logic in `ProductDetailPage.tsx` (needs variant data structure on Product)
- Search & Contact polish (search UI finalization, contact page social links from site config)

### 5.7 🟡 Missing infrastructure

- No root `package.json` / workspace tooling (npm workspaces or turborepo would simplify installs & scripts)
- No Docker / docker-compose
- No CI/CD (no GitHub Actions workflows)
- No backend unit tests at all
- No logging/monitoring setup for production
- `test-server.js` and `RESTORE_LOG.md` in backend root are leftovers

---

## 6. Recommended Priority Order

| # | Task | Effort | Impact |
|---|---|---|---|
| 1 | Protect admin write routes (products, categories, images, siteconfig) | ~15 min | 🔴 Security-critical |
| 2 | Currency consistency (₹ everywhere, single source of truth) | Small | Checkout correctness |
| 3 | Reviews UI on product detail page | Medium | Backend already done — high value |
| 4 | Frontend cleanup: delete dead files, finish TS migration | Small–Medium | Maintainability |
| 5 | Payment hardening: real keys, webhook endpoint, gate dummy flow behind env flag | Medium | Production readiness |
| 6 | Root workspace package.json + Docker + CI + backend tests | Medium–Large | DevOps foundation |
| 7 | Docs refresh (fix stale TODO tracker + README claims) | Small | Accuracy |
| 8 | Remaining UX tasks: dynamic Shop Now, variant logic, search polish | Small each | Feature completeness |

---

## 7. Quick Reference

```powershell
# Start everything
.\start-workspace.ps1

# Or individually
cd backend; npm run dev        # :5001
cd frontend; npm run dev       # :5177
cd adminfrontend; npm run dev  # :8091

# Seed
cd backend
npm run seed           # products
npm run seed:config    # site config

# E2E tests
cd frontend; npx playwright test
```

| Service | URL |
|---|---|
| Storefront | http://localhost:5177 |
| Admin | http://localhost:8091 |
| API health | http://localhost:5001/api/health |
| MongoDB | mongodb://localhost:28000/ecommerce |
