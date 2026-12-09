---
id: T-004
title: Scanner feed to /api/jobs, pre-filter, cache, tiered models (SPEC-004)
spec: SPEC-004
status: DONE
verification: "curl /api/jobs returns source=scanner; npm run test:scanner; npm test; npm run lint; npm run test:dom"
---

Completed the approved feed contract and closed the Vercel deployment gap for the published scanner feed:
- `GET /api/jobs` on Vercel reads the published GitHub JSONL and returns the same scanner response shape as Express, with bounded size, malformed-line tolerance, cache headers, and sanitized failures.
- The app-origin API is preferred during refresh; the direct raw GitHub feed remains as the standalone/APK fallback.
- GitHub Actions scanner cadence is hourly at minute 17. Scheduled Actions only run from the repository's default branch, so the schedule takes effect after this change lands there.

Verification on 2026-12-09:
- Local `GET /api/jobs` → HTTP 200, `source=scanner`, 1,057 scanned projects/jobs.
- `npm test` → 206 tests passed (including new API handler and hourly cron tests).
- `npm run lint` → passed.
- `npm run test:dom` → build passed and 31/31 checks passed.
- `python -m pytest -q scanner/tests` → 58 passed.
- Vercel function source bundled successfully with esbuild. Deployed Vercel endpoint was not live-smoke-tested from this workspace.

Boundary: Vercel currently deploys `/api/ai`, `/api/models`, and `/api/jobs`; other control/outcome APIs remain Express-server routes and are not automatically available on a static Vercel deployment. See `docs/05-route-map.md`.
