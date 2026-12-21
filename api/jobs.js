// SPEC-004 — same-origin published scanner feed for Vercel deployments.
// The scanner workflow owns collection; this function only reads its latest
// published JSONL and adapts it to the client /api/jobs contract.
import { fetchPublishedFeed } from '../src/services/publicFeed.ts';
import { buildFeed, describeCategories } from '../server/scannerBridge.ts';

const MAX_FEED_BYTES = 5_000_000;

export function parsePublishedProjects(raw) {
  const projects = [];
  const seen = new Set();
  for (const line of String(raw).split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      if (!row || typeof row.id !== 'string' || !row.id.trim() ||
          typeof row.title !== 'string' || !row.title.trim() || seen.has(row.id)) continue;
      seen.add(row.id);
      projects.push(row);
    } catch {
      // A malformed line must not break delivery of the rest of the feed.
    }
  }
  return projects;
}

export function createJobsHandler(fetchFeed = fetchPublishedFeed) {
  return async function jobsHandler(req, res) {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      return res.status(405).json({ success: false, error: 'Method not allowed.' });
    }
    try {
      const raw = await fetchFeed();
      if (Buffer.byteLength(raw, 'utf8') > MAX_FEED_BYTES) {
        return res.status(502).json({ success: false, error: 'Published scanner feed is too large.' });
      }
      const projects = parsePublishedProjects(raw);
      if (!projects.length) {
        return res.status(502).json({ success: false, error: 'Published scanner feed contains no valid projects.' });
      }
      const { jobs, scannedAt } = buildFeed(projects);
      res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=300, stale-while-revalidate=3600');
      res.setHeader('x-feed-source', 'published-scanner');
      if (req.method === 'HEAD') return res.status(200).end();
      return res.status(200).json({
        success: true,
        source: 'scanner',
        scannedAt,
        scannedProjects: projects.length,
        minScore: 0,
        categories: [],
        availableCategories: describeCategories(),
        categoryFilter: 'all',
        jobs,
      });
    } catch {
      // Do not expose upstream response bodies, headers or credentials.
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({
        success: false,
        source: 'scanner',
        error: 'Published scanner feed is temporarily unavailable. Retry shortly.',
      });
    }
  };
}

export default createJobsHandler();
