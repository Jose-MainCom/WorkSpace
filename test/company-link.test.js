// Company links for LinkedIn / Indeed jobs (src/company-link.js): the actor's apply link, the LinkedIn job page (Apify,
// johnvc job mode), the company's own board (free), then the project's Codex AI web search (the listing's description + URL) with the
// link checked; filters read match.companyLink.

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { isLinkedInJob, linkSite, onJobBoard, pageNamesJob, wantsLink } from '../src/company-link.js';
import { filterMatches, facets } from '../src/queue-filter.js';

const getDbMatches = async () => (await import('../src/store.js')).getDb().matches;

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-clink-'));
let server; let admin; let carol; let dave;
const PROFILE = { label: 'LinkedIn jobs', fullName: 'Carol Example', email: 'carol.candidate@example.com', skills: 'react, node', workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', days: 30 };
// the project's Custom AI endpoint (Codex), as .env sets it up (the mock host wants the x-team header)
const CODEX = { CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_API_KEY: 'sk-codex-0123456789abcdef', CUSTOM_AI_MODEL: 'gpt-mock-sol', CUSTOM_AI_WIRE: 'responses', CUSTOM_AI_EFFORT: 'high', CUSTOM_AI_HEADERS: '{"x-team":"jobs"}', CUSTOM_AI_LABEL: 'Codex' };
const codexCalls = (path = '/v1/responses') => mockCalls.filter((c) => c.url === `https://ai.example.test${path}` && /employer's OWN application page/.test(c.body)).map((c) => JSON.parse(c.body));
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
  for (const k of ['SERPAPI_KEY', 'BRAVE_API_KEY', 'APIFY_TOKEN', 'OPENAI_API_KEY', 'COMPANY_LINK', 'COMPANY_LINK_AI', 'COMPANY_LINK_APIFY', 'COMPANY_LINK_MODEL', 'COMPANY_LINK_EFFORT', ...Object.keys(CODEX)]) delete process.env[k];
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

test('LinkedIn jobs get the company link: the listing\'s apply link (Apify), the company board, then the Codex AI (checked); filters', async () => {
  Object.assign(process.env, CODEX);
  const { resolveSoon, resolveCompanyLinks } = await import('../src/company-link.js');
  const { runProfile } = await import('../src/autopilot.js');
  let r = await carol.put('/api/me/keys', { apify: { key: 'apify_api_0123456789abcdefABCDEF' }, openai: { key: 'sk-proj-0123456789abcdefABCDEF' } }); // an OpenAI key is NOT used
  assert.equal(r.status, 200, r.body);
  const p = (await carol.post('/api/profiles', PROFILE)).json.profile;
  mockCalls.length = 0;
  r = await carol.post(`/api/profiles/${p.id}/import`, { text: CSV });
  assert.equal(r.json.added, 5, r.body);
  await resolveSoon(); // the background lookup the queueing started
  await resolveCompanyLinks(); // anything it left

  let all = (await carol.get(`/api/profiles/${p.id}/matches?limit=50`)).json;
  let by = (t) => all.matches.find((m) => m.job.title === t);
  const acme = by('Backend Engineer, Node.js');
  assert.deepEqual([acme.companyLink.state, acme.companyLink.via, acme.job.companyUrl],
    ['found', 'board', 'https://job-boards.greenhouse.io/acmecloud/jobs/9002'], JSON.stringify(acme.companyLink));
  const birch = by('React Engineer 1');
  assert.deepEqual([birch.companyLink.state, birch.companyLink.via, birch.companyLink.checked, birch.job.companyUrl],
    ['found', 'ai', 'page', 'https://careers.birchwood.test/jobs/react-engineer-1'], JSON.stringify(birch.companyLink));
  assert.equal(birch.companyLink.who, 'Codex');
  const nowhere = by('Go Engineer');
  assert.equal(nowhere.companyLink.state, 'none');
  assert.ok(!nowhere.job.companyUrl);
  assert.match(nowhere.companyLink.why, /isn't this job/, 'a LinkedIn link from the AI is never kept');
  assert.equal(by('Senior Frontend Engineer, React').companyLink.state, 'none');
  assert.equal(by('Vue Developer').companyLink, undefined, 'only LinkedIn jobs');
  assert.ok(!mockCalls.some((c) => c.url.includes('career-site-job-listing-api')), 'the Career Site actor is never run');
  assert.ok(!mockCalls.some((c) => c.host === 'api.openai.com'), 'OpenAI\'s API is never used');
  const ai = codexCalls();
  assert.equal(ai.length, 3, 'Cedar, Birchwood and Nowhere');
  const sent = mockCalls.find((c) => c.url === 'https://ai.example.test/v1/responses');
  assert.deepEqual([sent.headers.Authorization, sent.headers['x-team']], [`Bearer ${CODEX.CUSTOM_AI_API_KEY}`, 'jobs']);
  assert.deepEqual([ai[0].model, ai[0].reasoning], ['gpt-mock-sol', { effort: 'low' }], 'a link lookup needs no deep reasoning');
  assert.equal(ai[0].tools[0].type, 'web_search');
  assert.ok(ai[0].tools[0].filters.blocked_domains.includes('linkedin.com'));
  assert.equal(ai[0].text.format.type, 'json_schema');
  assert.match(ai[0].input[0].content, /LinkedIn job URL \(for reference; it is not an answer\): https:\/\/www\.linkedin\.com\/jobs\/view\//);
  assert.ok(!mockCalls.some((c) => c.host.endsWith('linkedin.com')), 'LinkedIn itself is never opened');

  // filters + facets (Review & apply): company link kinds and "linkedin+link" in the job sites
  const f = all.facets;
  assert.deepEqual([f.link.linkedin, f.link.found, f.link.listing, f.link.ai, f.link.none, f.link.unchecked], [4, 2, 1, 1, 2, 0]);
  assert.equal(f.platform['linkedin+link'], 2);
  const titles = async (q) => (await carol.get(`/api/profiles/${p.id}/matches?${q}`)).json.matches.map((m) => m.job.title).sort();
  assert.deepEqual(await titles('link=ai'), ['React Engineer 1']);
  assert.deepEqual(await titles('link=listing'), ['Backend Engineer, Node.js']);
  assert.deepEqual(await titles('link=none'), ['Go Engineer', 'Senior Frontend Engineer, React']);
  assert.deepEqual(await titles('platform=linkedin%2Blink'), ['Backend Engineer, Node.js', 'React Engineer 1']);

  // jobs from the LinkedIn actors: the listing's own apply link is kept as found ("LinkedIn → company link"); an Easy
  // Apply job is looked up, and OpenAI gets its LinkedIn description + URL
  mockCalls.length = 0;
  const run = await runProfile(p.id, { reason: 'manual', waitMs: 20000 });
  assert.ok(run.added > 0, JSON.stringify(run));
  await resolveSoon();
  await resolveCompanyLinks();
  all = (await carol.get(`/api/profiles/${p.id}/matches?limit=200`)).json;
  by = (t) => all.matches.find((m) => m.job.title === t);
  // not repeated: a job the profile already has (the CSV's Acme Cloud job, under another link, title and company
  // spelling) and the copies the actors share are queued once
  const ids = all.matches.map((m) => String(m.job.url).match(/linkedin\.com\/jobs\/view\/(?:.*-)?(\d{6,})/)?.[1]).filter(Boolean);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'one queue entry per LinkedIn job');
  assert.ok(!all.matches.some((m) => m.job.company === 'Acme Cloud Inc.'), 'the Acme Cloud job the profile has is not queued again');
  const again = await runProfile(p.id, { reason: 'manual', waitMs: 20000 });
  assert.equal((await carol.get(`/api/profiles/${p.id}/matches?limit=200`)).json.matches.filter((m) => m.job.source === 'apify').length,
    all.matches.filter((m) => m.job.source === 'apify').length, `a second search adds none of them again (${JSON.stringify(again.added)})`);
  const lumen = by('Senior React Developer');
  assert.deepEqual([lumen.companyLink.state, lumen.companyLink.via, lumen.job.companyUrl, lumen.job.url],
    ['found', 'linkedin', 'https://job-boards.greenhouse.io/lumenretail/jobs/8801', 'https://www.linkedin.com/jobs/view/4200000001'], JSON.stringify(lumen.companyLink));
  assert.equal(by('Frontend Engineer, React').companyLink.via, 'linkedin');
  const harbor = by('Node.js Engineer');
  assert.equal(harbor.companyLink.state, 'none', JSON.stringify(harbor.companyLink));
  assert.deepEqual(harbor.companyLink.tried, ['board', 'ai']);
  const asked = codexCalls().map((b) => b.input[0].content);
  assert.ok(asked.some((x) => /Harbor Logistics/.test(x) && /LinkedIn job description:\n.*Node\.js and AWS services/s.test(x)), asked.join('\n---\n').slice(0, 2000));
  assert.ok(!asked.some((x) => /Lumen Retail/.test(x)), 'not asked when the listing had the link');
  // Rapid LinkedIn scraper (no apply link in its output, not Easy Apply): its LinkedIn job page, read by johnvc's actor
  // in job mode, has the employer's link
  const byCo = (c) => all.matches.find((m) => m.job.company === c);
  const orchid = byCo('Orchid Health');
  assert.deepEqual([orchid.companyLink.state, orchid.companyLink.via, orchid.companyLink.tried, orchid.job.companyUrl],
    ['found', 'linkedin', ['linkedin'], 'https://careers.orchidhealth.test/jobs/react-native-engineer'], JSON.stringify(orchid.companyLink));
  const pages = mockCalls.filter((c) => c.url.includes('johnvc~linkedin-job-search-scraper')).map((c) => JSON.parse(c.body)).filter((b) => b.search_mode === 'job');
  assert.ok(pages.some((b) => b.jobUrls.includes('https://www.linkedin.com/jobs/view/4400000001')), JSON.stringify(pages));
  assert.ok(!pages.some((b) => b.jobUrls.some((u) => /4200000002|4400000002/.test(u))), 'Easy Apply jobs: no page read');
  assert.equal(byCo('Quarry Labs').companyLink.via, 'linkedin', 'johnvc search + job page');
  assert.equal(by('Full Stack Developer (Node.js)').companyLink.state, 'none');
  // Indeed: the employer's apply link from the listing; Indeed Apply jobs go to the board, then OpenAI
  const summit = byCo('Summit Outdoor Co');
  assert.deepEqual([summit.companyLink.state, summit.companyLink.via, summit.companyLink.from, summit.job.companyUrl],
    ['found', 'indeed', 'indeed', 'https://job-boards.greenhouse.io/summitoutdoor/jobs/5501'], JSON.stringify(summit.companyLink));
  const prairie = byCo('Prairie Bank');
  assert.deepEqual([prairie.companyLink.state, prairie.companyLink.from, prairie.companyLink.tried], ['none', 'indeed', ['board', 'ai']], JSON.stringify(prairie.companyLink));
  assert.ok(asked.some((x) => /Prairie Bank/.test(x) && /Indeed job URL \(for reference; it is not an answer\): https:\/\/www\.indeed\.com\/viewjob/.test(x) && /Indeed job description:\n.*online banking/s.test(x)));
  assert.ok(!mockCalls.some((c) => /(^|\.)(linkedin|indeed)\.com$/.test(c.host)), 'LinkedIn and Indeed are never opened');
  const listed = (await carol.get(`/api/profiles/${p.id}/matches?link=listing`)).json.matches;
  assert.deepEqual(listed.map((m) => m.companyLink.via).sort(), ['board', 'indeed', 'linkedin', 'linkedin', 'linkedin', 'linkedin', 'linkedin', 'linkedin']); // + Tern (curious_coder), Juniper (bebity)
  const f2 = (await carol.get(`/api/profiles/${p.id}/matches?limit=200`)).json.facets;
  assert.equal(f2.link.indeed, 2);
  assert.equal(f2.platform['indeed+link'], 1);
  assert.deepEqual((await carol.get(`/api/profiles/${p.id}/matches?link=indeed`)).json.matches.map((m) => m.job.company).sort(), ['Prairie Bank', 'Summit Outdoor Co']);

  // one job again (button), another member can't; an Indeed job can be tried again; others refused
  r = await carol.post(`/api/matches/${nowhere.id}/company-link`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.companyLink.state, 'none');
  assert.equal((await dave.post(`/api/matches/${nowhere.id}/company-link`, {})).status, 404);
  assert.equal((await carol.post(`/api/matches/${by('Vue Developer').id}/company-link`, {})).status, 400);
  assert.equal((await carol.post(`/api/matches/${prairie.id}/company-link`, {})).status, 200);

  // a proxy without the web_search tool: 400 -> the plain tool -> no tool (answers checked all the same)
  process.env.CUSTOM_AI_MODEL = 'gpt-nosearch-mock';
  (await getDbMatches()).update(birch.id, { companyLink: { state: 'pending', from: 'linkedin' }, job: { ...birch.job, companyUrl: '' } });
  mockCalls.length = 0;
  r = await carol.post(`/api/matches/${birch.id}/company-link`, {});
  assert.deepEqual([r.json.companyLink.state, r.json.companyLink.via, r.json.companyLink.checked], ['found', 'ai', 'page'], JSON.stringify(r.json.companyLink));
  assert.deepEqual(codexCalls().map((b) => [b.tools?.[0]?.filters ? 'filtered' : b.tools?.[0]?.type || 'none', b.text?.format?.type || '']),
    [['filtered', 'json_schema'], ['web_search', ''], ['none', '']]);
  // the chat wire (no web search there)
  process.env.CUSTOM_AI_WIRE = 'chat';
  mockCalls.length = 0;
  r = await carol.post(`/api/matches/${nowhere.id}/company-link`, {});
  assert.equal(r.json.companyLink.state, 'none');
  assert.match(r.json.companyLink.why, /isn't this job.*could not search the web/);
  const chat = codexCalls('/v1/chat/completions');
  assert.equal(chat.length, 1);
  assert.equal(chat[0].response_format.type, 'json_schema');
  assert.match(chat[0].messages[1].content, /Go Engineer/);
  for (const k of Object.keys(CODEX)) delete process.env[k];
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
  assert.match(ms.find((m) => m.job.company === 'Birchwood Apps').companyLink.why, /no outside apply link.*the Codex AI isn't set up \(CUSTOM_AI_BASE_URL is not set/);
  assert.ok(!mockCalls.some((c) => ['api.apify.com', 'api.openai.com', 'ai.example.test'].includes(c.host)), 'no paid lookups without keys');
  f = (await dave.get(`/api/profiles/${p.id}/matches`)).json.facets;
  assert.equal(f.link.unchecked, 0);
});

test('Glassdoor jobs (no apply link from their actor): the company board, then the Codex AI with the Glassdoor description', async () => {
  const { resolveSoon, resolveCompanyLinks } = await import('../src/company-link.js');
  const gd = (n) => `https://www.glassdoor.com/job-listing/j?jl=${n}`;
  assert.equal(linkSite({ platform: 'glassdoor', url: gd(1010099990001) }), 'glassdoor');
  assert.equal(linkSite({ platform: 'glassdoor', url: 'https://www.glassdoor.com/Overview/Working-at-Acme.htm' }), '', 'a company page is no job');
  Object.assign(process.env, CODEX);
  // a new member (carol and dave already have these jobs from LinkedIn: they would not be added again)
  const erin = client(`http://127.0.0.1:${server.address().port}`);
  assert.equal((await erin.post('/api/auth/register', { name: 'erin', email: 'erin@example.com', password: 'erin-password-1', agree: true })).status, 201);
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' });
  assert.equal((await erin.post('/api/auth/login', { email: 'erin@example.com', password: 'erin-password-1' })).status, 200);
  const p = (await erin.post('/api/profiles', { ...PROFILE, label: 'Glassdoor jobs' })).json.profile;
  mockCalls.length = 0;
  const csv = 'title,company,url,location\n'
    + `React Engineer 1,Birchwood Apps,${gd(1010099990001)},"Denver, CO"\n`
    + `"Backend Engineer, Node.js",Acme Cloud,${gd(1010099990002)},"Dublin, Ireland"\n`;
  assert.equal((await erin.post(`/api/profiles/${p.id}/import`, { text: csv })).json.added, 2);
  await resolveSoon();
  await resolveCompanyLinks();
  const all = (await erin.get(`/api/profiles/${p.id}/matches?limit=50`)).json;
  const by = (t) => all.matches.find((m) => m.job.title === t);
  const birch = by('React Engineer 1');
  assert.deepEqual([birch.companyLink.state, birch.companyLink.via, birch.companyLink.from, birch.job.companyUrl],
    ['found', 'ai', 'glassdoor', 'https://careers.birchwood.test/jobs/react-engineer-1'], JSON.stringify(birch.companyLink));
  assert.deepEqual([by('Backend Engineer, Node.js').companyLink.via, by('Backend Engineer, Node.js').companyLink.from], ['board', 'glassdoor']);
  const ai = codexCalls();
  assert.equal(ai.length, 1, 'only the job its board didn\'t have');
  assert.match(ai[0].input[0].content, /Glassdoor job URL \(for reference; it is not an answer\): https:\/\/www\.glassdoor\.com\/job-listing\/j\?jl=1010099990001/);
  assert.match(ai[0].instructions, /LinkedIn, Indeed or Glassdoor/);
  assert.equal(all.facets.link.glassdoor, 2);
  assert.ok(!mockCalls.some((c) => c.host.endsWith('glassdoor.com') || c.url.includes('search_mode')), 'Glassdoor is never opened; no LinkedIn job-page run');
  for (const k of Object.keys(CODEX)) delete process.env[k];
});

test('queue filter helpers: link kinds', () => {
  const m = (link, extra = {}) => ({ job: { platform: 'linkedin', url: 'https://www.linkedin.com/jobs/view/1', ...extra }, status: 'new', companyLink: link });
  const items = [m({ state: 'found', via: 'board' }), m({ state: 'found', via: 'openai' }), m({ state: 'pending' }), m(undefined), m({ state: 'found', via: 'ai', who: 'Codex' })];
  assert.equal(filterMatches(items, { link: 'found' }).length, 3);
  assert.equal(filterMatches(items, { link: 'ai' }).length, 2, 'the Codex AI and older OpenAI finds');
  assert.equal(filterMatches(items, { link: 'pending' }).length, 1);
  assert.equal(filterMatches(items, { link: 'linkedin' }).length, 5);
  assert.deepEqual(facets(items).link, { linkedin: 5, indeed: 0, glassdoor: 0, found: 3, listing: 1, ai: 2, pending: 1, none: 0, unchecked: 1 });
});
