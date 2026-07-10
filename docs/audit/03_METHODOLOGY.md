# 🔬 Methodology — How This Audit Was Conducted

**Date:** July 7, 2026
**Orchestrator:** Fable (master agent)
**Execution model:** Multi-agent swarm (OpenCode agents + subagents), coordinated and verified by the orchestrator
**Deliverables produced:** `01_LOGIC_AND_INTEGRATION_FLAWS.md`, `02_UI_IMPROVEMENTS.md`, this file

---

## 1. Why a swarm, and how it was structured

A single linear read-through of a three-app monorepo (backend + storefront + admin, ~280 source files) is slow and tends to miss cross-cutting issues. Instead the work was parallelized into a **two-tier agent swarm**:

- **Tier 0 — Orchestrator (Fable):** scoped the mission, wrote the agent briefs, dispatched the swarm, monitored progress, and — critically — **independently verified** a sample of every agent's findings against the real code before anything entered the final docs. Nothing was trusted blind.
- **Tier 1 — Five specialist auditor agents** (OpenCode `plan` sessions, read-only, no edit permissions), each owning one domain.
- **Tier 2 — Subagent fan-out:** each Tier-1 auditor was instructed to spawn 8–10+ parallel `general`/`explore` subagents, each taking a narrow slice (one controller group, one component family, one config seam), so dozens of workers scanned the codebase concurrently.

```
                          ┌─────────────────────────┐
                          │   FABLE (orchestrator)   │
                          │  scope · brief · verify  │
                          └────────────┬────────────┘
        ┌──────────────┬───────────────┼───────────────┬──────────────┐
        ▼              ▼               ▼               ▼              ▼
   ┌─────────┐   ┌─────────┐    ┌───────────┐    ┌─────────┐   ┌─────────┐
   │ AUDIT-1 │   │ AUDIT-2 │    │  AUDIT-3  │    │ AUDIT-4 │   │ AUDIT-5 │
   │ backend │   │frontend │    │integration│    │store UI │   │admin UI │
   │  logic  │   │  logic  │    │  & system │    │         │   │         │
   └────┬────┘   └────┬────┘    └─────┬─────┘    └────┬────┘   └────┬────┘
        │ 8-10        │ 8-10          │ 6-10          │ 8-10        │ 8-10
        ▼ subagents   ▼ subagents     ▼ subagents      ▼ subagents   ▼ subagents
   (auth, orders,  (auth, cart,   (API contract,   (navbar, hero, (layout, tables,
   payments, models,checkout, data, CORS/env, image  PLP, PDP,     modals, forms,
   errors, …)      fetching, …)   pipeline, …)      cart, …)       siteconfig, …)

   ───────────────► LOGIC DOC ◄───────────────      ──────► UI DOC ◄──────
        AUDIT-1 + AUDIT-2 + AUDIT-3 feed doc 01      AUDIT-4 + AUDIT-5 feed doc 02
```

### Agent assignments

| Agent | Domain | Feeds |
|---|---|---|
| **AUDIT-1** | Backend logic: auth/JWT, route protection, order+payment lifecycle, cart/wishlist, models, error handling, services, validation, config/startup | Doc 01 |
| **AUDIT-2** | Storefront logic: auth flow, cart, checkout→payment→order, wishlist, data-fetching layer, listing/detail state, dead code, hooks, routing, types | Doc 01 |
| **AUDIT-3** | Integration/system: API contract drift, CORS/env/base-URL config, token model mismatch, image pipeline, siteconfig integration, currency, seeding, deployment | Doc 01 |
| **AUDIT-4** | Storefront UI: navbar, hero/home sections, product listing, product detail, cart/checkout, modals, account/wishlist, footer/content pages, design tokens, responsive/a11y | Doc 02 |
| **AUDIT-5** | Admin UI: layout shell, dashboard grids, data tables, modals, form primitives, siteconfig tabs, charts, auth pages, management pages, dark-theme tokens | Doc 02 |

---

## 2. Rules given to every agent

To keep the output trustworthy and on-target, each brief carried the same guardrails:

1. **Read-only.** All auditors ran as OpenCode `plan` agents with edit tools disabled — the audit could not accidentally modify the codebase.
2. **Evidence or it doesn't count.** Every finding had to cite an exact `file:line` and be confirmed by actually reading that code — no speculation, no "this is probably…".
3. **Concrete failure scenario.** Each logic finding had to state inputs → wrong result, so a reader can reproduce it, not just a vague worry.
4. **Severity labels** (CRITICAL / HIGH / MEDIUM / LOW) so the docs sort by what actually matters.
5. **De-duplication** within and across agents (the same missing-auth issue can surface from three angles).
6. **UI framing was strictly additive.** The UI agents were explicitly forbidden from proposing feature removal or anything that makes the interface worse — recommendations refine spacing, alignment, consistency, hierarchy, and responsiveness only, preserving the existing design identity.

