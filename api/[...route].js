// Vercel: every /api/... request lands here (the pages come from public/, see vercel.json) and goes to
// the same handler as `npm start`. Vercel's disk is temporary, so data lives in Redis when one is
// connected (src/store.js); without it, in /tmp until the instance stops (the admin page warns).
process.env.DATA_DIR ||= '/tmp/job-collector';
process.env.SITES_DB ||= '/tmp/job-collector/sites.json';

let handler;

export default async function vercelHandler(req, res) {
  // Vercel adds the catch-all segment as a query parameter (route / ...route): drop it.
  const u = new URL(req.url, 'http://localhost');
  if (u.searchParams.has('route') || u.searchParams.has('...route')) {
    u.searchParams.delete('route');
    u.searchParams.delete('...route');
    req.url = u.pathname + (u.search || '');
  }
  handler ||= (await import('../src/server.js')).handleRequest;
  await handler(req, res);
}
