# Active route map

Hash URLs support standalone clients. `#/` overview; `#/opportunities` discovery; `#/opportunities/:id` detail; `#/pipeline` stage list; `#/studio` and `#/studio/:id` editor; `#/insights` outcomes; `#/settings` account, provider and scan operations. Basic legacy aliases redirect `#/hunt`, `#/analytics`, `#/ops`, `#/login` and `#/account` to their closest new destinations. Redirects do not imply feature parity with those legacy pages.

## API deployment boundary

- Vercel deploys explicit function files under `api/`; this repo provides `/api/ai`, `/api/models`, and `/api/jobs` there. `/api/jobs` reads the hourly GitHub Actions-published feed and serves the same feed response shape used by the app.
- The remaining routes (scan controls, bid outcomes, scheduler, etc.) are registered by the self-hosted Express server in `server.ts`; they are not automatically deployed as Vercel functions. Use the Express server for those features unless matching Vercel functions are added. Do not interpret a frontend fallback as those backend routes being available.
- GitHub scheduled workflows run only from the repository's default branch. After this change reaches `main`, the scanner workflow is scheduled hourly at minute 17.

Discovery query parameters include `q`, `view`, `source`, `page`; pipeline supports `stage`. Existing legacy deep-link query semantics require further verification.
