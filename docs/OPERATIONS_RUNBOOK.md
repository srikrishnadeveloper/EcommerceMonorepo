# NutriNuts Operations Runbook

How to run the store day-to-day. Written 2026-12-17 from a full read of the
backend — these are the behaviors the code actually implements, not intentions.


## Vercel deploy quota — how it actually works here

The Vercel team is on the free Hobby-class plan: **100 deployments per rolling 24h across ALL projects**. Slots free continuously (2-4/hour) and are consumed in seconds by whichever build is in flight. Consequences baked into the setup:

- Both `nutrinuts-store` and `nutrinuts-admin-hub` have a **path-filtered ignore-build command** (project settings): backend-only pushes no longer burn frontend deploy slots. Store builds when `frontend/` or the shared static `images/` directory changes (the storefront Vite `publicDir` is `../images`, so image-only evidence corrections are frontend deployment inputs); admin builds only when `adminfrontend/` changes. Do not remove these — they are the difference between deploys flowing and the account freezing daily. The working storefront command shape is `if [ -z "$VERCEL_GIT_PREVIOUS_SHA" ]; then exit 1; fi; [ -d frontend ] && P=frontend/ || P=.; if [ "$P" = "frontend/" ]; then I=images/; else I=../images/; fi; git diff --quiet "$VERCEL_GIT_PREVIOUS_SHA" HEAD -- "$P" "$I" 2>/dev/null && exit 0 || exit 1` — the cwd-detection matters because a naive `-- frontend/` pathspec silently matches NOTHING when the step runs inside the project root directory, and `$VERCEL_GIT_PREVIOUS_SHA` matters because a `HEAD^` diff can strand frontend changes behind later backend-only commits (corrected 2026-12-22 after exactly that failure).
- Never force `CDN-Cache-Control`, `Vercel-CDN-Cache-Control`, or cache tags onto external rewrites in `vercel.json`. Production validation on 2026-12-22 caught an upstream image `503` being served as `x-vercel-cache: HIT` under the forced long-lived image policy. `x-vercel-enable-rewrite-caching` is safe to keep, but duration/tag policy must come from backend responses that know status/auth context: successful images use long immutable caching, while anonymous catalog APIs use the short `catalog-api` policy and admin-expanded responses suppress it.
- Failed/blocked deploys never retry by themselves. To redeploy the store to latest main, create a deployment from any READY base with `withLatestCommit` (Vercel API) the moment quota allows.
- The `Deploy Admin to Vercel` step in deploy.yml is a **no-op** (VERCEL_TOKEN is not configured) — all Vercel deploys come from git integration. If you ever set VERCEL_TOKEN, first delete or fix that step or it doubles quota burn.

## Disaster-recovery backups

Atlas M0 (free tier) has **no automated backups** — without this pipeline one bad write loses every order. `.github/workflows/backup.yml` exports the critical collections (including durable Mongo-backed catalog images) nightly (midnight IST), encrypts them with AES-256, and stores them as a 30-day artifact. Passwords, password-confirmation residue, OTP/reset material, access-token hashes, and credential-shaped nested keys are scrubbed recursively at export time.

**To enable (one-time):** repo Settings → Secrets → Actions:
- `BACKUP_DATABASE_URI` — the production MongoDB connection string (same one Render uses)
- `BACKUP_ENCRYPTION_KEY` — any long random passphrase; store it somewhere safe offline too

**To restore:** download the latest artifact (Actions → Database backup → pick a run), decrypt, then use the strict restore script:
```
openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass pass:"<key>" -in backup-YYYYMMDD.tar.gz.enc | tar xzf -
cd backend
DATABASE=<target mongo uri> node scripts/restore-mongo.js <extracted backup dir>
```
The exports are EJSON (`format: ejson-v1` in `manifest.json`) — ObjectIds and Dates revive exactly. `restore-mongo.js` refuses to write into a non-empty database unless `--force` is passed (restore-into-live is how disasters get worse) and cross-checks inserted counts against the manifest. The round-trip was verified byte-exact on 2026-12-18. Verify `manifest.json` collection counts look sane before trusting a backup.

