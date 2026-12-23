// A customer's own search API keys (Settings → Gmail & account): Brave and Adzuna keys, stored sealed,
// used only for that customer's searches and autopilot runs, never sent back.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { KEYS, apiKey, adzunaCreds, keysView, quotaFromHeaders } from '../src/user-keys.js';
import { webProvider } from '../src/sources/websearch.js';
import { flushDb } from '../src/store.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-keys-'));
const BRAVE = 'brave0123456789abcdef0123456789abcd';
const AZ_ID = 'a1b2c3d4';
const AZ_KEY = 'adzunakey0123456789abcdef01234567';
let server; let alice; let bob; let carol;

before(async () => {
  installMockFetch();
  for (const k of ['BRAVE_API_KEY', 'SERPAPI_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY', 'WEB_SEARCH_PROVIDER',
    'FANTASTIC_JOBS_API_KEY', 'JOOBLE_API_KEY', 'APIFY_TOKEN', 'APIFY_ACTOR', 'APIFY_ACTORS', 'APIFY_JOBS_LIMIT', 'APIFY_WEB_SEARCH']) delete process.env[k];
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0',
  });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
  [alice, bob, carol] = [client(base), client(base), client(base)];
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob'], [carol, 'carol']]) {
    assert.equal((await c.post('/api/auth/register', { name, email: `${name}@example.com`, password: `${name}-password-1`, agree: true })).status, 201);
  }
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) {
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' })).status, 200);
  }
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob'], [carol, 'carol']]) {
    assert.equal((await c.post('/api/auth/login', { email: `${name}@example.com`, password: `${name}-password-1` })).status, 200);
  }
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('search options: the customer\'s key comes first, then the server\'s', () => {
  const opts = { [KEYS]: { BRAVE_API_KEY: 'mine' } };
  assert.equal(webProvider({}), null);
  assert.equal(webProvider(opts), 'brave');
  assert.equal(apiKey(opts, 'BRAVE_API_KEY'), 'mine');
  process.env.SERPAPI_KEY = 'server';
  try {
    assert.equal(webProvider({}), 'serpapi');
    assert.equal(webProvider(opts), 'brave', 'own key wins over the server\'s provider');
  } finally { delete process.env.SERPAPI_KEY; }
  assert.equal(adzunaCreds({}), null);
  assert.equal(adzunaCreds({ [KEYS]: { ADZUNA_APP_ID: 'id' } }), null, 'needs both halves');
  assert.deepEqual(adzunaCreds({ [KEYS]: { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'k' } }), { id: 'id', key: 'k', own: true });
  assert.equal(JSON.stringify(opts), '{}', 'keys never end up in JSON');
  // a key sealed with another secret can't be read: it has to be entered again
  const v = keysView({ apiKeys: { BRAVE_API_KEY: 'v1.aaaa.bbbb.cccc' } });
  assert.deepEqual([v.brave.set, v.brave.unreadable], [false, true]);
});

test('save, validate and show keys (never sent back in full, stored encrypted)', async () => {
  let r = await alice.get('/api/me/keys');
  assert.deepEqual([r.json.keys.brave.set, r.json.keys.brave.server, r.json.keys.adzuna.set], [false, false, false]);

  assert.equal((await alice.put('/api/me/keys', { adzuna: { appId: AZ_ID } })).status, 400, 'Adzuna needs both');
  assert.equal((await alice.put('/api/me/keys', { brave: { key: 'has spaces in it' } })).status, 400);

  r = await alice.put('/api/me/keys', { brave: { key: ` BRAVE_API_KEY="${BRAVE}" ` } });
  assert.equal(r.status, 200);
  assert.equal(r.json.keys.brave.set, true);
  assert.equal(r.json.keys.brave.hint.key, BRAVE.slice(-4));
  assert.ok(!r.body.includes(BRAVE));
  r = await alice.put('/api/me/keys', { adzuna: { appId: AZ_ID, appKey: AZ_KEY } });
  assert.equal(r.json.keys.adzuna.set, true);
  assert.equal(r.json.keys.brave.set, true, 'a service left out is kept');
  assert.ok(!r.body.includes(AZ_KEY));

  r = await alice.get('/api/me');
  assert.ok(!r.body.includes(BRAVE) && !r.body.includes('apiKeys'), '/api/me shows nothing of them');
  assert.equal((await bob.get('/api/me/keys')).json.keys.brave.set, false, 'keys are per account');

  flushDb();
  for (const f of readdirSync(tmp)) {
    const p = path.join(tmp, f);
    if (!statSync(p).isFile()) continue;
    const text = readFileSync(p, 'utf8');
    assert.ok(!text.includes(BRAVE) && !text.includes(AZ_KEY), `${f} holds a key in the clear`);
  }
});

