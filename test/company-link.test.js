// Company links for LinkedIn jobs (src/company-link.js): the company's own board (free), Apify's Career Site actor,
// then OpenAI web search with the link checked; badges/filters read match.companyLink. LinkedIn is never opened.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { isLinkedInJob, onJobBoard, pageNamesJob, wantsLink } from '../src/company-link.js';
import { filterMatches, facets } from '../src/queue-filter.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-clink-'));
let server; let admin; let carol; let dave;
const PROFILE = { label: 'LinkedIn jobs', fullName: 'Carol Example', email: 'carol.candidate@example.com', skills: 'react, node', workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', days: 30 };
const li = (n, slug) => `https://www.linkedin.com/jobs/view/${slug}-${n}`;
const CSV = 'title,company,url,location\n'
  + `"Backend Engineer, Node.js",Acme Cloud,${li(4100000001, 'backend-engineer-nodejs-at-acme-cloud')},"Dublin, Ireland"\n`
  + `"Senior Frontend Engineer, React",Cedar Analytics,${li(4100000002, 'senior-frontend-engineer-at-cedar-analytics')},"Denver, CO"\n`
  + `React Engineer 1,Birchwood Apps,${li(4100000003, 'react-engineer-1-at-birchwood-apps')},"Denver, CO"\n`
  + `Go Engineer,Nowhere Co,${li(4100000004, 'go-engineer-at-nowhere-co')},Remote\n`
  + 'Vue Developer,Birch,https://jobs.lever.co/birch/11111111-2222-3333-4444-555555555555,Remote\n';

before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0', MAX_PROFILES_PER_USER: '20',
  });
  for (const k of ['SERPAPI_KEY', 'BRAVE_API_KEY', 'APIFY_TOKEN', 'OPENAI_API_KEY', 'COMPANY_LINK', 'COMPANY_LINK_AI', 'COMPANY_LINK_APIFY']) delete process.env[k];
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
  [carol, dave] = [client(base), client(base)];
  for (const [c, name] of [[carol, 'carol'], [dave, 'dave']]) {
    assert.equal((await c.post('/api/auth/register', { name, email: `${name}@example.com`, password: `${name}-password-1`, agree: true })).status, 201);
  }
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) {
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' })).status, 200);
  }
  for (const [c, name] of [[carol, 'carol'], [dave, 'dave']]) {
    assert.equal((await c.post('/api/auth/login', { email: `${name}@example.com`, password: `${name}-password-1` })).status, 200);
  }
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('which jobs are looked up, and what counts as a job board', () => {
  assert.ok(isLinkedInJob({ url: 'https://www.linkedin.com/jobs/view/123' }));
  assert.ok(isLinkedInJob({ platform: 'linkedin', url: 'https://x.test' }));
  assert.ok(!isLinkedInJob({ url: 'https://boards.greenhouse.io/a/jobs/1' }));
  assert.ok(!wantsLink({ url: 'https://www.linkedin.com/jobs/view/1', companyUrl: 'https://jobs.lever.co/a/b' }), 'already has one');
  assert.ok(onJobBoard('https://www.linkedin.com/jobs/view/1') && onJobBoard('https://uk.indeed.com/viewjob') && !onJobBoard('https://careers.acme.com/jobs/1'));
  const job = { title: 'Senior React Engineer (Remote)', company: 'Acme Robotics' };
  assert.ok(pageNamesJob('<title>Senior React Engineer | Acme Robotics</title>', job));
  assert.ok(!pageNamesJob('Careers at Acme Robotics: see all our openings', job), 'a careers home page is not the job');
  assert.ok(!pageNamesJob('Senior React Engineer at Globex', job), 'another company');
});