**Verifying backups are actually running:** the workflow skips cleanly when the secrets are missing — check any run's summary page for the `BACKUPS NOT RUNNING` banner. If there is no banner and an artifact named `mongo-backup-*` is attached, backups are real. (Before 2026-12-19 the skip was silent — weeks of green runs backed up nothing.)

## The money loop

### Manual UPI orders (the normal path)
1. Customer places order → inventory is **reserved** immediately (stockQuantity
   untouched, reservedQuantity up) and you get an **owner notification email**.
2. Customer pays your UPI and submits the transaction id → order flips to
   `pending_verification`. **The auto-cancel sweeper never touches these** —
   a verified payment waiting on you is safe forever.
3. You verify in the admin panel (Orders → the row → verify): payment captured,
   inventory consumed, order goes `processing`, customer is emailed.
4. **Manual UPI is capped at ₹2,000 per order server-side** — bigger orders
   must use Razorpay or COD. This is deliberate fraud containment.

### If the customer never pays
After the reservation window (default 2 h) the sweeper cancels the order,
releases the stock, and — since 2026-12-17 — **emails the customer** that
nothing was charged and how to re-order.

### Razorpay orders
Verified by HMAC signature server-side, amount cross-checked against the
order. The checkout payment-initiation is idempotent — a double-clicked pay
button cannot create two payments. If a payment completes while an order is
being cancelled, the cancellation loses the race atomically (money wins, you
refund manually if needed).

## Weekly checklist

- **Orders needing reconciliation**: rows in admin Orders with the red badge —
  money captured but the order couldn't be fulfilled. These need a manual
  refund or manual fulfillment; nothing automatic will fix them.
- **Reviews awaiting moderation**: unverified-purchase reviews never publish
  directly (anti-abuse gate, since 2026-12-17) — they wait in the moderation
  queue. Verified-purchase reviews publish instantly.
- **Return requests**: you get an owner email per request; the customer gets
  emailed when you approve/reject. Approving a return **restocks inventory**
  automatically. The return window does not renew when an order is edited.

## Automation you never need to trigger

| System | What it does |
|---|---|
| Inventory sweeper | Cancels unpaid orders after the reservation window; never touches `pending_verification` |
| Image reconciliation | At boot, refreshes Mongo image copies from the repo's optimized files |
| Image compression migration | At boot, recompresses oversized stored PNG/JPEGs to webp in the background |
| Rate limiting | Login 10/h per IP, orders/payment limited — all keyed correctly per shopper even behind the Vercel proxy |
| Back-in-stock emails | One-shot restock notifications fire automatically on release/restore/admin-restock. **Limitation: signups are product-level** — a shopper waiting on the 250g pack may be notified when the 1kg pack restocks if inventory is variant-split. Treat counts as demand signal, not exact variant demand. |
| Price-drop emails | Lowering a price in admin emails verified wishlisters automatically — **30-day cooldown per shopper per product**, so price corrections can't spam. Shoppers stop alerts by removing the item from their wishlist. |
| Abandoned-cart recovery | An hourly sweeper emails verified users whose cart sat idle for 24–96 hours — at most **one nudge per week per shopper**, and never to anyone who ordered in the last 24h. The cooldown records before the send, so an SMTP outage can't re-nudge hourly. No admin action exists or is needed. |
| Review requests | An hourly sweeper emails customers once per order, 3–10 days after delivery, asking for reviews of the products they haven't reviewed yet. Exactly one per order, ever — no unsubscribe mechanism needed because there is no second email. |
| Self-service cancellation | Shoppers cancel unpaid pending orders themselves from the tracking page — guests use their email-link token, no support email needed. Paid orders are NOT self-cancellable (refunds stay manual). Both paths email a confirmation. |

## Things that will silently break if env vars are missing

The server now prints `STARTUP WARNING` lines in the Render boot log naming
exactly which integration is dead — check there first when something is off:

- `SENDGRID_API_KEY` missing → **every email silently no-ops** (order
  confirmations, owner notifications, cancellations). The store looks fine
  but nobody hears anything. Lifecycle scans (back-in-stock, abandoned-cart,
  price-drop, review-requests, campaigns) pre-flight the config since
  2026-12-20: they skip honestly and consume nothing while unconfigured, so
  pending notifications flow the first scan after the key is set — no backlog
  is ever burned.
- Razorpay keys missing → online payments disappear, manual UPI/COD only.
- `STOREFRONT_URL`/`FRONTEND_URL` wrong → customer email links point at the
  wrong origin, and the dynamic sitemap inherits that same canonical storefront
  origin. `STOREFRONT_ORIGIN` is accepted only as a legacy alias. Must be
  `https://nutrinuts-store-tan.vercel.app`.

## After any backend redeploy — growth automation + customer analytics

The 2026-12-19 wave revived machinery that was silently dead in production for
its entire lifetime (price-drop alerts, abandoned-cart recovery) and customer
analytics that counted zero new customers (users had no createdAt). After the
NEXT redeploy lands these fixes, do exactly these things:

0. **Verify the redeploy actually landed (read-only, safe to run any time):**
   ```
   node scripts/verify-production-deploy.js
   ```
   Exit code 0 means production is verifiably running the current lineage
   (health build-identity, sitemap origin, payment-verification validation,
   review slug resolution). If the first check fails, the redeploy never
   landed and nothing below matters yet.

1. **Backfill user timestamps (one time):**
   ```
   DATABASE="<production mongo uri>" node scripts/backfill-user-timestamps.js
   ```
   ObjectIds embed their creation second, so this is exact, not approximate.
   Expect it to report most existing users backfilled; new registrations stamp
   themselves from then on.

1.5 **Confirm transactional email is configured (one time, 2 minutes):**
   The backend honestly reports email failures instead of pretending sends
   succeeded — which means a missing SENDGRID_API_KEY renders every order
   confirmation, owner notification, and growth-automation email silently
   unsent while everything looks green. In the Render service env confirm
   SENDGRID_API_KEY + EMAIL_FROM are set; then place one small test order
   (or trigger a password reset) and confirm the email actually arrives.

1.6 **Rewrite image paths to webp (one time, required after the 2026-12-20
   image-format migration):**
   ```
   DATABASE="<production mongo uri>" node scripts/migrate-image-paths-to-webp.js
   DATABASE="<production mongo uri>" node scripts/migrate-image-paths-to-webp.js --apply
   ```
   The filesystem images were converted png→webp (11.5 MiB → 3 MiB; the
   production landing carried 28 MiB of hero PNGs on the money path). Product
   and site-config records in MongoDB still reference the old .png paths —
   they 404 without this migration. Dry-run first reports every affected
   document; idempotent, verified digit-exact both directions.
   Update 2026-12-21: the hero slides no longer depend on this migration at
   all — `siteConfig.json` now references the root-path static webp files
   (`/hero-1.webp`) which ship in the repo and serve straight from the CDN,
   fixing the fresh-database test failure AND cutting heroes ~93% (2.18MB →
   157KB). The migration is still required for product images and any
   TwoBoxSection .png references served through the backend.

1.7 **Compress the legacy image library (one time) — two paths:**
   *Preferred (no shell access needed):* sign in as superadmin → Admin
   Management → Image Library Compression → Dry Run, review the per-image
   report, then Apply. The endpoint compresses in-process because the
   library lives in MongoDB, not on the host filesystem — shell access was
   never actually required.
   *Fallback (shell):*
   ```
   DATABASE="<production mongo uri>" node scripts/compress-image-library.js
   DATABASE="<production mongo uri>" node scripts/compress-image-library.js --apply
   ```
   The seeded catalog images predate upload compression — they serve as
   0.5-1.7 MiB PNG originals, dominating every page load on mobile data.
   Both paths share the same compression core (src/utils/imageCompression.js):
   dry-run reports per-image savings; apply writes webp in place under the
   SAME filenames, so product records need no changes and even a stale
   backend serves them correctly (Content-Type comes from the database
   record, not the extension). Verified 72-79% smaller on real catalog
   fixtures; idempotent — compressed records carry a `compressed: true`
   marker and are never recompressed (generational webp-to-webp passes
   degrade quality), so re-runs are safe.