test('the customer\'s searches use their keys; other customers\' don\'t', async () => {
  mockCalls.length = 0;
  let r = await alice.get('/api/search?stack=react&depth=wide&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  assert.ok(!r.body.includes(BRAVE) && !r.body.includes(AZ_KEY), 'keys never in the response');
  const web = r.json.status.find((s) => s.source === 'websearch');
  assert.ok(web.ok, JSON.stringify(web));
  assert.match(web.note, /via brave \(your key\)/);
  const braveCalls = mockCalls.filter((c) => c.host === 'api.search.brave.com');
  assert.ok(braveCalls.length > 0);
  assert.ok(braveCalls.every((c) => c.headers['X-Subscription-Token'] === BRAVE));
  const az = r.json.status.find((s) => s.source === 'adzuna');
  assert.deepEqual([az.ok, az.count], [true, 2]);
  const azCall = mockCalls.find((c) => c.host === 'api.adzuna.com');
  assert.equal(new URL(azCall.url).searchParams.get('app_id'), AZ_ID);
  assert.ok(r.json.jobs.some((j) => j.source === 'adzuna'));

  const sources = (await alice.get('/api/sources')).json;
  assert.deepEqual(['websearch', 'adzuna'].map((n) => sources.find((s) => s.name === n).enabled), [true, true]);

  // Bob has no keys and the server none: his searches skip both, even with Alice's results cached
  mockCalls.length = 0;
  r = await bob.get('/api/search?stack=react&depth=wide&work=remote,hybrid,onsite');
  for (const n of ['websearch', 'adzuna']) {
    // no longer offered to customers in Settings (2026-12-22): the reason no longer says to add one there
    assert.match(r.json.status.find((s) => s.source === n).skipped, /^no API key/);
    assert.doesNotMatch(r.json.status.find((s) => s.source === n).skipped, /Settings/);
  }
  assert.ok(!r.json.jobs.some((j) => j.source === 'adzuna' || j.source === 'websearch'));
  assert.equal(mockCalls.filter((c) => c.host === 'api.search.brave.com' || c.host === 'api.adzuna.com').length, 0);
  const bobSources = (await bob.get('/api/sources')).json;
  assert.deepEqual(['websearch', 'adzuna'].map((n) => bobSources.find((s) => s.name === n).enabled), [false, false]);
});

test('autopilot runs of the customer\'s profiles use their keys', async () => {
  const p = (await alice.post('/api/profiles', { label: 'React', fullName: 'Alice Example', email: 'alice.candidate@example.com', skills: 'react', workTypes: ['remote', 'hybrid', 'onsite'], country: 'us' })).json.profile;
  mockCalls.length = 0;
  const r = await alice.post(`/api/profiles/${p.id}/run`, {});
  assert.equal(r.status, 200);
  const web = r.json.run.sources.find((s) => s.source === 'websearch');
  assert.match(web.note, /your key/);
  assert.ok(mockCalls.filter((c) => c.host === 'api.search.brave.com').every((c) => c.headers['X-Subscription-Token'] === BRAVE));
});

test('quota headers: Brave only with a monthly quota', () => {
  assert.deepEqual(quotaFromHeaders('brave', new Headers({ 'X-RateLimit-Limit': '1, 2000', 'X-RateLimit-Remaining': '0, 1890' })),
    { remaining: 1890, limit: 2000, period: 'month' });
  assert.equal(quotaFromHeaders('brave', new Headers({ 'X-RateLimit-Limit': '50, 0', 'X-RateLimit-Remaining': '49, 0' })), null, 'no monthly quota');
  assert.equal(quotaFromHeaders('adzuna', new Headers({})), null);
});

test('every job-search key: listed, used for the customer, usage counted, credits left shown', async () => {
  const SA = 'serpapikey0123456789abcdef';
  let r = await alice.put('/api/me/keys', { serpapi: { key: SA } });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.keys), ['serpapi', 'adzuna', 'brave', 'fantastic', 'jooble', 'apify', 'anthropic', 'gemini', 'groq', 'openrouter', 'apikeyfan', 'openai', 'xai', 'mistral', 'deepseek']);
  // retired from Settings (still listed, so a saved key can be removed): the page shows them only while one is saved
  assert.deepEqual(Object.entries(r.json.keys).filter(([, k]) => k.retired).map(([s]) => s), ['serpapi', 'adzuna', 'brave', 'fantastic', 'jooble']);
  assert.ok(Object.values(r.json.keys).every((k) => k.label && k.adds && k.free && k.fields));

  mockCalls.length = 0;
  r = await alice.get('/api/search?stack=vue&work=remote,hybrid,onsite');
  assert.ok(!r.body.includes(SA));
  assert.ok(r.json.status.find((x) => x.source === 'serpapi').ok);
  const sp = mockCalls.filter((c) => c.host === 'serpapi.com' && c.url.includes('google_jobs'));
  assert.ok(sp.length && sp.every((c) => new URL(c.url).searchParams.get('api_key') === SA));

  r = await alice.get('/api/me/keys');
  const { serpapi } = r.json.keys;
  assert.deepEqual([serpapi.usage.quota.remaining, serpapi.usage.quota.limit, serpapi.usage.quota.from], [240, 250, 'account'], 'SerpApi Account API');
  assert.equal(serpapi.usage.calls, sp.length);
  assert.ok(mockCalls.some((c) => c.url.startsWith('https://serpapi.com/account.json')));
  assert.ok(!r.body.includes(SA));

  // Bob has none of these keys and the server neither
  r = await bob.get('/api/search?stack=vue&work=remote,hybrid,onsite');
  assert.match(r.json.status.find((x) => x.source === 'serpapi').skipped, /^no API key \(SERPAPI_KEY\)$/);

  // a new key starts counting again
  r = await alice.put('/api/me/keys', { serpapi: { key: `${SA}x` } });
  assert.equal(r.json.keys.serpapi.usage, null);
  r = await alice.post('/api/me/keys/test', { service: 'serpapi' });
  assert.match(r.json.note, /240 of 250 searches left/);
  await alice.put('/api/me/keys', { serpapi: { key: '' } });
});

