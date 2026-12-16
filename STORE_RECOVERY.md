# Store Recovery Runbook

**Status as of 2026-12-16: the production backend `ecommerce-monorepo-kzb8.onrender.com` is suspended on Render. The storefront loads but every API call (products, checkout, coupons) returns 503 — the store cannot sell until this is fixed. Only the Render account owner can do this.**

## Un-suspend the backend (5 minutes)

1. Log in to [dashboard.render.com](https://dashboard.render.com).
2. Find the suspended service (it will be marked **Suspended**). If you have multiple services, the correct one is the web service backing `ecommerce-monorepo-kzb8.onrender.com` (name `ecommerce-backend` per `render.yaml`).
3. Common causes, in order:
   - **Free-tier monthly hours exhausted** — upgrade the plan or wait for the monthly reset. The store being down mid-month almost always means this or billing.
   - **Billing/payment method issue** — update the card in Billing settings; services resume automatically.
   - **Manual suspension** — click **Resume** / **Unsuspend** on the service page.
4. Verify recovery: `curl https://ecommerce-monorepo-kzb8.onrender.com/api/health` should return JSON, and the storefront product grid should populate within a minute.

## If the service was deleted (not just suspended)

The repo is a Render Blueprint — redeploy from scratch:

1. Render dashboard → **New +** → **Blueprint** → select the `EcommerceMonorepo` repo.
2. Fill in env vars marked `sync: false` in `render.yaml` when prompted — at minimum `DATABASE` (MongoDB Atlas connection string). Everything else has defaults or auto-generates.
3. If the new service gets a different hostname, update the `VITE_API_BASE` references in the Vercel frontend projects (storefront + admin) and redeploy them.
4. The MongoDB data is unaffected — it's in Atlas, not Render.

## Important operational notes

- Customer tokens now expire in **7 days** (not 90) — intentional hardening, matches `render.yaml`.
- `NODE_ENV` must stay `production` on Render: the backend refuses demo mode and picks strict CORS/CSP based on it.
- Never commit `.env` — the blueprint marks secrets `sync: false` deliberately.
