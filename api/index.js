// Vercel: every /api/... request is rewritten to this function (vercel.json "rewrites"; the pages come
// from public/) and goes to the same handler as `npm start`. A rewrite keeps the original path in req.url.
// Vercel's disk is temporary, so data lives in Redis when one is connected (src/store.js); without it,
// in /tmp until the instance stops (the Overview and Admin pages warn).
process.env.DATA_DIR ||= '/tmp/job-collector';
process.env.SITES_DB ||= '/tmp/job-collector/sites.json';

let handler;

export default async function vercelHandler(req, res) {
  handler ||= (await import('../src/server.js')).handleRequest;
  await handler(req, res);
}
