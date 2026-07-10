# 📘 NutriNuts — Master Reference

> **The single source of truth for this project.** Everything done, everything deployed, everything known — with links to every detailed document.

**Last updated:** July 7, 2026
**Maintainer:** srikrishnawebdeveloper@gmail.com
**Status:** 🟢 Live in production (with known CRITICAL issues — see §9)

---

## 1. Executive Summary

**NutriNuts** is a full-stack e-commerce platform for premium dry fruits & nuts, built as a **monorepo** of three applications sharing one MongoDB database. As of this document it is **deployed and running end-to-end** on free-tier cloud hosting, backed by MongoDB Atlas.

| Layer | What | Where it runs | Live URL |
|---|---|---|---|
| 🛍️ Storefront | Customer store (React + Vite + TS) | Vercel | **https://nutrinuts-store.vercel.app** |
| ⚙️ Admin | Admin dashboard (React + Vite + TS) | Vercel | **https://nutrinuts-admin.vercel.app** |
| 🚀 Backend | REST API (Express + Mongoose) | Render | **https://backend-ghv0.onrender.com** |
| 💾 Database | `ecommerce` DB | MongoDB Atlas | `cluster0.vqqmckk.mongodb.net` |

**Verified live** on July 7, 2026: all three services return `200`, the API reaches Atlas and returns product data, and CORS is configured for both Vercel domains.

> ⚠️ **Before real launch, read §9.** The audit found CRITICAL security/functional issues (unauthenticated admin write routes, a free-checkout endpoint, and a broken customer-login flow) that must be fixed. The platform *runs*, but is not yet safe for real customers or money.

---

## 2. What the Platform Does

### Customer experience (storefront)
Browse products with search & filters → product detail with image gallery, colors/sizes → cart → checkout → payment (dummy / COD / Razorpay / manual UPI) → order confirmation → order tracking. Plus wishlist, account/profile with addresses & order history, password reset, and content pages (About, Contact, FAQ, policies). Auth is modal-based. Home page content (hero, deals, testimonials, footer, announcements) is fully driven by the database via the admin's SiteConfig editor.

### Admin experience (dashboard)
Login-gated dashboard: product/category/order/customer management, order & revenue analytics (Recharts), payment management (UPI verification queue, QR upload), image manager, bulk email sender, export reports, admin-user management, About Us editor, and a 10-tab SiteConfig panel (branding, hero, homepage, navigation, footer, announcements, product pages, raw JSON editor via Monaco).

---

## 3. Architecture

```
┌─────────────────────────────────────────────────────────────────┐
│                        NUTRINUTS PLATFORM                        │
├─────────────────────────────────────────────────────────────────┤
│                                                                  │
│   nutrinuts-store.vercel.app      nutrinuts-admin.vercel.app     │
│   (Customer Storefront)           (Admin Dashboard)              │
│   React 19 · Vite · Tailwind      React 19 · Vite · Radix/Shadcn │
│          │                              │                        │
│          └──────────────┬───────────────┘                        │
│                         │  HTTPS / REST (VITE_API_BASE_URL)      │
│                         ▼                                        │
│              backend-ghv0.onrender.com                          │
│              Express 4 · Mongoose 8 · JWT · Helmet · CORS       │
│                         │                                        │
│                         ▼  Mongoose ODM                         │
│              MongoDB Atlas  (cluster0 · db: ecommerce)          │
│                                                                  │
│   Images: uploaded via /api/images (Multer) · served at /images │
│   Email: SendGrid   ·   Payments: Razorpay / COD / dummy / UPI  │
└─────────────────────────────────────────────────────────────────┘
```

### Tech stack

| Area | Technology |
|---|---|
| Frontend (both apps) | React 19, Vite, TypeScript, Tailwind CSS, React Router 7 (store), Recharts + Radix/Shadcn + Monaco (admin) |
| Backend | Node.js, Express 4, Mongoose 8, JWT (`jsonwebtoken`), bcryptjs, Helmet, `express-rate-limit`, Multer, `express-validator` |
| Database | MongoDB (Atlas in prod; local `:28000`/`:27017` in dev) |
| Email | SendGrid (`@sendgrid/mail`) |
| Payments | Razorpay SDK + dummy simulator + COD + manual UPI verification |
| Hosting | Vercel (static frontends), Render (Node web service), MongoDB Atlas |
| Tests | Playwright E2E (storefront) — 4 spec files |

---

