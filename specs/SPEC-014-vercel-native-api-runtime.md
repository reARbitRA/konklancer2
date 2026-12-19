---
id: SPEC-014
title: Vercel-native API runtime for Konklancer
type: spec
status: APPROVED
version: 1.0.0
tags: [vercel, api, supabase, serverless, secrets]
depends_on: [SPEC-003, SPEC-004, SPEC-005, SPEC-013]
---

# SPEC-014 — Vercel-native API runtime for Konklancer

## Approval record
Approved by the owner on 2026-12-09 via the explicit plan selection: implement all current UI APIs as Vercel Functions, use Supabase for persistent outcomes/settings, and allow manual scan dispatch through the existing GitHub Actions workflow using a narrowly scoped GitHub secret stored only in Vercel. The connected `konklancer2` Supabase project is active and healthy; inspection found no existing bid/settings tables, so this spec owns the new schema.

## 1. Problem
The Vercel project builds the Vite frontend and deploys files under `api/` as serverless functions. The rest of the app's HTTP routes are currently registered only in `server.ts` (Express). Vercel does not start that Express process for a static Vite deployment, so callers to routes without a matching `api/` function receive a Vercel 404/HTML response instead of the JSON contract the UI expects. A secret in Vercel does not create a route or make an Express handler run.

## 2. Goal
Make every API route actually used by the shipped web UI callable on Vercel, with stable JSON errors, server-only use of Vercel environment variables, and persistent storage where the UI promises persistence. Preserve local Express development while making it an adapter over the same behavior where practical.

## 3. Proposed implementation boundary
- Use explicit Vercel Function handlers in `api/` rather than importing `server.ts` wholesale. This avoids listening from inside a function, bundling Vite/Socket.IO into API invocations, and relying on ephemeral function memory or filesystem state.
- Keep `/api/ai` and `/api/models` on the SPEC-013 shared gateway and keep `/api/jobs` on the published scanner feed implementation.
- Implement only routes actually called by the current UI, confirmed by searching client service/component call sites: health/auth config, feed and scan operations, bid outcomes/stats/alerts, categorization/analysis/proposal/delivery, scheduler, and scraper parsing as applicable.
- Use the existing Supabase `konklancer2` project for persistent bid outcomes and app settings, through a Vercel server-side client configured from `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` (or the current Supabase secret-key equivalent). Add RLS-protected schema/migrations; service credentials never reach the browser. Never rely on `setInterval` inside a serverless function. Scanner collection remains in the existing hourly GitHub Actions scanner.
- Vercel queues a user-triggered scan by dispatching the existing GitHub Actions workflow with a narrowly scoped GitHub credential stored only in Vercel. If that credential is absent or insufficiently scoped, return a sanitized actionable 503 instead of pretending a scan ran.
- All provider, database and GitHub credentials are read only from server-side environment variables. No credential values are copied into chat, source, tests, logs or browser bundles.
- Mutations require the existing owner/API auth boundary. Responses are JSON on success and failure, with request IDs and bounded/sanitized error messages.

## 4. Acceptance criteria
1. Every API URL called by the current web UI has an explicit deployed Vercel function and returns the documented JSON shape; no UI operation receives Vercel's HTML 404 page.
2. A read-only production-safe `/api/health` identifies the deployed runtime and reports dependency configuration by boolean/name only, never values.
3. Representative API tests exercise real HTTP method/path dispatch, validation, auth, upstream/database failures, and sanitized errors without real secrets.
4. Bid/outcome/settings data persists across cold starts using Vercel Postgres; no API depends on SQLite files or in-memory maps for durable state.
5. Manual scan requests report `queued` only after GitHub accepts dispatch; scheduler status reports the actual cron/Actions state and does not claim an in-process timer is running on Vercel.
6. Vercel Preview and Production have the required secret names/configuration. Missing values produce a clear preflight failure; secret values remain hidden.
7. Local Express APIs continue to pass their existing contracts; the production Vercel API is smoke-tested after deployment with the owner-authenticated preview/production environment.

## 5. Approval decisions
- Supabase is the durable store for Vercel-hosted outcomes/settings.
- All current UI-called APIs are in scope.
- Manual Vercel scans dispatch the existing GitHub Actions workflow with a Vercel-only GitHub secret. The regular hourly scan remains on GitHub Actions.

## 6. Non-goals
- Scraping external freelance platforms from Vercel functions or bypassing their anti-bot controls.
- Returning fake successes when a provider, secret, GitHub dispatch, or database is unavailable.
- Reading, copying, printing, or committing any current Vercel secret value.
