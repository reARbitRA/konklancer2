# STATE — as of 2026-12-09

## Current branch and owner direction
- Fixed active Arena branch: `arena/9f7dce76-konklancer2` (branched from `57c2e08ae724589440bffb34b0f19e9009cf3701`). Do not rename or switch branches.
- Konklancer remains a single-owner personal app. SPEC-013 is the primary AI architecture; provider secrets must only exist in server-side environment variables.
- This session worked on approved SPEC-004 only. No Vercel deployment was made.

## This session — feed/API fix
- Changed `.github/workflows/scanner-feed.yml` from every 3 hours to hourly at minute 17. GitHub scheduled workflows only run on the default branch; the new cadence becomes active after merge to `main`.
- Added Vercel `GET /api/jobs` (`api/jobs.js`) to fetch and adapt the latest published scanner feed, matching the Express API response shape. Added size bounds, malformed-line tolerance, cache headers and sanitized 502 errors.
- Updated feed refresh to prefer same-origin `/api/jobs`, retaining direct raw-GitHub fallback for standalone/APK use.
- Updated README and API route map. Moved T-004 to DONE after its stated verification passed.
- Implementation commit: `aa1f6de` (`fix(feed): restore hourly published feed API [T-004] [SPEC-004]`). The Forge handoff commit follows as the session's last commit.

## Verification
- `npm test`: 206 tests passed.
- `npm run lint`: passed.
- `npm run test:dom`: production build and DOM smoke passed 31/31; existing >500 kB main-chunk warning remains.
- `python -m pytest -q scanner/tests`: 58 passed (dependencies installed in a temporary venv, then removed).
- `npx esbuild api/jobs.js --bundle --platform=node --format=esm`: passed.
- Local Express `GET /api/jobs`: HTTP 200, `source=scanner`, 1,057 projects/jobs; local `/api/health`: HTTP 200.
- Vercel deployment/live health was not tested. Other routes (scan controls, scheduler, bids/outcomes) are Express-only and are not currently deployed as Vercel functions; see `docs/05-route-map.md`.

## Existing follow-up
- T-013 remains DOING pending the owner-authenticated live Vercel AI smoke test already documented in its task. No provider values were read or changed.
