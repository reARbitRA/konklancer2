import { computeBidStats } from '../server/bidStats.ts';
import { fetchPublishedFeed, PUBLIC_FEED_URL } from '../src/services/publicFeed.ts';
import { createTelegramAuthHandler } from '../server/telegramAuth.ts';

const BID_TABLE = 'konklancer_bids';
const SETTINGS_TABLE = 'konklancer_settings';
const SEEN_TABLE = 'konklancer_seen_projects';
const VALID_STATUSES = new Set(['sent', 'won', 'lost', 'no_reply', 'withdrawn']);
const DEFAULT_SCHEDULER = { enabled: true, intervalMinutes: 60 };
const APP_SETTINGS_KEY = 'app_preferences';
const APP_SETTING_KEYS = new Set(['defaultDiscountRate', 'autoBidThreshold', 'cyborgMode', 'preferredTone', 'dailyEarningsGoal', 'notificationsEnabled']);
const CLOUD_STATUS_URL = 'https://raw.githubusercontent.com/reARbitRA/konklancer2/main/scanner/cloud-status.json';
const DEFAULT_REPO = 'reARbitRA/konklancer2';

const json = (res, status, body, headers = {}) => {
  for (const [key, value] of Object.entries(headers)) res.setHeader(key, value);
  return res.status(status).json(body);
};
const ok = (res, body, status = 200) => json(res, status, { success: true, ...body });
const fail = (res, status, code, message) => json(res, status, { success: false, code, error: message });

