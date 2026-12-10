# STATE — as of 2026-12-09

## Current branch and owner direction
- Fixed active branch: `arena/9f7dce76-konklancer2`, based on `57c2e08ae724589440bffb34b0f19e9009cf3701`. Continue on this branch only.
- SPEC-014 is APPROVED, version 1.0.0. Keep provider/database/GitHub credentials server-side; do not reveal or copy current secret values.

## Current task: T-014 / SPEC-014
- Added Vercel catch-all Function adapter and shared JSON API handler covering health, Telegram auth/config, bid CRUD/stats/alerts, app preferences, feed status/sync, manual scan dispatch, and persistent scheduler settings. Existing `/api/jobs`, `/api/ai`, and `/api/models` Functions remain in place.
- App preference sync persists only a fixed, non-secret allowlist to Supabase; API tokens, GitHub tokens, custom LLM/API keys, and SSH credentials remain browser-local and are never sent to this settings route.
- Applied and verified the reviewed Supabase migration on project `yyxtdgmnbfucdkmunali`: tables `konklancer_bids`, `konklancer_settings`, and `konklancer_seen_projects` exist with RLS enabled and service-role grants.
- Updated `scanner-feed.yml` to retain hourly schedule and accept manual `workflow_dispatch` with a force input. Scheduled scans respect the persisted scanner schedule; manual Vercel scans force-run the existing workflow.
- GitHub Actions workflow dispatch requires a scoped Vercel-only `KONKLANCER_GITHUB_TOKEN` (Actions write + Contents read/write for this repository). Existing Vercel env listing was truncated and showed encrypted/sensitive metadata only; no plaintext secret was accessed, copied, or changed. Do not assume the required Preview/Production values exist.
- Vercel deployment and live HTTP smoke are NOT YET VERIFIED. Next: finish status/docs, commit/push this branch, confirm Preview deployment readiness and required secret-name availability safely, then run deployed `/api/health`, feed, bid/settings, and scan-dispatch tests. If a Vercel secret cannot be established without exposing it, leave that item pending and request secure owner configuration.

## Verification completed for this implementation so far
- `npm test`: 217 tests passed (includes 11 new Vercel API handler tests).
- `npm run lint`: passed.
- `npm run build`: passed; existing large-bundle warning remains.
- `npm run test:dom`: 31/31 passed with the local server on port 24678.
- Scanner tests: 58 passed using a temporary venv with pytest/httpx/beautifulsoup4.
- esbuild bundling for `api/[...path].js` and `api/jobs.js`: passed.
- `git diff --check`: passed.
- First DOM attempt used the documented default port 24678 before a server was running and failed; rerun against a server passed. System Python lacks pytest; temporary venv resolved it.
- Supabase migration execution and table existence query succeeded.

## Other open work
- T-013 still awaits owner-authenticated live Vercel AI smoke and configured caller credential; no current secret values were read.
- Historical T-004 feed implementation and earlier verification remain recorded in `.forge/LEDGER.md`.
