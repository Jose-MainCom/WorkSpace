// Runs the web service with fake job data — no internet needed. `npm run demo`
import { installMockFetch } from './mock-fetch.js';
installMockFetch();
// Fake keys so the demo also shows the Google-for-Jobs sources (Indeed / ZipRecruiter links).
process.env.JSEARCH_API_KEY ||= 'demo';
process.env.SERPAPI_KEY ||= 'demo';
process.env.SERPER_API_KEY ||= 'demo'; // Google web search for wider searches (canned results)
process.env.ZIPRECRUITER_API_KEY ||= 'demo';
// key APIs (canned results): Active Jobs DB, USAJOBS, Jooble, Findwork
process.env.FANTASTIC_JOBS_API_KEY ||= 'demo';
process.env.APIFY_TOKEN ||= 'demo';
process.env.USAJOBS_API_KEY ||= 'demo';
process.env.USAJOBS_EMAIL ||= 'demo@example.com';
process.env.JOOBLE_API_KEY ||= 'demo';
process.env.FINDWORK_API_KEY ||= 'demo';
// Demo site list + a throwaway DB, so the demo never touches data/sites.json.
const here = new URL('.', import.meta.url).pathname;
process.env.SITES_SEED = `${here}sites.demo.json`;
const tmp = (await import('node:os')).tmpdir();
process.env.SITES_DB = `${tmp}/job-collector-demo-sites.json`;
// Throwaway accounts/profiles too, with a demo admin login.
process.env.DATA_DIR = `${tmp}/job-collector-demo-data`;
process.env.ADMIN_EMAIL ||= 'admin@demo.local';
process.env.ADMIN_PASSWORD ||= 'demo-password';
const { createServer } = await import('../src/server.js');
const port = Number(process.env.PORT || 3000);
createServer().listen(port, () => {
  console.log(`DEMO (fake data) at http://localhost:${port}`);
  console.log(`Log in as ${process.env.ADMIN_EMAIL} / ${process.env.ADMIN_PASSWORD}`);
});