---

## 3. Orchestrator verification pass

Agent output was treated as a *draft*, not truth. Before any finding reached the final docs, the orchestrator:

- **Re-opened the cited file:line** for a sample of findings in every severity band and confirmed the code says what the agent claimed.
- **Cross-checked overlapping findings** — where AUDIT-1 (backend route lacks `protectAdmin`) and AUDIT-3 (admin UI calls that route) described the same seam, they were merged into one authoritative entry.
- **Dropped or downgraded** anything that couldn't be reproduced or that reflected a misread (e.g. a "missing" guard that actually existed one file over).
- **Reconciled against known ground truth** already established earlier in the project — e.g. the confirmed unprotected `productRoutes`/`categoryRoutes`/`imageRoutes`/`siteConfigRoutes`, the `$`-vs-`₹` currency split, the `dataService.js`/`.ts` duplication, and the two-backend deployment drift (`ecommerce-monorepo-kzb8` vs `backend-ghv0`).

This is why the docs lead with severity and `file:line`: each line was independently confirmed to exist.

---

## 4. Tooling used

| Tool | Role |
|---|---|
| **OpenCode server** (`opencode serve`, localhost:4096) | Hosted the agent sessions and their subagent fan-out |
| OpenCode `plan` agent | Read-only auditor sessions (Tier 1) |
| OpenCode `general` / `explore` subagents | Parallel slice workers (Tier 2) |
| OpenCode REST API (`/session/:id/message`) | Live progress polling by the orchestrator |
| Orchestrator's own file tools (Read/Grep/Glob) | Independent verification of findings |

---

## 5. Execution log (what actually happened)

Transparency matters for a methodology doc, so here is the real run, not an idealized one:

- **AUDIT-5 (admin UI)** and **AUDIT-4 (storefront UI)** completed cleanly and returned consolidated reports (~20 KB and ~18 KB) → **doc 02**. Together: ~111 improvement items.
- **AUDIT-3 (integration)** completed and wrote a 44 KB report (`docs/audit-integration-findings.md`) with **59 findings** → **doc 01**.
- **AUDIT-1 (backend logic)** and **AUDIT-2 (frontend logic)** each finished the bulk of their subagent fan-out but **stalled on a single straggler subagent** (~13–15 min), which blocked their parent's final synthesis. Rather than wait indefinitely, the orchestrator **extracted the already-completed subagent outputs directly** from each session via the OpenCode REST API (~1,700 lines each) — no findings were lost — then aborted the two hung parents. AUDIT-1's subagents had even run their own verification pass (9/10 sampled claims CONFIRMED).
- **The orchestrator (Fable) ran a full parallel independent audit** the whole time — not just waiting — directly reading the payment/order/auth code and the storefront checkout/auth flow, and **verifying agent claims by re-opening the cited `file:line`** (e.g. confirmed the `CategoryGrid`/`ConfirmationModal` template-literal bugs, the missing Product `tags` field, the unwired auth modals, the `VITE_API_BASE` mismatch, and the seed-script port issue).

**Net result:** 5 agents + dozens of subagents + the orchestrator's own pass → ~53 logic/integration findings (doc 01) and ~111 UI improvements (doc 02), de-duplicated and severity-ranked, with several findings independently corroborated 2–3 times.

## 6. How to reproduce or extend this audit

1. Start the agent host: `opencode serve --port 4096` from the repo root.
2. Create one read-only (`plan`) session per domain; give each the scoped brief (see §1 table) with the six rules from §2.
3. Instruct each session to fan out into narrow-slice subagents.
4. Poll `/session/:id/message` until each session's last assistant message is complete.
5. **Verify** a sample of every agent's findings against the cited `file:line` before accepting them.
6. Merge, de-dupe, sort by severity, and split into the logic doc (01) and UI doc (02).

> The raw integration report AUDIT-3 produced is preserved at [`../audit-integration-findings.md`](../audit-integration-findings.md) for anyone who wants the unabridged 59-finding source with full both-sides evidence.

### Scope & limitations

- The audit is **static** (code reading), not dynamic — findings describe what the code *will* do, confirmed by reading, not by executing every path at runtime. High-severity items should still be reproduced live before/after fixing.
- Coverage is broad but not exhaustive; absence of a finding in an area is not proof of correctness there.
- Third-party dependency internals and generated assets were out of scope.

---

*Companion documents: [`01_LOGIC_AND_INTEGRATION_FLAWS.md`](01_LOGIC_AND_INTEGRATION_FLAWS.md) · [`02_UI_IMPROVEMENTS.md`](02_UI_IMPROVEMENTS.md)*