## 4. Live Deployment — Full Detail

### 4.1 Services

| Service | Platform | Repo | Notes |
|---|---|---|---|
| `backend` | Render (Singapore, free) | [retardsgc/backend](https://github.com/retardsgc/backend) | Web service, `srv-d96i8v8js32c73cevspg`, health check `/api/health`, auto-deploy on `main` |
| `nutrinuts-store` | Vercel (team `retretardsgc`) | [retardsgc/frontend](https://github.com/retardsgc/frontend) | Static Vite build, `prj_qDm5…` |
| `nutrinuts-admin` | Vercel (team `retretardsgc`) | [retardsgc/admin](https://github.com/retardsgc/admin) | Static Vite build, `prj_8RYq…` |

> **Free-tier note:** the Render backend sleeps after ~15 min idle; the first request after idle takes ~30–60 s to wake. Normal — refresh once.

### 4.2 Backend environment variables (set on Render)

| Var | Value / note |
|---|---|
| `DATABASE` | MongoDB Atlas URI (`…cluster0.vqqmckk.mongodb.net/ecommerce…`) |
| `JWT_SECRET` | Securely generated (not the placeholder) |
| `JWT_EXPIRES_IN` | `90d` |
| `JWT_COOKIE_EXPIRES_IN` | `90` |
| `NODE_ENV` | `production` |
| `FRONTEND_URL` | `https://nutrinuts-store.vercel.app` |
| `ALLOWED_ORIGINS` | both Vercel domains + localhost dev ports |
| `SENDGRID_API_KEY` | ⛔ **placeholder** — emails disabled until set |
| `RAZORPAY_KEY_ID` / `_SECRET` | ⛔ **placeholder** — Razorpay card payments disabled (COD & UPI still work) |

### 4.3 Frontend environment (set on both Vercel projects)

| Var | Value |
|---|---|
| `VITE_API_BASE_URL` | `https://backend-ghv0.onrender.com/api` |

Both apps' built bundles were verified to embed this backend URL.

### 4.4 A fixed deployment gotcha (recorded for future deploys)
The committed `frontend/vercel.json` and `adminfrontend/vercel.json` hardcoded an **old, dead backend URL** (`ecommerce-monorepo-kzb8.onrender.com`) as a build-time env var, which silently overrode the correct project setting. The first Vercel builds shipped pointing at the wrong backend. **Fixed** — both files now point at `backend-ghv0`, redeployed, and verified. ⚠️ The tracked `frontend/.env.production` / `adminfrontend/.env.production` files still contain the dead URL (see audit finding **C-7**) — reconcile or gitignore them.

---

## 5. Repository Layout

This is a **monorepo** (`EcommerceMonorepo`) with three app folders. For deployment, each folder was also **split into its own standalone GitHub repo** so Render/Vercel can build them independently.

```
EcommerceMonorepo/
├── backend/          → Express API        → github.com/retardsgc/backend
├── frontend/         → Customer store     → github.com/retardsgc/frontend
├── adminfrontend/    → Admin dashboard    → github.com/retardsgc/admin
├── images/           → shared image assets (served by backend)
├── docs/             → all documentation (this file lives here)
└── render.yaml, vercel.json, start-workspace.ps1, …
```

- **Monorepo remote:** `github.com/srikrishnadeveloper/EcommerceMonorepo` (branches `main`, `dev`)
- **Split repos** (account `retardsgc`, public): created this session via `git archive` of `origin/main` (respecting `.gitignore` — no `node_modules`/secrets), one clean initial commit each.

Detailed setup history: [MONOREPO_SETUP.md](../MONOREPO_SETUP.md) · [Atlas_Migration_Summary.md](../Atlas_Migration_Summary.md)

---

## 6. What Was Done This Session (Chronological)

1. **Full codebase exploration** — mapped all three apps, 11 models, 21 route files / 22 controllers, ~30 backend scripts, and the storefront/admin component trees. → [CODEBASE_AUDIT.md](CODEBASE_AUDIT.md)
2. **Pulled latest** from the monorepo remote and fast-forwarded local `main`/`dev`.
3. **Created three public GitHub repos** (`frontend`, `backend`, `admin`) under `retardsgc`, split cleanly from `origin/main`.
4. **Deployed the whole stack:** backend already on Render; deployed both frontends to Vercel, wired `VITE_API_BASE_URL`, set Render env (JWT/CORS/FRONTEND_URL), enabled the health check.
5. **Fixed the stale-backend-URL bug** in both `vercel.json` files and redeployed; verified bundles hit the right backend.
6. **Connected MongoDB Atlas** — set `DATABASE` on Render, redeployed, verified the API reads live product/siteconfig/admin data.
7. **Updated local env** (`backend/config.env` → Atlas; refreshed the root token stash) — kept production overrides on Render rather than the file's placeholders.
8. **Ran a multi-agent swarm audit** (5 OpenCode auditor agents → dozens of subagents) plus an independent orchestrator pass, producing the three audit documents below.

---

## 7. The Audit (this session's deep review)

A **two-tier agent swarm** (5 specialist auditors, each fanning out into 8–10 subagents) plus the orchestrator's own verified pass reviewed ~280 source files. Results:

| Document | What it covers | Volume |
|---|---|---|
| 🧠 [audit/01_LOGIC_AND_INTEGRATION_FLAWS.md](audit/01_LOGIC_AND_INTEGRATION_FLAWS.md) | Correctness, security, data-integrity, cross-app integration flaws — ranked CRITICAL→LOW with `file:line`, failure scenarios, fixes | ~53 findings |
| 🎨 [audit/02_UI_IMPROVEMENTS.md](audit/02_UI_IMPROVEMENTS.md) | Improvement-only UI polish (spacing, alignment, consistency, a11y) for storefront + admin — no feature removal | ~111 items |
| 🔬 [audit/03_METHODOLOGY.md](audit/03_METHODOLOGY.md) | How the swarm was run, the audit rules, verification process, honest execution log | — |
| 📄 [audit-integration-findings.md](audit-integration-findings.md) | Raw unabridged 59-finding integration report (source backing doc 01) | 59 findings |

Several findings were reached **independently by 2–3 agents plus the orchestrator** (unprotected admin routes, unwired auth modals, eternal admin tokens, missing Product `tags` field) — high confidence.

---

## 8. Complete Documentation Index

### 🆕 This session
- **[00_MASTER_REFERENCE.md](00_MASTER_REFERENCE.md)** — this file
- [CODEBASE_AUDIT.md](CODEBASE_AUDIT.md) — codebase inventory & gap analysis
- [audit/01_LOGIC_AND_INTEGRATION_FLAWS.md](audit/01_LOGIC_AND_INTEGRATION_FLAWS.md)
- [audit/02_UI_IMPROVEMENTS.md](audit/02_UI_IMPROVEMENTS.md)
- [audit/03_METHODOLOGY.md](audit/03_METHODOLOGY.md)
- [audit-integration-findings.md](audit-integration-findings.md)

### Pre-existing project docs
- [01_Project_Overview.md](01_Project_Overview.md) · [02_Tasks_and_TODOs.md](02_Tasks_and_TODOs.md) · [03_Admin_Auth_Guide.md](03_Admin_Auth_Guide.md) · [04_Email_Implementation.md](04_Email_Implementation.md) · [05_Knowledge_Base.md](05_Knowledge_Base.md) · [06_Testing_Guide.md](06_Testing_Guide.md)
- [ARCHITECTURE.md](ARCHITECTURE.md) · [API_REFERENCE.md](API_REFERENCE.md) · [DEPLOYMENT.md](DEPLOYMENT.md) · [QUICK_REFERENCE.md](QUICK_REFERENCE.md) · [STYLE_GUIDE.md](STYLE_GUIDE.md)

### Root-level docs
- [README.md](../README.md) · [MONOREPO_SETUP.md](../MONOREPO_SETUP.md) · [Atlas_Migration_Summary.md](../Atlas_Migration_Summary.md) · [VERCEL_DEPLOYMENT.md](../VERCEL_DEPLOYMENT.md) · [VERCEL_QUICK_START.md](../VERCEL_QUICK_START.md) · [ADMIN_DEPLOYMENT_FIX.md](../ADMIN_DEPLOYMENT_FIX.md) · [CLAUDE.md](../CLAUDE.md)

> ⚠️ Some pre-existing docs are **stale** (audit finding M/L level): `02_Tasks_and_TODOs.md` marks admin-auth/forgot-password/dashboard as "todo" though they're built; the README claims "505 tests" (only 4 spec files exist) and a 7-day JWT (actual `90d`). Treat this master file + the audit docs as authoritative where they conflict.

---

## 9. Known Critical Issues (fix before real launch)

From [audit/01](audit/01_LOGIC_AND_INTEGRATION_FLAWS.md) — the platform is **live but not launch-safe** until these are addressed:

| # | Issue | Impact |
|---|---|---|
| C-3 | **Product/category/siteconfig/aboutus write routes have zero auth** | Anyone can create/delete products or rewrite the whole site. `protectAdmin` already exists — ~1 line per route file. |
| C-1 | **Dummy `/api/payments/process` marks orders paid for free** | A logged-in user can get goods without paying. Gate behind an env flag. |
| C-2 | **Payment endpoints don't scope orders to the user (IDOR)** | User B can read/mutate user A's orders. |
| C-4/C-5 | **Customer login/registration modal never opens; logout doesn't log out** | Storefront has no working customer auth via the intended UI. |
| C-9 | **Cart deletes/updates the wrong variant** | Removing one variant removes all variants of a product. |
| H-1 | **Admin JWT never expires + shares the customer secret** | Leaked admin token valid forever. |

**Also placeholder-blocked:** SendGrid (emails) and Razorpay (card payments) — set real keys to enable.

---

## 10. Security & Credentials — Action Required

Secrets were pasted in plaintext during setup and should be **rotated**:

- [ ] **MongoDB Atlas** — rotate the `u4278026_db_user` password; update `DATABASE` on Render afterward.
- [ ] **Render / Vercel / GitHub tokens** — regenerate (they sat in the root `.env` and chat).
- [ ] **Super-admin password** — change `superadmin` / `Admin@12345` (it's documented in the public README).
- [ ] **Separate `ADMIN_JWT_SECRET`** and add token expiry (audit H-1).
- [ ] Stop tracking `.env.production` / `config.env` if not already gitignored (`config.env` is; `.env.production` is not — audit C-7).
- [ ] Shut down the **old backend** `ecommerce-monorepo-kzb8.onrender.com` (a separate earlier deployment still running) to avoid confusion.

---

## 11. Operations Runbook

### Run locally
```powershell
# from repo root
.\start-workspace.ps1                      # starts all three
# or individually:
cd backend;       npm install; npm run dev  # :5001  (reads backend/config.env)
cd frontend;      npm install; npm run dev  # :5177
cd adminfrontend; npm install; npm run dev  # :8091
```

### Seed data
```powershell
cd backend
npm run seed            # products
npm run seed:config     # site config
# ⚠️ audit L-6: several seed scripts point at localhost:27017 — verify the target DB first
```

### Deploy
- **Backend:** push to `main` on `retardsgc/backend` → Render auto-deploys. Or trigger via Render dashboard / API.
- **Frontends:** push to `main` on `retardsgc/frontend` / `retardsgc/admin` → Vercel auto-deploys. Env: `VITE_API_BASE_URL`.
- **Config source of truth:** align `render.yaml`, both `vercel.json`, and CI on **one** backend URL and the var name **`VITE_API_BASE_URL`** (audit C-7, C-8).

### Health checks
```
GET https://backend-ghv0.onrender.com/api/health      → {"success":true,"message":"OK"}
GET https://backend-ghv0.onrender.com/api/products    → live product data (proves Atlas)
```

### Admin login
`https://nutrinuts-admin.vercel.app` → `superadmin` / `Admin@12345` (change it — §10).

---

## 12. Recommended Roadmap

1. **Security lockdown** — audit C-3 (route auth), C-1/C-2 (payments), H-1 (admin tokens), rotate all secrets (§10).
2. **Restore customer auth** — wire the login/register modals + real logout + route guards (C-4/C-5, H-5).
3. **Deploy-config hygiene** — one backend URL, `VITE_API_BASE_URL` everywhere, gitignore env files (C-7/C-8).
4. **Cart & checkout correctness** — variant matching (C-9), guest→account merge (H-4), authenticated checkout (H-6), stock enforcement (H-15).
5. **Enable services** — real SendGrid + Razorpay keys.
6. **Data model fixes** — Product `tags`/`featured` (H-8), order status enum (H-9), wire the validators (H-2).
7. **UI polish** — work through [audit/02](audit/02_UI_IMPROVEMENTS.md), starting with the cross-cutting design-token section.
8. **Housekeeping** — refresh stale docs, remove dead code, add backend tests + CI, reconcile seed scripts.

---

*This master reference consolidates the full state of the project as of July 7, 2026. For any topic, follow the linked document. Where documents conflict, this file and the `audit/` docs are authoritative.*
