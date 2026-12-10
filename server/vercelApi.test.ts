import test from 'node:test';
import assert from 'node:assert/strict';
import { createVercelApiHandler } from '../shared/vercelApi.mjs';
import { PUBLIC_FEED_URL } from '../src/services/publicFeed';

const env = {
  SUPABASE_URL: 'https://example.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'test-only-secret-not-real',
  KONKLANCER_GITHUB_TOKEN: 'test-only-github-secret-not-real',
};
function responseRecorder() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    status(code: number) { this.statusCode = code; return this; },
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
    json(body: unknown) { this.headers['content-type'] = 'application/json; charset=utf-8'; this.body = body; return this; },
  };
}
async function invoke(handler: ReturnType<typeof createVercelApiHandler>, method: string, url: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = responseRecorder();
  await handler({ method, url, body, headers } as any, res as any);
  return res;
}
const dbBid = {
  id: '00000000-0000-4000-8000-000000000001', project_id: 'project-1', platform: 'Ponisha', category: 'dev',
  title: 'API implementation', budget_bid: 2500000, bid_at: '2026-12-09T12:00:00.000Z', status: 'sent', outcome_at: null, notes: '',
};

test('Vercel health is JSON, reports configured dependencies only, and never includes secret values', async () => {
  const handler = createVercelApiHandler({ env, fetchImpl: async (url) => {
    assert.match(String(url), /\/rest\/v1\/konklancer_settings\?select=key&limit=1/);
    return new Response('[]', { status: 200 });
  } });
  const res = await invoke(handler, 'GET', '/api/health');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.service, 'konklancer-vercel-api');
  assert.deepEqual(res.body.dependencies, { supabaseConfigured: true, supabaseConnected: true, scannerWorkflowConfigured: true, databaseCode: null });
  assert.doesNotMatch(JSON.stringify(res.body), /test-only-secret|test-only-github-secret/);
});

test('Vercel app settings persist only approved non-secret preferences in Supabase', async () => {
  let saved: any;
  const handler = createVercelApiHandler({ env, fetchImpl: async (url, init) => {
    assert.match(String(url), /\/rest\/v1\/konklancer_settings/);
    if (init?.method === 'POST') {
      saved = JSON.parse(String(init.body));
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify([{ key: 'app_preferences', value: { defaultDiscountRate: 24, cyborgMode: false, apiToken: 'must-not-return' } }]), { status: 200 });
  } });
  const write = await invoke(handler, 'PUT', '/api/settings', { settings: { defaultDiscountRate: 24, cyborgMode: false, apiToken: 'must-not-store', customLLM: { apiKey: 'must-not-store' } } });
  assert.equal(write.statusCode, 200);
  assert.deepEqual(saved.value, { defaultDiscountRate: 24, cyborgMode: false });
  const read = await invoke(handler, 'GET', '/api/settings');
  assert.deepEqual(read.body.settings, { defaultDiscountRate: 24, cyborgMode: false });
  assert.doesNotMatch(JSON.stringify(read.body), /must-not-return|apiToken/);
});

test('Vercel bids API maps Supabase rows to the existing client contract', async () => {
  const handler = createVercelApiHandler({
    env,
    fetchImpl: async (url) => {
      assert.match(String(url), /\/rest\/v1\/konklancer_bids\?/);
      return new Response(JSON.stringify([dbBid]), { status: 200 });
    },
  });
  const res = await invoke(handler, 'GET', '/api/bids?status=sent');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 1);
  assert.deepEqual(res.body.bids[0], {
    id: dbBid.id, projectId: 'project-1', platform: 'Ponisha', category: 'dev', title: 'API implementation',
    budgetBid: 2500000, bidAt: dbBid.bid_at, status: 'sent', outcomeAt: null, notes: '',
  });
});

test('Vercel bids API validates writes before calling Supabase', async () => {
  let calls = 0;
  const handler = createVercelApiHandler({ env, fetchImpl: async () => { calls += 1; throw new Error('unexpected'); } });
  const missing = await invoke(handler, 'POST', '/api/bids', { title: 'missing id' });
  assert.equal(missing.statusCode, 400);
  assert.equal(missing.body.code, 'INVALID_PROJECT');
  const badStatus = await invoke(handler, 'POST', '/api/bids', { projectId: 'p1', status: 'maybe' });
  assert.equal(badStatus.statusCode, 400);
  assert.equal(badStatus.body.code, 'INVALID_STATUS');
  assert.equal(calls, 0);
});

