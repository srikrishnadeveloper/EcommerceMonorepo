# Store Recovery Runbook

**Status as of 2026-12-23: the Render backends are OWNER-SUSPENDED (503 everywhere) — unsuspend in the Render dashboard to bring the store back.** Production topology:

- Storefront: `nutrinuts-store-tan.vercel.app` (Vercel, team account)
- Admin panel: `nutrinuts-admin-hub.vercel.app` (Vercel, team account)

WARNING: the bare domains `nutrinuts-store.vercel.app` / `nutrinuts-admin.vercel.app`
are frozen pre-team deployments on the owner's personal Vercel account — they serve
weeks-old code and must never be treated as production. If they ever look "more current"
than the team domains, the team deployment is the one that is behind, not vice versa.
- Backend: **`backend-ghv0.onrender.com`** (Render) — the live service
- Database: MongoDB Atlas (unaffected by Render issues)

The older backend `ecommerce-monorepo-kzb8.onrender.com` is **suspended and abandoned** — do not un-suspend it; nothing references it anymore. The `ecommerce-backend.onrender.com` hostname serves an unrelated application and is also unused.

## Known issue: backend deploy freshness (check first)

`backend-ghv0` may not auto-deploy from `main` — as of 2026-12-17 it was running weeks-old code (coupon endpoints missing). If the storefront is up but newer features (coupons, guest tracking) misbehave:

1. Log in to [dashboard.render.com](https://dashboard.render.com) → open the `backend-ghv0` service.
2. **Manual Deploy → Deploy latest commit** (or enable auto-deploy in Settings → Build & Deploy).
3. Verify: `curl -X POST https://backend-ghv0.onrender.com/api/coupons/validate -H 'Content-Type: application/json' -d '{"code":"X","subtotal":100}'` should return a JSON `success:false` validation response — **not** the bare `{"status":"fail"}` 404 shape.

## If the store is down (APIs 503, products don't load)

Almost always the Render free tier:

1. **Cold start** — first hit after idle takes 30–60s. The storefront now explains this to visitors; just retry.
2. **Monthly free hours exhausted** — service suspends until the month resets or the plan upgrades. Render dashboard shows this clearly; upgrading is the only immediate fix.
3. Verify with: `curl https://backend-ghv0.onrender.com/api/health` — should return `{"success":true,"message":"OK"}`.

## If the service was deleted (not just suspended)

The repo is a Render Blueprint — redeploy from scratch:

1. Render dashboard → **New +** → **Blueprint** → select the `EcommerceMonorepo` repo.
2. Fill in env vars marked `sync: false` in `render.yaml` when prompted — at minimum `DATABASE` (MongoDB Atlas connection string).
3. If the new service gets a different hostname, update it in `frontend/vercel.json` + `adminfrontend/vercel.json` (rewrites, CSP connect-src, build env) — all backend references live in those two files — and redeploy both frontends.
4. The MongoDB data is unaffected — it's in Atlas, not Render.

## Important operational notes

- **Admin action needed — brand alt text:** the production brand config carries the scaffold's `Ecomus Logo` as the logo alt string (it exists nowhere in the repo — it is database content from the original template setup). Screen readers hear it on every page. Fix in the admin dashboard brand settings: set the logo alt to `NutriNuts`. Since commit `2306cd3` the navbar link carries an explicit aria-label so assistive users are already protected, but the underlying data should still be corrected — the alt also surfaces if the image fails to load.
- Customer tokens expire in **7 days** (not 90) — intentional hardening, matches `render.yaml`.
- `NODE_ENV` must stay `production` on Render: the backend refuses demo mode and picks strict CORS/CSP based on it.
- Never commit `.env` — the blueprint marks secrets `sync: false` deliberately.
- Vercel git integration for the storefront projects is currently disconnected (deploys must be triggered via the Vercel dashboard or API). Reconnecting is a dashboard-only action: Project Settings → Git → Connect.
- Product social-sharing meta is injected client-side (rendering crawlers like Google see correct product cards). For non-rendering crawlers — WhatsApp, Telegram, Slack link expansion — `frontend/api/product-og.js` is a **Vercel serverless function** that renders correct product og/twitter meta server-side: `frontend/vercel.json` rewrites bot user-agents on `/product/:id` to it (schema-validated against `openapi.vercel.sh/vercel.json`; first-match-in-order routing means it does not recurse into the `/api/*` backend proxy). Because the function deploys WITH the frontend and reads the public product API, this path has **no dependency on the Render catch-up deploy** — it goes live with the next frontend deployment. The backend route `GET /og-product/:id` remains available as an alternative implementation (useful if the frontend ever moves off Vercel); if it is preferred instead, point the rewrite's destination at `https://backend-ghv0.onrender.com/og-product/:id` — but only after the backend catch-up deploy is live, since crawler requests hitting a nonexistent route are worse than the generic card.

## Production backend staleness recovery (verified 2026-12-22)

**Symptom probe**: `curl https://backend-ghv0.onrender.com/api/health` returns only `{"success","message"}` — missing `uptimeSeconds`/`version` fields added 2026-12-16. That means production serves a pre-Dec-16 revision. As of 2026-12-22 the gap was **198 backend-touching commits** (coupon hardening, inventory reconciliation, back-in-stock, order correctness, sitemap routes).

**Why auto-deploy doesn't fire**: production evidence implies either the existing service's auto-deploy setting is off or the GitHub/Blueprint integration is disconnected. Render's current field is `autoDeployTrigger: commit`; the older `autoDeploy` field is deprecated. Omitting the field means new services default to commit auto-deploy while existing services retain their current setting, but an explicitly connected Blueprint can apply changed configuration when the blueprint file itself changes. The GitHub Actions deploy jobs need `RENDER_API_KEY` + `RENDER_BACKEND_SERVICE_ID` secrets that are not configured (and Actions are additionally billing-disabled).

**Recovery — pick one**:
1. Fastest (one-time): Render dashboard → backend-ghv0 → "Manual Deploy" → "Deploy latest commit".
2. Permanent: service Settings → Build & Deploy → enable **Auto-Deploy** for `main`.
3. If the Blueprint integration is still connected, pushing a `render.yaml` correction can trigger a Blueprint sync and re-apply `autoDeployTrigger: commit`; verify through `/api/health` rather than assuming the sync happened.
4. CI path: create a Render API key, add GitHub secrets `RENDER_API_KEY` + `RENDER_BACKEND_SERVICE_ID` (and re-enable Actions billing).

**After any catch-up deploy**: verify `curl .../api/health` shows `uptimeSeconds`, then run the data repair scripts once against production (`backfill-user-timestamps.js`, `repair-category-denormalization.js` — see the deployment section above).

## Disaster recovery: restoring from a nightly backup artifact

The nightly backup workflow stores AES-256-encrypted database exports as GitHub
Actions artifacts (30-day retention). Round-trip verified 2026-12-23: export →
encrypt → decrypt → restore reproduces every collection digit-exact, credential
material is scrubbed, and the restore refuses to merge into a non-empty database.

If the production database is ever lost or corrupted:

1. Download the most recent `mongo-backup-*` artifact from the repo's
   Actions → Database backup → successful run page (the artifact is a single
   `backup-YYYYMMDD.tar.gz.enc` file).
2. Decrypt and unpack locally:
   ```bash
   openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 \
     -pass pass:"<BACKUP_ENCRYPTION_KEY secret value>" \
     -in backup-YYYYMMDD.tar.gz.enc | tar xzf - -C ./restore-dir
   ```
   You should see one JSON per collection plus `manifest.json`.
3. Restore into a FRESH empty Atlas database (create a new cluster or database —
   the script refuses non-empty targets on purpose; merge only with explicit
   `--force` after you understand why):
   ```bash
   cd backend
   DATABASE=mongodb+srv://<fresh-empty-database-uri> node scripts/restore-mongo.js ./restore-dir
   ```
   The script validates restored counts against the manifest and reports
   per-collection numbers — verify they match before proceeding.
4. Point the backend at the restored database (Render env `DATABASE`) and
   redeploy/restart the service.
5. Known restore consequences, by design:
   - **All users must reset passwords** — password hashes are deliberately
     scrubbed from backups (backups are not a credential-transport mechanism).
     Communicate this before announcing the store is back.
   - **Admin accounts likewise** — recreate the first admin via the seed script
     or a fresh signup promoted manually in the database.
   - Guest-order access tokens are dead; customers use order-recovery by email.
   - Sessions/JWTs survive only if `JWT_SECRET` is unchanged.
6. Verify with `backend/scripts/verify-production-deploy.js` and a manual
   test order before reopening.

Time estimate: 30–60 minutes once the artifact is downloaded. The steps above
were exercised end-to-end against a copy of the real data shape on 2026-12-23.

## Post-reactivation data repairs (added 2026-12-23 — run once, in order)

The December correction campaign fixed the *code* paths that corrupt data, but production data predating the fixes may carry the corruption itself. Each script is detection-first and safe to re-run. Run them against the production Atlas database (the same `DATABASE` connection string Render uses) after the backend is back:

```bash
cd backend
DATABASE="<production atlas uri>" node scripts/reconcile-inventory.js
DATABASE="<production atlas uri>" node scripts/repair-category-denormalization.js
DATABASE="<production atlas uri>" node scripts/backfill-user-timestamps.js
DATABASE="<production atlas uri>" node scripts/rebuild-customer-analytics.js
```

1. **reconcile-inventory.js** — recomputes `reservedQuantity` truth from actual order reservations; drift predates the atomicity fixes or comes from manual edits. Detect-then-fix. Rehearsed 2026-12-23 against controlled drift: detection and `--fix` correction verified exact. If it reports the ANOMALY class ("cancelled but still claims inventoryReserved"), `--fix` deliberately does not touch it — the flag is ambiguous evidence (release may or may not have happened). First read the drift report: if counters show zero drift, the flag alone is a lie and can be cleared manually (`db.orders.updateOne({_id: …}, {$set: {inventoryReserved: false}})`); if drift IS present, correct counters with `--fix` first, then clear the flag.
2. **repair-category-denormalization.js** — products carry a denormalized `category` display string beside the canonical `categoryId`; rewrites drifted rows.
3. **backfill-user-timestamps.js** — users created before the schema carried timestamps silently count as zero new customers in analytics; ObjectIds encode their creation second, so the backfill is exact.
4. **rebuild-customer-analytics.js** — recomputes every customer's money metrics and segments from order truth. Before 2026-12-24 totalSpent counted unpaid orders, so high_value/vip segments may include customers who never paid; marketing decisions read those segments. Rehearsed 2026-12-24 end-to-end. Detection-first and safe to re-run.

Also verify post-reactivation with `node scripts/verify-production-deploy.js` (proves the deployed lineage through `/api/health` — the health endpoint exposes `commit` from `RENDER_GIT_COMMIT`) and the full-stack proof `/home/ubuntu/post-recovery-validation.py` (or its repo copy if moved).

## December 2026 correctness campaign — what lands on the next backend deploy

Since the production backend last deployed, main has gained: the money-safety program (atomic inventory effects everywhere, oversell-proof checkout), UPI verification honesty end-to-end (customer rejection visibility + resubmission), account deletion + data-portability (DPDP), transactional-email honesty, marketing audience truth, coupon engine, guest-order recovery, order-reference case consistency, crash telemetry, and ~40 regression-pinned smaller corrections. All of it rides the redeploy — nothing requires action beyond the data repairs above.