test('test and remove keys', async () => {
  let r = await alice.post('/api/me/keys/test', { service: 'brave' });
  assert.equal(r.status, 200);
  assert.match(r.json.note, /Brave Search works/);
  r = await alice.post('/api/me/keys/test', { service: 'adzuna' });
  assert.match(r.json.note, /Adzuna works \(2 US/);
  assert.equal((await bob.post('/api/me/keys/test', { service: 'brave' })).status, 400, 'nothing saved');

  r = await alice.put('/api/me/keys', { brave: { key: '' }, adzuna: { appId: '', appKey: '' } });
  assert.deepEqual([r.json.keys.brave.set, r.json.keys.adzuna.set], [false, false]);
  assert.equal((await alice.get('/api/sources')).json.find((s) => s.name === 'websearch').enabled, false);
});

test('US job APIs (Active Jobs DB, Jooble): saved, used for searches, checked', async () => {
  const FJ = 'fantastickey0123456789';
  const JO = 'joobleSecretKey0123456789';
  let r = await bob.put('/api/me/keys', { fantastic: { key: FJ }, jooble: { key: JO } });
  assert.equal(r.status, 200, r.body);
  assert.ok(['fantastic', 'jooble'].every((k) => r.json.keys[k].set));

  mockCalls.length = 0;
  r = await bob.get('/api/search?stack=react,node&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  for (const n of ['fantastic', 'jooble']) assert.ok(r.json.status.find((x) => x.source === n).ok, n);
  assert.ok(!r.body.includes(FJ) && !r.body.includes(JO));
  const fj = mockCalls.filter((c) => c.host === 'data.fantastic.jobs');
  assert.equal(fj.length, 1, 'one request for all the skills (billed per job)');
  assert.equal(fj[0].headers.Authorization, `Bearer ${FJ}`);
  const q = new URL(fj[0].url).searchParams;
  assert.deepEqual([q.get('title'), q.get('location'), q.get('limit'), q.get('time_frame')], ['react OR node', '"United States"', '50', '7d']);
  const jo = mockCalls.find((c) => c.host === 'jooble.org');
  assert.equal(jo.method, 'POST');
  assert.deepEqual(JSON.parse(jo.body).location, 'United States');

  // the jobs: career-site links (Greenhouse / Lever forms), yearly salaries, work types
  const by = (src) => r.json.jobs.filter((j) => j.source === src);
  const nw = by('fantastic').find((j) => j.company === 'Northwind Health');
  assert.deepEqual([nw.url, nw.workType, nw.salaryMin, nw.platform], ['https://job-boards.greenhouse.io/northwind/jobs/5501', 'hybrid', 150000, 'greenhouse']);
  const tw = by('fantastic').find((j) => j.company === 'Tidewater Payments');
  assert.deepEqual([tw.workType, tw.salaryMin, tw.salaryMax], ['remote', 145600, 145600], '$70 an hour');
  assert.ok(by('jooble').some((j) => j.title === 'React Developer' && j.salaryMin === 95000 && j.url.startsWith('https://jooble.org/')));

  r = await bob.get('/api/me/keys');
  assert.deepEqual([r.json.keys.fantastic.usage.quota.remaining, r.json.keys.fantastic.usage.quota.limit, r.json.keys.fantastic.usage.quota.unit], [448, 500, 'jobs']);
  assert.ok(r.json.keys.jooble.usage.calls >= 1);

  // Check buttons
  for (const [svc, re] of [['fantastic', /Active Jobs DB works: 448 of 500 jobs left/], ['jooble', /Jooble works \(2 US/]]) {
    r = await bob.post('/api/me/keys/test', { service: svc });
    assert.equal(r.status, 200, r.body);
    assert.match(r.json.note, re);
  }
  // a refused Jooble key: the error never shows the key (it sits in Jooble's URL)
  await bob.put('/api/me/keys', { jooble: { key: 'bad-jooble-secret-99' } });
  r = await bob.post('/api/me/keys/test', { service: 'jooble' });
  assert.equal(r.status, 400);
  assert.ok(!r.body.includes('bad-jooble-secret-99'), r.body);
  r = await bob.get('/api/search?stack=vue&work=remote,hybrid,onsite');
  assert.ok(!r.body.includes('bad-jooble-secret-99'));
  assert.match(r.json.status.find((x) => x.source === 'jooble').error, /403 for https:\/\/jooble\.org\/api\/\*\*\*/);

  await bob.put('/api/me/keys', { jooble: { key: JO } });
  // outside the US: Jooble says so instead of searching
  r = await bob.get('/api/search?stack=react&country=gb');
  assert.match(r.json.status.find((x) => x.source === 'jooble').note, /covers US jobs/);
  await bob.put('/api/me/keys', { fantastic: { key: '' }, jooble: { key: '' } });
});

test('Apify: the LinkedIn and Indeed actors (one run each, + johnvc job pages), apply links kept, credit left, other scrapers refused', async () => {
  const AP = 'apify_api_0123456789abcdefABCDEF';
  let r = await carol.put('/api/me/keys', { apify: { key: AP } });
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.keys.apify.set);
  assert.ok((await carol.get('/api/sources')).json.find((s) => s.name === 'apify').enabled);

  mockCalls.length = 0;
  r = await carol.get('/api/search?stack=react,node,c%23&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  const st = r.json.status.find((x) => x.source === 'apify');
  assert.ok(st.ok, JSON.stringify(st));
  assert.match(st.note, /LinkedIn \+ Indeed \+ Glassdoor via Apify \(fantastic 2, scraper 2, rapid 2, johnvc 1, valig 2, curious 3, bebity 2, indeed 2, glassdoor 4\) · 4 duplicates merged → 16 jobs · your token/);
  assert.ok(!r.body.includes(AP));
  const runs = mockCalls.filter((c) => c.host === 'api.apify.com');
  assert.deepEqual(runs.map((c) => new URL(c.url).pathname.split('/')[3]).sort(), [
    'borderline~indeed-scraper', 'cheap_scraper~linkedin-job-scraper', 'fantastic-jobs~advanced-linkedin-job-search-api',
    'bebity~linkedin-jobs-scraper', 'curious_coder~linkedin-jobs-scraper',
    'johnvc~linkedin-job-search-scraper', 'johnvc~linkedin-job-search-scraper', 'valig~linkedin-jobs-scraper', 'worldunboxer~rapid-linkedin-scraper',
    'valig~glassdoor-jobs-scraper', 'valig~glassdoor-jobs-scraper', 'valig~glassdoor-jobs-scraper',
  ].sort(), 'one run of each actor (johnvc: its search, then its job pages; Glassdoor: one per term); never the Career Site actor');
  assert.ok(runs.every((c) => c.method === 'POST' && c.headers.Authorization === `Bearer ${AP}` && !c.url.includes(AP)));
  const body = (part) => JSON.parse(runs.find((c) => c.url.includes(part)).body);
  assert.deepEqual(body('fantastic-jobs'), { timeRange: '7d', limit: 50, titleSearch: ['react', 'node', 'c#'], descriptionType: 'text', locationSearch: ['United States'] });
  assert.deepEqual(body('cheap_scraper'), { keyword: ['react', 'node', 'c#'], maxItems: 50, saveOnlyUniqueItems: true, publishedAt: 'r2592000', locations: ['United States'] });
  assert.deepEqual(body('worldunboxer'), { jobs_titles: ['react', 'node', 'c#'], location: 'United States', jobs_entries: 50, include_job_details: true, posted_within: 'Past Month' });
  assert.deepEqual(body('borderline'), { query: 'react OR node OR c#', country: 'us', maxRows: 50, sort: 'date', fromDays: '14', enableUniqueJobs: true, includeSimilarJobs: false });
  assert.deepEqual(body('valig~linkedin'), { keywords: 'react OR node OR c#', location: 'United States', limit: 50, datePosted: 'r2592000' });
  const cur = body('curious_coder');
  assert.deepEqual([cur.limitPerSource, cur.scrapeCompany], [50, false]);
  const su = new URL(cur.urls[0]);
  assert.deepEqual([su.origin + su.pathname, su.searchParams.get('keywords'), su.searchParams.get('location'), su.searchParams.get('f_TPR')],
    ['https://www.linkedin.com/jobs/search/', 'react OR node OR c#', 'United States', 'r2592000']);
  assert.deepEqual(body('bebity'), { titles: ['react', 'node', 'c#'], locations: ['United States'], rows: 17, publishedAt: 'r2592000', companyProfile: false, enrichCompany: false });
  assert.deepEqual(runs.filter((c) => c.url.includes('glassdoor')).map((c) => JSON.parse(c.body)).sort((a, b) => a.keywords.localeCompare(b.keywords)), ['c#', 'node', 'react']
    .map((keywords) => ({ keywords, location: 'United States', daysOld: 30, sortBy: 'date_desc', limit: 17 })), 'Glassdoor: one phrase a run, the limit shared');
  const jv = runs.filter((c) => c.url.includes('johnvc')).map((c) => JSON.parse(c.body));
  assert.deepEqual(jv[0], { search_mode: 'search', keywords: 'react OR node OR c#', location: 'United States', maxItems: 50, datePosted: 'pastMonth' });
  assert.deepEqual(jv[1], { search_mode: 'job', jobUrls: ['https://www.linkedin.com/jobs/view/4500000001'], maxItems: 1 }, 'the job pages of its listings');

  const jobs = r.json.jobs.filter((j) => j.source === 'apify');
  const lumen = jobs.find((j) => j.company === 'Lumen Retail');
  assert.deepEqual([lumen.url, lumen.platform, lumen.companyUrl, lumen.applyFrom, lumen.salaryMin, lumen.salaryMax],
    ['https://www.linkedin.com/jobs/view/4200000001', 'linkedin', 'https://job-boards.greenhouse.io/lumenretail/jobs/8801', 'linkedin', 130000, 160000]);
  const harbor = jobs.find((j) => j.company === 'Harbor Logistics');
  assert.equal(harbor.companyUrl, undefined, 'Easy Apply: no outside link (LinkedIn\'s own apply page never counts)');
  const cedar = jobs.find((j) => j.company === 'Cedar Analytics');
  assert.deepEqual([cedar.url, cedar.companyUrl, cedar.workType, cedar.salaryMin], ['https://www.linkedin.com/jobs/view/4300000001', 'https://jobs.lever.co/cedaranalytics/aaaa-bbbb-cccc', 'remote', 140000]);
  const blue = jobs.find((j) => j.company === 'Bluefin Logistics');
  assert.deepEqual([blue.companyUrl, blue.workType], [undefined, 'onsite'], 'direct_apply = Easy Apply');
  const orchid = jobs.find((j) => j.company === 'Orchid Health');
  assert.deepEqual([orchid.url, orchid.platform, orchid.companyUrl, orchid.salaryMin, orchid.workType, orchid.via],
    ['https://www.linkedin.com/jobs/view/4400000001', 'linkedin', undefined, 120000, 'hybrid', 'linkedin-rapid'], 'rapid: no apply link in its output');
  assert.equal(jobs.find((j) => j.company === 'Pinecrest Media').applyType, 'EASY_APPLY');
  const quarry = jobs.find((j) => j.company === 'Quarry Labs');
  assert.deepEqual([quarry.url, quarry.companyUrl, quarry.applyFrom, quarry.applyType, quarry.workType],
    ['https://www.linkedin.com/jobs/view/4500000001', 'https://jobs.ashbyhq.com/quarrylabs/1111-2222', 'linkedin', 'EXTERNAL', 'remote'], 'johnvc: the job page\'s external apply link');
  const summit = jobs.find((j) => j.company === 'Summit Outdoor Co');
  assert.deepEqual([summit.url, summit.platform, summit.companyUrl, summit.applyFrom, summit.location, summit.workType, summit.salaryMin, summit.salaryMax],
    ['https://www.indeed.com/viewjob?jk=1e6e49448374145b', 'indeed', 'https://job-boards.greenhouse.io/summitoutdoor/jobs/5501', 'indeed', 'Denver, CO', 'hybrid', 114400, 135200], 'Indeed: the employer\'s apply link, hourly pay as yearly');
  // one job per LinkedIn id: the most complete copy, filled in from the others
  const same = (id) => jobs.filter((j) => j.url === `https://www.linkedin.com/jobs/view/${id}`);
  for (const id of ['4200000001', '4200000002', '4400000001']) assert.equal(same(id).length, 1, `one copy of ${id}`);
  assert.deepEqual([harbor.salaryMin, harbor.applyType], [120000, 'EASY_APPLY'], 'salary from curious_coder\'s copy; still Easy Apply');
  assert.ok(harbor.viaAlso.includes('linkedin-curious'));
  assert.equal(orchid.salaryMin, 120000);
  const tern = jobs.find((j) => j.company === 'Tern Systems');
  assert.deepEqual([tern.companyUrl, tern.applyType, tern.workType, tern.salaryMin], ['https://apply.workable.com/tern-systems/j/ABC123DEF4/', 'EXTERNAL', 'remote', 150000]);
  const juniper = jobs.find((j) => j.company === 'Juniper Bank');
  assert.deepEqual([juniper.companyUrl, juniper.applyFrom, juniper.workType, juniper.salaryMin, juniper.salaryMax], ['https://careers.juniperbank.test/jobs/react-engineer', 'linkedin', 'hybrid', 125000, 150000]);
  assert.deepEqual([jobs.find((j) => j.company === 'Kestrel Travel').applyType, jobs.find((j) => j.company === 'Kestrel Travel').companyUrl], ['EASY_APPLY', undefined]);
  const prairie = jobs.find((j) => j.company === 'Prairie Bank');
  assert.deepEqual([prairie.companyUrl, prairie.applyType, prairie.workType, prairie.salaryMax], [undefined, 'INDEED_APPLY', 'remote', 130000], 'Indeed Apply: no outside link');
  // Glassdoor: the listing link by its id, yearly pay, no apply link (company-link.js looks it up); the same job from
  // two runs is one job (salary kept from the copy that had it)
  const alder = jobs.find((j) => j.company === 'Alder Analytics');
  assert.deepEqual([alder.url, alder.platform, alder.id, alder.companyUrl, alder.workType, alder.salaryMin, alder.salaryMax, alder.via],
    ['https://www.glassdoor.com/job-listing/j?jl=1010062900001', 'glassdoor', 'apify:gd:1010062900001', undefined, 'remote', 120000, 150000, 'glassdoor-scraper']);
  assert.ok(Date.now() - Date.parse(alder.postedAt) < 2 * 86400000, 'posted = ageInDays ago');
  assert.deepEqual([jobs.find((j) => j.company === 'Gull Payments').applyType, jobs.find((j) => j.company === 'Gull Payments').workType], ['EASY_APPLY', 'onsite']);
  const wren = jobs.filter((j) => j.company === 'Wren Health');
  assert.equal(wren.length, 1, 'one copy of the job both runs found');
  assert.deepEqual([wren[0].salaryMin, wren[0].salaryMax, wren[0].workType], [124800, 145600, 'hybrid'], 'hourly pay as yearly');
  assert.ok(!mockCalls.some((c) => /(^|\.)(linkedin|indeed|glassdoor)\.com$/.test(c.host)), 'LinkedIn, Indeed and Glassdoor themselves are never opened by the service');

  // Google results through Apify's Google Search actor: only when asked for (APIFY_WEB_SEARCH=on)
  assert.equal((await carol.get('/api/sources')).json.find((x) => x.name === 'websearch').enabled, false, 'off by default');
  process.env.APIFY_WEB_SEARCH = 'on';
  mockCalls.length = 0;
  r = await carol.get('/api/search?stack=react&depth=deep&work=remote,hybrid,onsite');
  const ws = r.json.status.find((x) => x.source === 'websearch');
  assert.ok(ws.ok, JSON.stringify(ws));
  assert.match(ws.note, /result pages, last \d+ days\) via Apify \(your token\) \(deep\): \d+ results, \d+ job pages, [1-9]\d* LinkedIn/);
  const gs = mockCalls.filter((c) => c.url.includes('/v2/acts/apify~google-search-scraper/run-sync-get-dataset-items'));
  assert.ok(gs.length >= 1 && gs.length <= 3, `${gs.length} runs`);
  const liRun = gs.map((c) => JSON.parse(c.body)).find((i) => i.queries.split('\n').every((q) => q.startsWith('site:linkedin.com/jobs/view')));
  assert.deepEqual([liRun.maxPagesPerQuery, liRun.countryCode, liRun.languageCode], [5, 'us', 'en']);
  assert.match(liRun.quickDateRange, /^d\d+$|^m1$/, 'days + 2 (Google lists job pages late)');
  delete process.env.APIFY_WEB_SEARCH;

  // remote only: each actor's remote filter
  mockCalls.length = 0;
  await carol.get('/api/search?stack=vue&work=remote');
  const remote = mockCalls.filter((c) => c.host === 'api.apify.com');
  assert.deepEqual(JSON.parse(remote.find((c) => c.url.includes('fantastic-jobs')).body).aiWorkArrangementFilter, ['Remote OK', 'Remote Solely']);
  assert.deepEqual(JSON.parse(remote.find((c) => c.url.includes('cheap_scraper')).body).workType, ['remote']);
  assert.equal(JSON.parse(remote.find((c) => c.url.includes('borderline')).body).remote, 'remote');
  assert.deepEqual(JSON.parse(remote.find((c) => c.url.includes('valig~')).body).urlParam, [{ key: 'f_WT', value: '2' }]);
  assert.equal(new URL(JSON.parse(remote.find((c) => c.url.includes('curious_coder')).body).urls[0]).searchParams.get('f_WT'), '2');
  assert.deepEqual(JSON.parse(remote.find((c) => c.url.includes('bebity')).body).workTypes, ['2']);

  // only one of them: APIFY_ACTORS
  process.env.APIFY_ACTORS = 'scraper';
  mockCalls.length = 0;
  await carol.get('/api/search?stack=svelte&work=remote,hybrid,onsite');
  assert.deepEqual(mockCalls.filter((c) => c.host === 'api.apify.com').map((c) => new URL(c.url).pathname.split('/')[3]), ['cheap_scraper~linkedin-job-scraper']);

  // Check (free: the limits API, no run) and Settings show the dollars left
  mockCalls.length = 0;
  r = await carol.post('/api/me/keys/test', { service: 'apify' });
  assert.equal(r.status, 200, r.body);
  assert.match(r.json.note, /Apify works: \$3\.76 of \$5\.00 credit left this month.*LinkedIn and Indeed actors/);
  assert.ok(mockCalls.every((c) => !c.url.includes('run-sync')), 'the check runs no actor');
  r = await carol.get('/api/me/keys');
  assert.deepEqual([r.json.keys.apify.usage.quota.remaining, r.json.keys.apify.usage.quota.limit, r.json.keys.apify.usage.quota.unit], [3.76, 5, 'USD']);

  // any other job-board scraper is refused; the search still works
  process.env.APIFY_ACTORS = 'someone/linkedin-jobs-scraper';
  mockCalls.length = 0;
  r = await carol.get('/api/search?stack=elixir&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  assert.match(r.json.status.find((x) => x.source === 'apify').error, /is not allowed/);
  assert.ok(!mockCalls.some((c) => c.host === 'api.apify.com'));
  assert.match((await carol.post('/api/me/keys/test', { service: 'apify' })).json.note, /is not allowed/);
  delete process.env.APIFY_ACTORS;
  const { apifyActor, mergeCopies } = await import('../src/sources/key-apis.js');
  // merging copies: the most complete one kept, the rest filled in
  const m = mergeCopies([
    { id: 'a:1', url: 'https://www.linkedin.com/jobs/view/4900000001', title: 'X', company: 'Y', via: 'linkedin-rapid', description: 'short', salaryMin: null, salaryMax: null },
    { id: 'b:1', url: 'https://www.linkedin.com/jobs/view/x-at-y-4900000001?trk=z', title: 'X', company: 'Y', via: 'linkedin-bebity', description: 'd'.repeat(300), companyUrl: 'https://jobs.lever.co/y/1', applyFrom: 'linkedin', applyType: 'EXTERNAL', salaryMin: null, salaryMax: null },
    { id: 'c:1', url: 'https://www.linkedin.com/jobs/view/4900000001', title: 'X', company: 'Y', via: 'linkedin-valig', salaryMin: 100000, salaryMax: 120000, salaryText: '$100k-$120k', postedAt: '2026-12-20T00:00:00.000Z' },
    { id: 'd:1', url: 'https://www.linkedin.com/jobs/view/4900000002', title: 'X', company: 'Y', via: 'linkedin-valig' },
  ]);
  assert.equal(m.merged, 2);
  assert.equal(m.jobs.length, 2);
  assert.deepEqual([m.jobs[0].via, m.jobs[0].companyUrl, m.jobs[0].description.length, m.jobs[0].salaryMin, m.jobs[0].postedAt, m.jobs[0].viaAlso.sort()],
    ['linkedin-bebity', 'https://jobs.lever.co/y/1', 300, 100000, '2026-12-20T00:00:00.000Z', ['linkedin-rapid', 'linkedin-valig']]);
  assert.match(apifyActor('someone/indeed-scraper').error, /scrapes a job board/);
  assert.equal(apifyActor('cheap_scraper/linkedin-job-scraper').actor, 'cheap_scraper~linkedin-job-scraper');
  for (const a of ['worldunboxer/rapid-linkedin-scraper', 'johnvc/linkedin-job-search-scraper', 'borderline/indeed-scraper', 'valig/linkedin-jobs-scraper', 'curious_coder/linkedin-jobs-scraper', 'bebity/linkedin-jobs-scraper', 'valig/glassdoor-jobs-scraper']) assert.equal(apifyActor(a).actor, a.replace('/', '~'));
  assert.match(apifyActor('someone/glassdoor-scraper').error, /scrapes a job board/);
  assert.match(apifyActor('not an actor').error, /is not an actor name/);

  // a refused token
  await carol.put('/api/me/keys', { apify: { key: 'apify_bad_token_0123456789' } });
  assert.equal((await carol.post('/api/me/keys/test', { service: 'apify' })).status, 400);
  await carol.put('/api/me/keys', { apify: { key: '' } });
  assert.equal((await carol.get('/api/me/keys')).json.keys.apify.set, false);
});

test('"Search now" actor picker: the actors on offer, only the ticked ones run, the pick is saved for scheduled runs', async () => {
  const { runProfile } = await import('../src/autopilot.js');
  const run = (p, body) => carol.post(`/api/profiles/${p.id}/run`, body);
  // search runs only (not the company-link lookups' LinkedIn job-page runs that queueing starts in the background)
  const apifyRuns = () => mockCalls.filter((c) => c.host === 'api.apify.com' && c.url.includes('run-sync') && !/"search_mode":"job"/.test(c.body || '')).map((c) => new URL(c.url).pathname.split('/')[3]);
  const p = (await carol.post('/api/profiles', { label: 'Picker', fullName: 'Carol Example', email: 'carol.candidate@example.com', skills: 'react', workTypes: ['remote', 'hybrid', 'onsite'], country: 'us' })).json.profile;

  // no token: nothing to pick from
  let r = await carol.get(`/api/me/apify-actors?profile=${p.id}`);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.token, false);
  await carol.put('/api/me/keys', { apify: { key: 'apify_api_0123456789abcdefABCDEF' } });
  r = await carol.get(`/api/me/apify-actors?profile=${p.id}`);
  assert.deepEqual([r.json.token, r.json.ownToken, r.json.picked, r.json.perActor], [true, true, null, 100]);
  assert.deepEqual(r.json.actors.map((a) => a.key), ['fantastic', 'scraper', 'rapid', 'johnvc', 'valig', 'curious', 'bebity', 'indeed', 'glassdoor']);
  assert.deepEqual(r.json.actors.find((a) => a.key === 'glassdoor'), { key: 'glassdoor', id: 'valig~glassdoor-jobs-scraper', site: 'glassdoor', label: 'Glassdoor Jobs Scraper (valig, most used)', price: 0.4, apply: 'search' });
  assert.deepEqual(r.json.actors.find((a) => a.key === 'indeed'), { key: 'indeed', id: 'borderline~indeed-scraper', site: 'indeed', label: 'Indeed Jobs Scraper (borderline)', price: 5, apply: 'yes' });
  assert.equal((await alice.get(`/api/me/apify-actors?profile=${p.id}`)).status, 404, 'another member\'s profile');

  // two ticked: only those run (unknown keys dropped), and the pick is saved
  mockCalls.length = 0;
  r = await run(p, { actors: ['bebity', 'indeed', 'someone-else'] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(apifyRuns().sort(), ['bebity~linkedin-jobs-scraper', 'borderline~indeed-scraper']);
  assert.match(r.json.run.sources.find((s) => s.source === 'apify').note, /via Apify \(bebity 2, indeed 2\)/);
  r = await carol.get(`/api/me/apify-actors?profile=${p.id}`);
  assert.deepEqual(r.json.picked, ['bebity', 'indeed']);

  // a scheduled run uses the saved pick
  process.env.APIFY_JOBS_LIMIT = '11'; // another cache entry
  mockCalls.length = 0;
  await runProfile(p.id, { reason: 'manual' });
  assert.deepEqual(apifyRuns().sort(), ['bebity~linkedin-jobs-scraper', 'borderline~indeed-scraper']);
  delete process.env.APIFY_JOBS_LIMIT;

  // none ticked: Apify isn't asked at all
  mockCalls.length = 0;
  r = await run(p, { actors: [] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(apifyRuns(), []);
  assert.equal(r.json.run.sources.find((s) => s.source === 'apify').skipped, 'no Apify actor picked for this search');
  // the server's APIFY_ACTORS still limits what can be picked
  process.env.APIFY_ACTORS = 'scraper,valig';
  assert.deepEqual((await carol.get('/api/me/apify-actors')).json.actors.map((a) => a.key), ['scraper', 'valig']);
  mockCalls.length = 0;
  await run(p, { actors: ['indeed', 'valig'] });
  assert.deepEqual(apifyRuns(), ['valig~linkedin-jobs-scraper']);
  delete process.env.APIFY_ACTORS;
  await carol.put('/api/me/keys', { apify: { key: '' } });
});