test('LinkedIn jobs get the company link: board (free), Apify career sites, then OpenAI (checked); badges and filters', async () => {
  const { resolveSoon, resolveCompanyLinks } = await import('../src/company-link.js');
  let r = await carol.put('/api/me/keys', { apify: { key: 'apify_api_0123456789abcdefABCDEF' }, openai: { key: 'sk-proj-0123456789abcdefABCDEF' } });
  assert.equal(r.status, 200, r.body);
  const p = (await carol.post('/api/profiles', PROFILE)).json.profile;
  mockCalls.length = 0;
  r = await carol.post(`/api/profiles/${p.id}/import`, { text: CSV });
  assert.equal(r.json.added, 5, r.body);
  await resolveSoon(); // the background lookup the queueing started
  await resolveCompanyLinks(); // anything it left

  const all = (await carol.get(`/api/profiles/${p.id}/matches?limit=50`)).json;
  const by = (t) => all.matches.find((m) => m.job.title === t);
  const acme = by('Backend Engineer, Node.js');
  assert.deepEqual([acme.companyLink.state, acme.companyLink.via, acme.job.companyUrl],
    ['found', 'board', 'https://job-boards.greenhouse.io/acmecloud/jobs/9002'], JSON.stringify(acme.companyLink));
  const cedar = by('Senior Frontend Engineer, React');
  assert.deepEqual([cedar.companyLink.state, cedar.companyLink.via, cedar.job.companyUrl],
    ['found', 'apify', 'https://job-boards.greenhouse.io/cedaranalytics/jobs/7701'], JSON.stringify(cedar.companyLink));
  const birch = by('React Engineer 1');
  assert.deepEqual([birch.companyLink.state, birch.companyLink.via, birch.companyLink.checked, birch.job.companyUrl],
    ['found', 'openai', 'page', 'https://careers.birchwood.test/jobs/react-engineer-1'], JSON.stringify(birch.companyLink));
  const nowhere = by('Go Engineer');
  assert.equal(nowhere.companyLink.state, 'none');
  assert.ok(!nowhere.job.companyUrl);
  assert.match(nowhere.companyLink.why, /isn't this job/, 'a LinkedIn link from the AI is never kept');
  assert.equal(by('Vue Developer').companyLink, undefined, 'only LinkedIn jobs');

  // what was asked: one Apify run for the misses (company + title), OpenAI with job boards blocked; LinkedIn never opened
  const runs = mockCalls.filter((c) => c.url.includes('career-site-job-listing-api'));
  assert.equal(runs.length, 1);
  const input = JSON.parse(runs[0].body);
  assert.ok(input.organizationSearch.includes('Cedar Analytics') && input.titleSearch.some((t) => /Frontend Engineer, React/.test(t)), runs[0].body);
  const ai = mockCalls.filter((c) => c.url === 'https://api.openai.com/v1/responses').map((c) => JSON.parse(c.body));
  assert.equal(ai.length, 2, 'Birchwood and Nowhere');
  assert.equal(ai[0].tools[0].type, 'web_search');
  assert.ok(ai[0].tools[0].filters.blocked_domains.includes('linkedin.com'));
  assert.equal(ai[0].text.format.type, 'json_schema');
  assert.ok(!mockCalls.some((c) => c.host.endsWith('linkedin.com')), 'LinkedIn itself is never opened');

  // filters + facets (Review & apply): company link kinds and "linkedin+link" in the job sites
  const f = all.facets;
  assert.deepEqual([f.link.linkedin, f.link.found, f.link.listing, f.link.ai, f.link.none, f.link.unchecked], [4, 3, 2, 1, 1, 0]);
  assert.equal(f.platform['linkedin+link'], 3);
  const titles = async (q) => (await carol.get(`/api/profiles/${p.id}/matches?${q}`)).json.matches.map((m) => m.job.title).sort();
  assert.deepEqual(await titles('link=ai'), ['React Engineer 1']);
  assert.deepEqual(await titles('link=listing'), ['Backend Engineer, Node.js', 'Senior Frontend Engineer, React']);
  assert.deepEqual(await titles('link=none'), ['Go Engineer']);
  assert.deepEqual(await titles('platform=linkedin%2Blink'), ['Backend Engineer, Node.js', 'React Engineer 1', 'Senior Frontend Engineer, React']);

  // one job again (button), another member can't; non-LinkedIn refused
  r = await carol.post(`/api/matches/${nowhere.id}/company-link`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.companyLink.state, 'none');
  assert.equal((await dave.post(`/api/matches/${nowhere.id}/company-link`, {})).status, 404);
  assert.equal((await carol.post(`/api/matches/${by('Vue Developer').id}/company-link`, {})).status, 400);
});

test('older LinkedIn jobs: "Find company links" looks them up; without keys only the free board step runs', async () => {
  const { getDb } = await import('../src/store.js');
  const { resolveSoon } = await import('../src/company-link.js');
  const p = (await dave.post('/api/profiles', { ...PROFILE, label: 'Old ones' })).json.profile;
  process.env.COMPANY_LINK = 'off'; // queued before the feature: no lookup
  assert.equal((await dave.post(`/api/profiles/${p.id}/import`, { text: CSV })).json.added, 5);
  delete process.env.COMPANY_LINK;
  assert.ok(getDb().matches.filter((m) => m.profileId === p.id).every((m) => !m.companyLink));
  let f = (await dave.get(`/api/profiles/${p.id}/matches`)).json.facets;
  assert.equal(f.link.unchecked, 4);
  mockCalls.length = 0;
  const r = await dave.post(`/api/profiles/${p.id}/company-links`, {});
  assert.equal(r.json.queued, 4);
  await resolveSoon();
  const ms = getDb().matches.filter((m) => m.profileId === p.id && m.companyLink);
  assert.deepEqual(ms.map((m) => m.companyLink.state).sort(), ['found', 'none', 'none', 'none']);
  assert.match(ms.find((m) => m.job.company === 'Birchwood Apps').companyLink.why, /no OpenAI key/);
  assert.ok(!mockCalls.some((c) => c.host === 'api.apify.com' || c.host === 'api.openai.com'), 'no paid lookups without keys');
  f = (await dave.get(`/api/profiles/${p.id}/matches`)).json.facets;
  assert.equal(f.link.unchecked, 0);
});

test('queue filter helpers: link kinds', () => {
  const m = (link, extra = {}) => ({ job: { platform: 'linkedin', url: 'https://www.linkedin.com/jobs/view/1', ...extra }, status: 'new', companyLink: link });
  const items = [m({ state: 'found', via: 'board' }), m({ state: 'found', via: 'openai' }), m({ state: 'pending' }), m(undefined)];
  assert.equal(filterMatches(items, { link: 'found' }).length, 2);
  assert.equal(filterMatches(items, { link: 'pending' }).length, 1);
  assert.equal(filterMatches(items, { link: 'linkedin' }).length, 4);
  assert.deepEqual(facets(items).link, { linkedin: 4, found: 2, listing: 1, ai: 1, pending: 1, none: 0, unchecked: 1 });
});