2. **Backfill product URL slugs (one time):**
   ```
   DATABASE="<production mongo uri>" node scripts/backfill-product-slugs.js
   ```
   Products created before the slug field existed have ObjectId URLs
   (`/product/6a4d3ed0...`) instead of readable ones — production catalog
   verified slug-less 2026-12-19. The frontend already prefers slugs when
   present, so this is purely a data repair; new products self-slug at
   creation. Slugs are deliberately not regenerated on rename — they are
   URL contracts.

3. **Category denormalization repair** — only if admin product cards render
   raw hex strings instead of category names (legacy seed data stored the id
   in the denormalized display field):

   ```
   DATABASE=<prod mongo uri> node scripts/repair-category-denormalization.js
   ```

   Idempotent; `--dry` reports without writing. Verified on the harness:
   5 polluted rows repaired, second pass clean.

4. **Verify the growth machinery honestly:** without `SENDGRID_API_KEY` every
   email send no-ops (by design — the startup log warns about it) and the
   utilities now log `attempted` vs `sent` separately. If logs ever show
   attempts with zero sent, the email config is the gap, not the machinery.
   A schema/query consistency test in CI now makes the underlying field-
   mismatch class impossible to regress.

## Emergency facts

- **Never un-suspend the old `ecommerce-monorepo-kzb8` service** — it is
  abandoned. The live backend is `backend-ghv0`.
- CORS is locked to the two real frontends (store + admin) in current code.
  If the storefront suddenly can't reach the API after a redeploy, the cause
  is almost certainly a missing origin in `server.js` productionOrigins —
  not a customer problem.
- Mongo images are served by filename; never rename a file in `images/` —
  the name is the database key.


## Analytics semantics map — READ BEFORE TRUSTING ANY NUMBER (2026-12-19)

Three parallel analytics implementations exist, with divergent revenue
definitions. "Revenue" is not one thing in this codebase:

| Surface | Source | Counts unpaid? | Notes |
|---|---|---|---|
| OrderManagement/OrderAnalytics cards | `adminOrderController.getOrderAnalytics` | yes (order value) | since 2026-12-19 ALSO exposes `collectedRevenue` (paymentStatus=paid only); growth is real period-over-period |
| Analytics.tsx "Total Revenue" | `AnalyticsService.getRevenueMetrics` | yes — excludes only cancelled/refunded | growth IS genuinely computed here |
| `/analytics/revenue` endpoint | `analyticsController.getRevenueAnalytics` | yes — same exclusion semantics | includes a linear-regression forecast, honestly labeled as forecast |

Known latent issues (documented, not yet fixed — deliberate careful-pass items):
1. ~~`getRevenueMetrics` originalRevenue nested-`$sum` bug~~ — RESOLVED
   2026-12-19: the never-invoked parameter was removed entirely (dead code
   carrying an invalid accumulator).
2. The Analytics.tsx traffic block computes uniqueVisitors from customer
   counts — a misleading proxy — but is NOT rendered anywhere (dead data).
3. Three implementations should converge on one service with explicit
   orderValue vs collectedRevenue fields everywhere. The 2026-12-19 work
   started this in the order-analytics path only.


## Disaster-recovery restore procedure (verified 2026-12-19)

The nightly backup artifact is encrypted JSON+EJSON exports. To restore after
a disaster:

1. Download the backup artifact from the backup workflow run (Actions tab).
2. Decrypt: `openssl enc -d -aes-256-cbc -pbkdf2 -iter 100000 -pass pass:"$BACKUP_KEY" -in backup-YYYYMMDD.tar.gz.enc | tar xzf - -C restore-dir`
3. Point DATABASE at the NEW empty database and run:
   `DATABASE=<uri> node scripts/restore-mongo.js restore-dir`
   The script refuses non-empty targets without `--force` — that refusal is
   deliberate, do not bypass it unless you truly mean to merge.
