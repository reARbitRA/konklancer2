---
id: T-014
title: Vercel API runtime backed by Supabase (SPEC-014)
spec: SPEC-014
status: DOING
verification: "npm run lint && npm test && npm run test:dom && python -m pytest -q scanner/tests; preview HTTP smoke for health, feed, bids, scan dispatch"
---

## Approved scope
- Explicit Vercel functions for all current web UI API routes currently present only in Express.
- Supabase `konklancer2` schema for durable bid outcomes and API settings; Vercel runtime uses server-side Supabase credentials only.
- Manual scan triggers dispatch the existing scanner GitHub Actions workflow using a narrowly scoped Vercel secret. Missing secret must be reported honestly.
- Maintain hourly GitHub Actions scan cadence; scheduled workflow reads the same scan config and must not rely on serverless `setInterval`.

## Constraints
- Never read, print, commit, or expose any existing secret values.
- Keep local Express behavior and tests working.
- Do not claim a live API is working until the Vercel preview has passed HTTP smoke tests.

## Implementation / verification log (2026-12-09)
- Added `api/[...path].js` and `shared/vercelApi.mjs`; left `/api/jobs`, `/api/ai`, and `/api/models` on their existing Functions.
- Added Supabase persistence for bid outcomes, app preferences, scheduler configuration, and seen-project metadata. App preference sync uses an explicit non-secret allowlist; browser credentials/API keys are excluded.
- Reviewed and applied `supabase/migrations/20261209000000_konklancer_api_runtime.sql` to `yyxtdgmnbfucdkmunali`; queried `information_schema.tables` and confirmed all three tables exist.
- Updated the scanner workflow: hourly schedule remains, manual Vercel dispatch uses `workflow_dispatch`, and scheduled execution checks the persisted schedule. UI interval controls now match real hourly-based cadence (60/120/180/240 minutes).
- Tests: `npm run lint`, `npm test` (217 tests), `npm run build`, `npm run test:dom` (31/31), scanner pytest (58 passed in temporary venv), esbuild for catch-all/jobs Functions, and `git diff --check` passed. Production build reports the pre-existing >500 kB chunk warning.
- Deployment and hosted API smoke remain pending. The Vercel environment listing returned truncated encrypted/sensitive metadata; no secret values were accessed or changed. Confirm Preview/Production server env names, ensure `KONKLANCER_GITHUB_TOKEN` is securely available, deploy this branch to Preview, and verify hosted endpoints before marking DONE.
