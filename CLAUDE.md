# NutriNuts E-Commerce Platform — CLAUDE.md

Monorepo for a dry fruits/nuts e-commerce site: customer storefront, admin dashboard, and a shared Express/MongoDB API.

## Repo / remote

- GitHub: `srikrishnadeveloper/EcommerceMonorepo` (public)
- Branches: `dev` (active development — work here by default) and `main` (behind dev, treat as stable/release)
- This local clone lives at `C:\Users\srik2\Desktop\EcommerceMonorepo`. It was set up 2026-07-07 from a fresh `git clone` (a zip export of this repo existed with no `.git`, but its tracked-file content was byte-identical to `origin/dev`, so history was recovered via cloning rather than reconstructed).
- A handful of gitignored local files (env examples/production configs, `backend/current-config.json`, `env-admin.json`, `env-frontend.json`) were carried over from that zip into this clone. They are untracked by design — do not add them to git.

## Structure

```
backend/         Express REST API (port 5001)        — src/{controllers,models,routes,middleware,services,utils}
frontend/        Customer storefront, React+Vite+TS (port 5177)
adminfrontend/   Admin dashboard, React+Vite+TS+Shadcn (port 8091)
images/          Shared static image assets served by backend
docs/            Primary documentation — start at docs/QUICK_REFERENCE.md
```

No root `package.json` / workspaces despite README mentioning `npm run install:all` — that script doesn't currently exist. Install each app individually (`npm install` in `backend/`, `frontend/`, `adminfrontend/`).

## Running locally

### Before every session — sync with GitHub
Since collaborators update frequently, **always pull the latest code at the start of a session**:
```bash
cd C:\Users\srik2\Desktop\EcommerceMonorepo
git fetch origin
git status -sb  # check what's ahead/behind
git pull origin dev --ff-only  # fast-forward pull on dev (your primary branch)
```
This prevents working on stale code and avoids merge conflicts. If you have uncommitted local work, `git status --short` will show it; you can stash it, commit it, or review it before pulling.

### Start the dev servers
- VS Code: run task **"Start Workspace"** (`.vscode/tasks.json`) — starts all three dev servers as background tasks.
- Or manually: `npm run dev` in each of `backend/`, `frontend/`, `adminfrontend/`.
- Or `.\start-workspace.ps1` from repo root (opens 3 separate PowerShell windows).
- Requires MongoDB running locally (not installed on this machine as of 2026-07-07 — install it or point `DATABASE` in `backend/config.env` at an Atlas cluster).

### Database
The code default (verified in `backend/src/config/database.js` and `backend/server.js`, not the README) is:
```
mongodb://localhost:27017/ecommerce
```
Ignore `README.md`'s "port 28000" claim — it's stale doc, doesn't match code.

### Backend env
`backend/config.env` (gitignored) was seeded from `backend/config.env.example` with placeholder values — **JWT_SECRET, SENDGRID_API_KEY, RAZORPAY keys are not real**. Fill in before features needing email/payments will work.

### Default admin login
`superadmin` / `Admin@12345` (per README — verify against `docs/03_Admin_Auth_Guide.md` and change before any real deployment).

## Docs worth reading before big changes

- `docs/QUICK_REFERENCE.md` — commands/endpoints/troubleshooting cheat sheet
- `docs/ARCHITECTURE.md`, `docs/API_REFERENCE.md`
- `docs/02_Tasks_and_TODOs.md` — existing roadmap, check before adding new TODOs
- `.github/copilot-instructions.md` — prior AI-assistant working notes for this repo (written for Copilot, but likely has project conventions worth skimming)
- `DEPLOYMENT.md`, `VERCEL_DEPLOYMENT.md`, `render.yaml` — deploy target is Vercel (frontends) + Render (backend, per `.env.production` API URLs pointing at `ecommerce-monorepo-kzb8.onrender.com`)

## Testing

- Frontend E2E: Playwright, `cd frontend && npx playwright test`
- Backend: `cd backend && npm test`

## Working method — orchestration via OpenCode

For substantial work (multi-file features, repo-wide audits, decomposable research), act as orchestrator: delegate to OpenCode instead of doing it all by hand. For a one-line fix or single-file edit, just do it directly — don't force trivial work through the swarm.

1. **Delegate in parallel slices.** `opencode serve --port 4096` (a `CONNECTION_FAILED` means it isn't running), then dispatch one clear slice per session — `plan` agent for read-only audit/research, `build` for sessions that change code. Let large slices fan out into subagents.
2. **Race approaches only when the approach is genuinely uncertain** (competing architectures/algorithms/layouts): run 2–3 agents, combine the best parts. Skip this when there's one obvious approach.
3. **Verify before trusting.** Agent output is a draft — re-open the cited file:line yourself and confirm before folding anything into the result. A timed-out `session_prompt` is not a failure; the session keeps working, so poll `/session/:id/message` rather than re-sending.