test('Vercel bid create uses PostgREST and returns the normal record shape', async () => {
  const handler = createVercelApiHandler({ env, fetchImpl: async (url, init) => {
    assert.equal(init?.method, 'POST');
    assert.match(String(url), /\/rest\/v1\/konklancer_bids\?select=\*/);
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.project_id, 'p1');
    return new Response(JSON.stringify([{ ...dbBid, project_id: 'p1', status: 'sent' }]), { status: 201 });
  } });
  const res = await invoke(handler, 'POST', '/api/bids', { projectId: 'p1', title: 'Build API', budgetBid: 2500000 });
  assert.equal(res.statusCode, 201);
  assert.equal(res.body.bid.projectId, 'p1');
  assert.equal(res.body.bid.status, 'sent');
});

test('Vercel reports missing Supabase credentials as an actionable JSON 503, not an HTML error', async () => {
  const res = await invoke(createVercelApiHandler({ env: {}, fetchImpl: async () => { throw new Error('no call expected'); } }), 'GET', '/api/bids');
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'SUPABASE_NOT_CONFIGURED');
  assert.match(res.body.error, /Supabase server credentials/);
});

test('Vercel mutations honor the configured API token', async () => {
  const handler = createVercelApiHandler({ env: { ...env, KONKLANCER_API_TOKEN: 'owner-token-123' }, fetchImpl: async () => { throw new Error('must not call'); } });
  const denied = await invoke(handler, 'POST', '/api/bids', { projectId: 'p1' });
  assert.equal(denied.statusCode, 401);
  const allowed = await invoke(handler, 'POST', '/api/bids', { projectId: '' }, { 'x-api-token': 'owner-token-123' });
  assert.equal(allowed.statusCode, 400);
});

test('Vercel scan dispatch only reports queued after GitHub returns 204 and never leaks its token', async () => {
  let called = false;
  const handler = createVercelApiHandler({ env, fetchImpl: async (url, init) => {
    called = true;
    assert.match(String(url), /actions\/workflows\/scanner-feed\.yml\/dispatches$/);
    assert.equal(init?.method, 'POST');
    assert.deepEqual(JSON.parse(String(init?.body)), { ref: 'main', inputs: { force: 'true' } });
    return new Response(null, { status: 204 });
  } });
  const res = await invoke(handler, 'POST', '/api/bridge/trigger-scan');
  assert.equal(called, true);
  assert.equal(res.statusCode, 202);
  assert.equal(res.body.queued, true);
  assert.doesNotMatch(JSON.stringify(res.body), /test-only-github-secret/);
});

test('Vercel scan dispatch fails clearly when the Vercel GitHub secret is missing', async () => {
  const res = await invoke(createVercelApiHandler({ env: {}, fetchImpl: async () => { throw new Error('must not call'); } }), 'POST', '/api/bridge/cloud-scan');
  assert.equal(res.statusCode, 503);
  assert.equal(res.body.code, 'GITHUB_TOKEN_MISSING');
  assert.match(res.body.error, /KONKLANCER_GITHUB_TOKEN/);
});

test('Vercel feed operations use the published feed URL and return its real record count', async () => {
  const status = { phase: 'finished', job_status: 'success', finished_at: '2026-12-09T12:00:00Z' };
  const feed = '{"id":"one","source":"ponisha","title":"Job one","url":"https://ponisha.ir/one"}\n{"id":"two","source":"karlancer","title":"Job two","url":"https://karlancer.com/two"}\n';
  const handler = createVercelApiHandler({ env, fetchImpl: async (url) => {
    if (String(url) === PUBLIC_FEED_URL) return new Response(feed, { status: 200 });
    if (String(url) === 'https://raw.githubusercontent.com/reARbitRA/konklancer2/main/scanner/cloud-status.json') return new Response(JSON.stringify(status), { status: 200 });
    throw new Error(`unexpected URL: ${url}`);
  } });
  const res = await invoke(handler, 'GET', '/api/bridge/cloud');
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.cloudProjects, 2);
  assert.equal(res.body.status.phase, 'finished');
});

test('Vercel bridge returns JSON 404 for unknown routes', async () => {
  const res = await invoke(createVercelApiHandler({ env }), 'GET', '/api/not-a-route');
  assert.equal(res.statusCode, 404);
  assert.equal(res.body.code, 'API_ROUTE_NOT_FOUND');
  assert.match(res.headers['content-type'] || '', /json/);
});