function requestPath(req) {
  try { return new URL(req.url || '/', 'https://vercel.invalid').pathname.replace(/^\/api\/?/, '').replace(/\/$/, ''); }
  catch { return ''; }
}
function requestQuery(req) {
  try { return new URL(req.url || '/', 'https://vercel.invalid').searchParams; }
  catch { return new URLSearchParams(); }
}
function requestBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return null;
}
function safeEqual(a, b) {
  const left = String(a || ''); const right = String(b || '');
  let diff = left.length ^ right.length;
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) diff |= (left.charCodeAt(i) || 0) ^ (right.charCodeAt(i) || 0);
  return diff === 0;
}
function authFailure(req, env) {
  const expected = String(env.KONKLANCER_API_TOKEN || env.KONKLANCER_OWNER_TOKEN || '').trim();
  if (!expected) return null; // Personal deployments may use Vercel Deployment Protection instead.
  const authorization = String(req.headers?.authorization || '');
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] || '';
  const provided = req.headers?.['x-api-token'] || req.headers?.['x-owner-token'] || bearer;
  return safeEqual(provided, expected) ? null : { status: 401, code: 'UNAUTHORIZED', error: 'This API requires the configured owner/API token.' };
}
function supabaseConfig(env) {
  const url = String(env.SUPABASE_URL || env.VITE_SUPABASE_URL || '').trim().replace(/\/$/, '');
  const key = String(env.SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SECRET_KEY || '').trim();
  return url.startsWith('https://') && key ? { url, key } : null;
}
async function supabaseRequest(table, { env, fetchImpl, method = 'GET', query = '', body, prefer } = {}) {
  const cfg = supabaseConfig(env);
  if (!cfg) throw Object.assign(new Error('Supabase server credentials are not configured in Vercel.'), { status: 503, code: 'SUPABASE_NOT_CONFIGURED' });
  const url = `${cfg.url}/rest/v1/${table}${query ? `?${query}` : ''}`;
  let response;
  try {
    response = await fetchImpl(url, {
      method,
      headers: {
        apikey: cfg.key,
        authorization: `Bearer ${cfg.key}`,
        accept: 'application/json',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(prefer ? { prefer } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw Object.assign(new Error('Supabase could not be reached. Retry shortly.'), { status: 503, code: 'SUPABASE_UNAVAILABLE' });
  }
  if (!response.ok) {
    const status = response.status === 401 || response.status === 403 ? 503 : response.status >= 500 ? 503 : 400;
    throw Object.assign(new Error(status === 503 ? 'Supabase rejected or could not complete the request. Check Vercel Supabase secrets and migration state.' : 'Supabase rejected the request. Check the submitted values.'), { status, code: status === 503 ? 'SUPABASE_REQUEST_FAILED' : 'INVALID_REQUEST' });
  }
  if (response.status === 204) return [];
  try { return await response.json(); } catch { return []; }
}
function toBid(row) {
  return {
    id: String(row.id), projectId: row.project_id, platform: row.platform || '', category: row.category || '',
    title: row.title || '', budgetBid: Number(row.budget_bid || 0), bidAt: row.bid_at,
    status: row.status, outcomeAt: row.outcome_at || null, notes: row.notes || '',
  };
}
function validStatus(value) { return VALID_STATUSES.has(String(value || '')) ? String(value) : null; }
function safeError(error) {
  const status = Number(error?.status) || 503;
  return { status, code: error?.code || 'API_UNAVAILABLE', message: error?.message || 'API operation failed. Retry shortly.' };
}
function githubToken(env) { return String(env.KONKLANCER_GITHUB_TOKEN || env.KONKLANCER_CLOUD_TOKEN || '').trim(); }
function githubRepo(env) {
  const repo = String(env.KONKLANCER_CLOUD_FEED_REPO || DEFAULT_REPO).trim();
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo) ? repo : DEFAULT_REPO;
}
async function githubRequest(path, { env, fetchImpl, method = 'GET', body } = {}) {
  const token = githubToken(env);
  if (!token) throw Object.assign(new Error('Set KONKLANCER_GITHUB_TOKEN in Vercel (Actions: write, Contents: read/write) to enable scan controls.'), { status: 503, code: 'GITHUB_TOKEN_MISSING' });
  let response;
  try {
    response = await fetchImpl(`https://api.github.com/repos/${githubRepo(env)}/${path}`, {
      method,
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': 'konklancer-vercel-api',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw Object.assign(new Error('GitHub could not be reached. Retry shortly.'), { status: 503, code: 'GITHUB_UNAVAILABLE' });
  }
  return response;
}
async function githubJson(path, options) {
  const response = await githubRequest(path, options);
  if (!response.ok) {
    const status = response.status === 401 || response.status === 403 ? 503 : response.status === 404 ? 503 : response.status >= 500 ? 503 : 502;
    const message = status === 503 ? 'GitHub rejected the request. Check the Vercel GitHub secret permissions and workflow name.' : 'GitHub request failed.';
    throw Object.assign(new Error(message), { status, code: status === 503 ? 'GITHUB_REQUEST_FAILED' : 'GITHUB_API_ERROR' });
  }
  try { return await response.json(); } catch { return null; }
}
async function readScanRequest(options) {
  const data = await githubJson('contents/scanner/scan-request.json?ref=main', options);
  const text = Buffer.from(data?.content || '', 'base64').toString('utf8');
  const request = JSON.parse(text || '{}');
  return { request, sha: data?.sha };
}
async function writeScanRequest(request, sha, options) {
  const encoded = Buffer.from(`${JSON.stringify(request, null, 2)}\n`, 'utf8').toString('base64');
  const response = await githubRequest('contents/scanner/scan-request.json', {
    ...options, method: 'PUT', body: { message: 'chore(scanner): update remote scan settings', content: encoded, sha, branch: 'main' },
  });
  if (!response.ok) throw Object.assign(new Error(response.status === 401 || response.status === 403 ? 'GitHub refused the scan settings update. Check Contents: write permission on the Vercel token.' : 'Could not update the scanner settings file.'), { status: response.status === 401 || response.status === 403 ? 503 : 502, code: 'GITHUB_CONFIG_WRITE_FAILED' });
}
async function latestCloudStatus(fetchImpl) {
  try {
    const response = await fetchImpl(CLOUD_STATUS_URL, { cache: 'no-store', signal: AbortSignal.timeout(10_000) });
    if (!response.ok) return null;
    return await response.json();
  } catch { return null; }
}
async function loadScheduler(env, fetchImpl) {
  const rows = await supabaseRequest(SETTINGS_TABLE, { env, fetchImpl, query: 'select=value&key=eq.scan_scheduler&limit=1' });
  const value = rows?.[0]?.value;
  if (value && typeof value === 'object') return { ...DEFAULT_SCHEDULER, ...value };
  return { ...DEFAULT_SCHEDULER };
}
async function saveScheduler(state, env, fetchImpl) {
  await supabaseRequest(SETTINGS_TABLE, {
    env, fetchImpl, method: 'POST', query: 'on_conflict=key',
    body: { key: 'scan_scheduler', value: state, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
}
function cleanAppSettings(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const settings = {};
  for (const [key, value] of Object.entries(input)) {
    if (!APP_SETTING_KEYS.has(key)) continue;
    if (key === 'cyborgMode' || key === 'notificationsEnabled') {
      if (typeof value === 'boolean') settings[key] = value;
    } else if (key === 'preferredTone') {
      if (['friendly_expert', 'direct_urgent', 'technical_detailed'].includes(value)) settings[key] = value;
    } else if (key === 'dailyEarningsGoal') {
      const number = Number(value);
      if (Number.isFinite(number) && number >= 0 && number <= 1_000_000_000) settings[key] = Math.round(number);
    } else {
      const number = Number(value);
      if (Number.isFinite(number) && number >= (key === 'defaultDiscountRate' ? 0 : 0) && number <= 100) settings[key] = Math.round(number);
    }
  }
  return settings;
}
async function appSettingsRoute(req, res, { env, fetchImpl, body }) {
  if (req.method === 'GET') {
    const rows = await supabaseRequest(SETTINGS_TABLE, { env, fetchImpl, query: `select=value&key=eq.${APP_SETTINGS_KEY}&limit=1` });
    return ok(res, { settings: cleanAppSettings(rows?.[0]?.value) || {} });
  }
  if (req.method !== 'PUT' && req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET or PUT to access app settings.');
  const settings = cleanAppSettings(body?.settings);
  if (!settings || !Object.keys(settings).length) return fail(res, 400, 'INVALID_SETTINGS', 'Provide at least one supported preference. Credentials and API keys are never stored by this route.');
  await supabaseRequest(SETTINGS_TABLE, {
    env, fetchImpl, method: 'POST', query: 'on_conflict=key',
    body: { key: APP_SETTINGS_KEY, value: settings, updated_at: new Date().toISOString() },
    prefer: 'resolution=merge-duplicates,return=minimal',
  });
  return ok(res, { settings });
}
async function schedulerRoute(req, res, { env, fetchImpl, body }) {
  const status = await latestCloudStatus(fetchImpl);
  if (req.method === 'GET') {
    const state = await loadScheduler(env, fetchImpl);
    return ok(res, { scheduler: {
      ...state,
      running: status?.phase === 'started',
      lastRunAt: status?.finished_at || null,
      lastResult: status?.phase === 'finished' ? (status.job_status === 'success' ? 'ok' : 'error') : null,
      lastError: status?.job_status && status.job_status !== 'success' ? 'The last scheduled scanner run did not complete successfully.' : null,
      scans: Number(status?.scan_count || 0),
      execution: 'GitHub Actions hourly schedule',
    } });
  }
  if (req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Use GET or POST.');
  const current = await loadScheduler(env, fetchImpl);
  const next = { ...current };
  if (body?.enabled !== undefined) {
    if (typeof body.enabled !== 'boolean') return fail(res, 400, 'INVALID_SCHEDULER', 'enabled must be a boolean.');
    next.enabled = body.enabled;
  }
  if (body?.intervalMinutes !== undefined) {
    const minutes = Number(body.intervalMinutes);
    if (!Number.isInteger(minutes) || minutes < 60 || minutes > 240) return fail(res, 400, 'INVALID_SCHEDULER', 'Vercel-backed scanning runs hourly; intervalMinutes must be 60, 120, 180, or 240.');
    next.intervalMinutes = minutes;
  }
  try { await saveScheduler(next, env, fetchImpl); }
  catch (error) {
    const failure = safeError(error);
    return fail(res, failure.status, failure.code, 'Scheduler settings were not saved to Supabase. No GitHub workflow settings were changed.');
  }
  const ghOptions = { env, fetchImpl };
  try {
    const { request, sha } = await readScanRequest(ghOptions);
    request.scheduler = { enabled: next.enabled, interval_minutes: next.intervalMinutes };
    await writeScanRequest(request, sha, ghOptions);
  } catch {
    return fail(res, 503, 'GITHUB_SCHEDULE_UPDATE_FAILED', 'Scheduler preference is saved in Supabase, but GitHub could not receive the workflow schedule update. Retry to synchronize the scanner.');
  }
  return ok(res, { scheduler: {
    ...next, running: false, lastRunAt: status?.finished_at || null,
    lastResult: status?.phase === 'finished' ? (status.job_status === 'success' ? 'ok' : 'error') : null,
    lastError: null, scans: Number(status?.scan_count || 0), execution: 'GitHub Actions hourly schedule',
  } });
}
async function dispatchScan(req, res, options) {
  if (req.method !== 'POST') return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Use POST to queue a scan.');
  const response = await githubRequest('actions/workflows/scanner-feed.yml/dispatches', {
    ...options, method: 'POST', body: { ref: 'main', inputs: { force: 'true' } },
  });
  if (response.status !== 204) {
    const status = response.status === 401 || response.status === 403 ? 503 : 502;
    return fail(res, status, status === 503 ? 'GITHUB_PERMISSION_DENIED' : 'GITHUB_DISPATCH_FAILED', status === 503 ? 'GitHub rejected workflow dispatch. Grant Actions: write to the Vercel GitHub token.' : 'GitHub did not queue the scanner workflow.');
  }
  return ok(res, { queued: true, message: `Scanner workflow queued on ${githubRepo(options.env)}. The published feed updates when the run finishes.` }, 202);
}

export function createVercelApiHandler({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  return async function vercelApiHandler(req, res) {
    const requestId = req.headers?.['x-vercel-id'] || `api-${Date.now().toString(36)}`;
    res.setHeader('x-request-id', String(requestId));
    res.setHeader('Cache-Control', 'no-store');
    const path = requestPath(req);
    const body = requestBody(req) || {};
    if (path !== 'health' && path !== 'bridge/cloud' && path !== 'bridge/status' && path !== 'jobs') {
      const denied = authFailure(req, env);
      if (denied) return json(res, denied.status, { success: false, code: denied.code, error: denied.error });
    }

    try {
      if (path === 'auth/config' && req.method === 'GET') {
        const apiToken = String(env.KONKLANCER_API_TOKEN || env.KONKLANCER_OWNER_TOKEN || '').trim();
        return ok(res, {
          apiToken: { enabled: Boolean(apiToken), required: Boolean(apiToken), header: 'x-api-token' },
          supabaseJwt: { enabled: Boolean(env.SUPABASE_JWT_SECRET || env.KONKLANCER_TRUST_SUPABASE_JWT === 'true'), signatureChecked: Boolean(String(env.SUPABASE_JWT_SECRET || '').trim()), trustUnsigned: env.KONKLANCER_TRUST_SUPABASE_JWT === 'true', header: 'authorization' },
        });
      }
      if (path === 'auth/telegram') {
        return await createTelegramAuthHandler({ env, fetchImpl })(req, res);
      }

      if (path === 'health') {
        const dbConfigured = Boolean(supabaseConfig(env));
        const ghConfigured = Boolean(githubToken(env));
        let databaseConnected = false;
        let databaseCode = null;
        if (dbConfigured) {
          try {
            await supabaseRequest(SETTINGS_TABLE, { env, fetchImpl, query: 'select=key&limit=1' });
            databaseConnected = true;
          } catch (error) {
            databaseCode = safeError(error).code;
          }
        } else databaseCode = 'SUPABASE_NOT_CONFIGURED';
        return json(res, databaseConnected ? 200 : 503, {
          success: databaseConnected,
          service: 'konklancer-vercel-api',
          runtime: 'vercel-functions',
          time: new Date().toISOString(),
          dependencies: { supabaseConfigured: dbConfigured, supabaseConnected: databaseConnected, scannerWorkflowConfigured: ghConfigured, databaseCode },
          apiAuth: { enabled: Boolean(env.KONKLANCER_API_TOKEN || env.KONKLANCER_OWNER_TOKEN), header: 'x-api-token' },
        });
      }

      if (path === 'settings') return await appSettingsRoute(req, res, { env, fetchImpl, body });

      if (path === 'bids' && req.method === 'GET') {
        const query = requestQuery(req);
        const filters = ['select=*', 'order=bid_at.desc', `limit=${Math.min(5000, Math.max(1, Number(query.get('limit') || 500)))}`];
        if (query.get('status')) {
          if (!validStatus(query.get('status'))) return fail(res, 400, 'INVALID_STATUS', 'Unsupported bid status.');
          filters.push(`status=eq.${encodeURIComponent(query.get('status'))}`);
        }
        if (query.get('projectId')) filters.push(`project_id=eq.${encodeURIComponent(query.get('projectId'))}`);
        const rows = await supabaseRequest(BID_TABLE, { env, fetchImpl, query: filters.join('&') });
        const bids = (Array.isArray(rows) ? rows : []).map(toBid);
        return ok(res, { count: bids.length, bids });
      }

      if (path === 'bids' && req.method === 'POST') {
        const projectId = String(body.projectId || '').trim();
        if (!projectId) return fail(res, 400, 'INVALID_PROJECT', 'projectId is required.');
        if (projectId.length > 300) return fail(res, 400, 'INVALID_PROJECT', 'projectId is too long.');
        const status = body.status === undefined ? 'sent' : validStatus(body.status);
        if (!status) return fail(res, 400, 'INVALID_STATUS', 'Unsupported bid status.');
        const budget = Number(body.budgetBid ?? 0);
        if (!Number.isFinite(budget) || budget < 0) return fail(res, 400, 'INVALID_BUDGET', 'budgetBid must be a non-negative number.');
        const bidAt = body.bidAt ? new Date(body.bidAt) : new Date();
        if (Number.isNaN(bidAt.valueOf())) return fail(res, 400, 'INVALID_DATE', 'bidAt must be a valid date.');
        const payload = {
          project_id: projectId, platform: String(body.platform || '').slice(0, 80), category: String(body.category || '').slice(0, 120),
          title: String(body.title || '').slice(0, 300), budget_bid: budget, bid_at: bidAt.toISOString(), status,
          outcome_at: status === 'sent' ? null : new Date().toISOString(), notes: String(body.notes || '').slice(0, 2000),
        };
        const rows = await supabaseRequest(BID_TABLE, { env, fetchImpl, method: 'POST', query: 'select=*', body: payload, prefer: 'return=representation' });
        if (Number.isFinite(Number(body.bidsAtSeen)) || body.budgetText) {
          await supabaseRequest(SEEN_TABLE, { env, fetchImpl, method: 'POST', query: 'on_conflict=project_id', body: { project_id: projectId, bids_at_seen: Number.isFinite(Number(body.bidsAtSeen)) ? Number(body.bidsAtSeen) : null, budget_text: String(body.budgetText || '').slice(0, 300), updated_at: new Date().toISOString() }, prefer: 'resolution=merge-duplicates,return=minimal' });
        }
        return ok(res, { bid: toBid(rows?.[0] || payload) }, 201);
      }

      const bidMatch = path.match(/^bids\/([^/]+)$/);
      if (bidMatch) {
        const id = decodeURIComponent(bidMatch[1]);
        if (req.method === 'PATCH') {
          const patch = {};
          if (body.status !== undefined) {
            const status = validStatus(body.status);
            if (!status) return fail(res, 400, 'INVALID_STATUS', 'Unsupported bid status.');
            patch.status = status;
            patch.outcome_at = status === 'sent' ? null : new Date().toISOString();
          }
          if (body.notes !== undefined) patch.notes = String(body.notes).slice(0, 2000);
          if (body.budgetBid !== undefined) {
            const amount = Number(body.budgetBid);
            if (!Number.isFinite(amount) || amount < 0) return fail(res, 400, 'INVALID_BUDGET', 'budgetBid must be a non-negative number.');
            patch.budget_bid = amount;
          }
          if (!Object.keys(patch).length) return fail(res, 400, 'EMPTY_UPDATE', 'Provide a status, notes, or budgetBid to update.');
          patch.updated_at = new Date().toISOString();
          const rows = await supabaseRequest(BID_TABLE, { env, fetchImpl, method: 'PATCH', query: `id=eq.${encodeURIComponent(id)}&select=*`, body: patch, prefer: 'return=representation' });
          if (!rows?.length) return fail(res, 404, 'BID_NOT_FOUND', 'No bid exists with that id.');
          return ok(res, { bid: toBid(rows[0]) });
        }
        if (req.method === 'DELETE') {
          const rows = await supabaseRequest(BID_TABLE, { env, fetchImpl, method: 'DELETE', query: `id=eq.${encodeURIComponent(id)}&select=id`, prefer: 'return=representation' });
          if (!rows?.length) return fail(res, 404, 'BID_NOT_FOUND', 'No bid exists with that id.');
          return ok(res, {});
        }
        return fail(res, 405, 'METHOD_NOT_ALLOWED', 'Use PATCH or DELETE for a bid.');
      }

      if (path === 'stats' && req.method === 'GET') {
        const query = requestQuery(req);
        const minSample = Number(query.get('minSample') || 30);
        if (!Number.isFinite(minSample) || minSample < 1 || minSample > 500) return fail(res, 400, 'INVALID_SAMPLE', 'minSample must be between 1 and 500.');
        const rows = await supabaseRequest(BID_TABLE, { env, fetchImpl, query: 'select=*&order=bid_at.desc&limit=5000' });
        return ok(res, { stats: computeBidStats((Array.isArray(rows) ? rows : []).map(toBid), { minSample }) });
      }

      if (path === 'alerts/status' && req.method === 'GET') {
        const bot = String(env.KONKLANCER_TELEGRAM_BOT_TOKEN || '').trim();
        const chat = String(env.KONKLANCER_TELEGRAM_CHAT_ID || '').trim();
        const thresholdRaw = Number(env.KONKLANCER_ALERT_THRESHOLD ?? 85);
        const threshold = Number.isFinite(thresholdRaw) ? Math.min(100, Math.max(0, thresholdRaw)) : 85;
        const enabled = Boolean(bot && chat);
        const reason = enabled ? null : !bot && !chat ? 'Telegram bot token and chat id are not configured in Vercel.' : !bot ? 'Telegram bot token is not configured in Vercel.' : 'Telegram chat id is not configured in Vercel.';
        return ok(res, { alerts: { enabled, threshold, reason, sentCount: 0 } });
      }

      if (path === 'bridge/cloud' && req.method === 'GET') {
        const [rawFeed, status] = await Promise.all([fetchPublishedFeed(fetchImpl), latestCloudStatus(fetchImpl)]);
        const cloudProjects = rawFeed.split(/\r?\n/).filter((line) => line.trim()).length;
        const configured = Boolean(githubToken(env));
        return ok(res, { enabled: true, repo: githubRepo(env), ref: 'main', hasToken: configured, canTriggerScan: configured, cloudProjects, status, message: configured ? 'Published feed and GitHub workflow dispatch are configured.' : 'Feed reads work; set KONKLANCER_GITHUB_TOKEN in Vercel to enable manual scans.' });
      }

      if (path === 'bridge/sync-feed' && req.method === 'POST') {
        const rawFeed = await fetchPublishedFeed(fetchImpl);
        const count = rawFeed.split(/\r?\n/).filter((line) => line.trim()).length;
        const status = await latestCloudStatus(fetchImpl);
        return ok(res, { ok: true, cloudProjects: count, totalProjects: count, written: false, status, message: `Latest published feed fetched: ${count} project records. Reload opportunities to see the update.` });
      }

      if (path === 'bridge/cloud-scan' || path === 'bridge/trigger-scan') return await dispatchScan(req, res, { env, fetchImpl });

      if (path === 'scheduler') return await schedulerRoute(req, res, { env, fetchImpl, body });

      if (path === 'bridge/status' && req.method === 'GET') {
        const [rawFeed, cloud, scheduler] = await Promise.all([fetchPublishedFeed(fetchImpl), latestCloudStatus(fetchImpl), loadScheduler(env, fetchImpl)]);
        const count = rawFeed.split(/\r?\n/).filter((line) => line.trim()).length;
        return ok(res, { status: {
          connected: true, source: 'scanner', scannedProjects: count, feedJobs: count,
          scannedAt: cloud?.finished_at || null, scannerBusy: cloud?.phase === 'started',
          scanPlatforms: 'parscoders,ponisha,karlancer', scanTelegram: true,
          cloudFeed: { enabled: true, repo: githubRepo(env), ref: 'main', hasToken: Boolean(githubToken(env)) },
          activePlatforms: [], inactivePlatforms: [], clientsCount: 0,
          scheduler: { ...scheduler, running: cloud?.phase === 'started', lastRunAt: cloud?.finished_at || null, lastResult: cloud?.phase === 'finished' ? (cloud.job_status === 'success' ? 'ok' : 'error') : null, lastError: null, scans: Number(cloud?.scan_count || 0), execution: 'GitHub Actions hourly schedule' },
        } });
      }

      return fail(res, 404, 'API_ROUTE_NOT_FOUND', `No Vercel API route handles /api/${path}.`);
    } catch (error) {
      const detail = safeError(error);
      return fail(res, detail.status, detail.code, detail.message);
    }
  };
}
