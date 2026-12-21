import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobsHandler, parsePublishedProjects } from '../api/jobs.js';

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {} as Record<string, string>,
    body: undefined as any,
    ended: false,
    status(code: number) { this.statusCode = code; return this; },
    setHeader(name: string, value: string) { this.headers[name.toLowerCase()] = value; },
    json(body: unknown) { this.body = body; return this; },
    end() { this.ended = true; return this; },
  };
}

const row = (id: string, title: string) => JSON.stringify({
  id, source: 'ponisha', title, url: `https://ponisha.ir/project/${id}`,
  summary: 'یک پروژه واقعی', scraped_at: '2026-12-09T10:00:00Z',
});

test('published feed parser skips malformed lines and duplicate/invalid records', () => {
  const parsed = parsePublishedProjects([
    row('one', 'پروژه اول'), '{broken', row('one', 'تکراری'),
    JSON.stringify({ id: 'missing-title' }), row('two', 'پروژه دوم'),
  ].join('\n'));
  assert.deepEqual(parsed.map((item) => item.id), ['one', 'two']);
});

test('Vercel jobs API returns the SPEC-004 scanner feed shape and cache headers', async () => {
  const handler = createJobsHandler(async () => [row('one', 'ترجمه متن'), '{broken', row('two', 'طراحی لوگو')].join('\n'));
  const res = responseRecorder();
  await handler({ method: 'GET' } as any, res as any);
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.source, 'scanner');
  assert.equal(res.body.scannedProjects, 2);
  assert.equal(res.body.jobs.length, 2);
  assert.ok(res.body.availableCategories.length > 0);
  assert.equal(res.headers['cache-control'], 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600');
  assert.equal(res.headers['x-feed-source'], 'published-scanner');
});

test('Vercel jobs API fails with a sanitized 502 when publication is unavailable or empty', async () => {
  const unavailable = responseRecorder();
  await createJobsHandler(async () => { throw new Error('upstream private body'); })({ method: 'GET' } as any, unavailable as any);
  assert.equal(unavailable.statusCode, 502);
  assert.doesNotMatch(JSON.stringify(unavailable.body), /private body/);
  assert.equal(unavailable.headers['cache-control'], 'no-store');

  const empty = responseRecorder();
  await createJobsHandler(async () => '{bad json}')({ method: 'GET' } as any, empty as any);
  assert.equal(empty.statusCode, 502);
  assert.match(empty.body.error, /no valid projects/);
});

test('Vercel jobs API rejects non-read methods', async () => {
  const res = responseRecorder();
  await createJobsHandler(async () => { throw new Error('must not fetch'); })({ method: 'POST' } as any, res as any);
  assert.equal(res.statusCode, 405);
  assert.equal(res.headers.allow, 'GET, HEAD');
});

test('scheduled scanner cadence is hourly', async () => {
  const { readFile } = await import('node:fs/promises');
  const workflow = await readFile(new URL('../.github/workflows/scanner-feed.yml', import.meta.url), 'utf8');
  assert.match(workflow, /cron:\s*'17 \* \* \* \*'/);
});