4. Verify the printed counts match the manifest (the script exits non-zero if
   they don't).

Format notes: backups since 2026-12-19 are `ejson-v1` (BSON types survive
exactly — verified byte-identical round-trip except the intentional credential
scrubbing). Password hashes, password-confirmation residue, reset tokens, OTPs,
guest-access-token hashes, and credential-shaped nested keys are never exported.
Backups before 2026-12-21 do not include those images; after restoring one,
catalog imagery must be recovered separately before treating the store as whole.
Durable Mongo-backed catalog images are included because admin uploads are
business assets; ephemeral/security collections such as pending verifications, checkout guards, token
blacklists, and admin credentials remain excluded deliberately.
Known-safe security metadata such as `passwordChangedAt` is preserved so restored
password-change JWT invalidation keeps working. Older backups are plain JSON:
ObjectIds and Dates are strings there and need manual type revival before
import — treat legacy restores as a careful manual operation, not a script run.


## URGENT — default-admin credential exposure (2026-12-19)

The old `createSuperAdmin.js` carried committed credentials
`superadmin`/`Admin@12345` and this repository is PUBLIC. On 2026-12-19 a
login probe against the production backend succeeded with those exact
credentials — the live store admin was open to anyone on the internet.

Immediate required actions (operator):
0. **Fix the broken auto-deploy first (root cause of the staleness):**
   render.yaml declares `autoDeploy: true`, yet pushes since ~2026-12-16
   have never deployed — the flag only applies at blueprint creation, so
   the dashboard copy was disabled or the GitHub connection dropped. In the
   Render dashboard open the `ecommerce-backend` service → Settings →
   Build & Deploy: confirm the service still tracks this repo's `main`
   branch and re-enable Auto-Deploy, then "Manual Deploy → Deploy latest
   commit" once to catch up. (One manual deploy without re-enabling leaves
   the same trap armed for the next push.) If the GitHub connection is
   gone entirely, reconnect it under the service's Settings → Repository.
   Do the same for the storefront/admin static services.
1. Redeploy the backend + admin frontend to current main first — password
   rotation did not exist in the pre-2026-12-20 codebase at all (no endpoint,
   no UI), so it cannot be done on the stale production deployment. The
   current build adds both: Admin Management UI card + rotation endpoint.
2. Then rotate the superadmin password through the admin hub: Admin
   Management → your account → Rotate Password. Rotation requires the
   current password, enforces a 12-character minimum, and — the important
   part for a credential that probed live — immediately invalidates every
   token issued before the rotation (tokenVersion invalidation), cutting
   off anyone holding a stolen 12-hour token mid-incident.
3. Review the admin activity log for logins you don't recognize
   (lastLogin timestamps, bulk-email sends, settings changes).
4. If anything looks wrong, rotate JWT_SECRET as well (invalidates all
   sessions) and check the admins collection for added accounts.

Preventive fixes already in place: the script now generates a random one-time
password per run (printed once at creation). No other committed credentials
exist in the repo (audited: JWT has no fallback, no mongo URIs in history,
config.env never committed). The e2e fixture's plaintext personal password was
scrubbed the same day — rotate it too if real.

## Inventory drift reconciliation

The inventory counters are crash-safe as of 2026-12-19, but drift can predate
the fixes or come from manual database edits. The reconciliation script
recomputes reservation truth from the order ledger — read-only by default:

```
DATABASE=<prod mongo uri> node scripts/reconcile-inventory.js
```

Exit code 1 means drift or anomalies were found (report printed per product).
Review the report, then correct reservation counters with:

```
DATABASE=<prod mongo uri> node scripts/reconcile-inventory.js --fix
```

`stockQuantity` is never touched — consumption is terminal and cannot be
reconstructed. ANOMALY lines (negative stock, cancelled orders still claiming
reservations, reservations for deleted products) require manual judgment;
the script reports but never auto-fixes them. Run after any incident that
involved killing the backend mid-request, and monthly as routine hygiene.
