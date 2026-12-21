// A customer's own search API keys (Settings → Gmail & account): Serper and Adzuna keys, stored sealed,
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
const SERPER = 'serper0123456789abcdef0123456789abcd';
const AZ_ID = 'a1b2c3d4';
const AZ_KEY = 'adzunakey0123456789abcdef01234567';
let server; let alice; let bob; let carol;

before(async () => {
  installMockFetch();
  for (const k of ['SERPER_API_KEY', 'BRAVE_API_KEY', 'SERPAPI_KEY', 'JSEARCH_API_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY', 'WEB_SEARCH_PROVIDER',
    'FANTASTIC_JOBS_API_KEY', 'USAJOBS_API_KEY', 'USAJOBS_EMAIL', 'JOOBLE_API_KEY', 'FINDWORK_API_KEY', 'APIFY_TOKEN', 'APIFY_ACTOR', 'APIFY_JOBS_LIMIT']) delete process.env[k];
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
  const opts = { [KEYS]: { SERPER_API_KEY: 'mine' } };
  assert.equal(webProvider({}), null);
  assert.equal(webProvider(opts), 'serper');
  assert.equal(apiKey(opts, 'SERPER_API_KEY'), 'mine');
  process.env.SERPAPI_KEY = 'server';
  try {
    assert.equal(webProvider({}), 'serpapi');
    assert.equal(webProvider(opts), 'serper', 'own key wins over the server\'s provider');
  } finally { delete process.env.SERPAPI_KEY; }
  assert.equal(adzunaCreds({}), null);
  assert.equal(adzunaCreds({ [KEYS]: { ADZUNA_APP_ID: 'id' } }), null, 'needs both halves');
  assert.deepEqual(adzunaCreds({ [KEYS]: { ADZUNA_APP_ID: 'id', ADZUNA_APP_KEY: 'k' } }), { id: 'id', key: 'k', own: true });
  assert.equal(JSON.stringify(opts), '{}', 'keys never end up in JSON');
  // a key sealed with another secret can't be read: it has to be entered again
  const v = keysView({ apiKeys: { SERPER_API_KEY: 'v1.aaaa.bbbb.cccc' } });
  assert.deepEqual([v.serper.set, v.serper.unreadable], [false, true]);
});

test('save, validate and show keys (never sent back in full, stored encrypted)', async () => {
  let r = await alice.get('/api/me/keys');
  assert.deepEqual([r.json.keys.serper.set, r.json.keys.serper.server, r.json.keys.adzuna.set], [false, false, false]);

  assert.equal((await alice.put('/api/me/keys', { adzuna: { appId: AZ_ID } })).status, 400, 'Adzuna needs both');
  assert.equal((await alice.put('/api/me/keys', { serper: { key: 'has spaces in it' } })).status, 400);

  r = await alice.put('/api/me/keys', { serper: { key: ` SERPER_API_KEY="${SERPER}" ` } });
  assert.equal(r.status, 200);
  assert.equal(r.json.keys.serper.set, true);
  assert.equal(r.json.keys.serper.hint.key, SERPER.slice(-4));
  assert.ok(!r.body.includes(SERPER));
  r = await alice.put('/api/me/keys', { adzuna: { appId: AZ_ID, appKey: AZ_KEY } });
  assert.equal(r.json.keys.adzuna.set, true);
  assert.equal(r.json.keys.serper.set, true, 'a service left out is kept');
  assert.ok(!r.body.includes(AZ_KEY));

  r = await alice.get('/api/me');
  assert.ok(!r.body.includes(SERPER) && !r.body.includes('apiKeys'), '/api/me shows nothing of them');
  assert.equal((await bob.get('/api/me/keys')).json.keys.serper.set, false, 'keys are per account');

  flushDb();
  for (const f of readdirSync(tmp)) {
    const p = path.join(tmp, f);
    if (!statSync(p).isFile()) continue;
    const text = readFileSync(p, 'utf8');
    assert.ok(!text.includes(SERPER) && !text.includes(AZ_KEY), `${f} holds a key in the clear`);
  }
});

test('the customer\'s searches use their keys; other customers\' don\'t', async () => {
  mockCalls.length = 0;
  let r = await alice.get('/api/search?stack=react&depth=wide&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  assert.ok(!r.body.includes(SERPER) && !r.body.includes(AZ_KEY), 'keys never in the response');
  const web = r.json.status.find((s) => s.source === 'websearch');
  assert.ok(web.ok, JSON.stringify(web));
  assert.match(web.note, /via serper \(your key\)/);
  const serperCalls = mockCalls.filter((c) => c.host === 'google.serper.dev');
  assert.ok(serperCalls.length > 0);
  assert.ok(serperCalls.every((c) => c.headers['X-API-KEY'] === SERPER));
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
    assert.match(r.json.status.find((s) => s.source === n).skipped, /Settings/);
  }
  assert.ok(!r.json.jobs.some((j) => j.source === 'adzuna' || j.source === 'websearch'));
  assert.equal(mockCalls.filter((c) => c.host === 'google.serper.dev' || c.host === 'api.adzuna.com').length, 0);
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
  assert.ok(mockCalls.filter((c) => c.host === 'google.serper.dev').every((c) => c.headers['X-API-KEY'] === SERPER));
});

test('quota headers: RapidAPI requests left; Brave only with a monthly quota', () => {
  assert.deepEqual(quotaFromHeaders('jsearch', new Headers({ 'x-ratelimit-requests-limit': '200', 'x-ratelimit-requests-remaining': '187' })),
    { remaining: 187, limit: 200 });
  assert.deepEqual(quotaFromHeaders('brave', new Headers({ 'X-RateLimit-Limit': '1, 2000', 'X-RateLimit-Remaining': '0, 1890' })),
    { remaining: 1890, limit: 2000, period: 'month' });
  assert.equal(quotaFromHeaders('brave', new Headers({ 'X-RateLimit-Limit': '50, 0', 'X-RateLimit-Remaining': '49, 0' })), null, 'no monthly quota');
  assert.equal(quotaFromHeaders('serper', new Headers({})), null);
});

test('every job-search key: listed, used for the customer, usage counted, credits left shown', async () => {
  const JS = 'jsearchkey0123456789abcdef';
  const SA = 'serpapikey0123456789abcdef';
  let r = await alice.put('/api/me/keys', { jsearch: { key: JS }, serpapi: { key: SA } });
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.json.keys), ['serper', 'serpapi', 'jsearch', 'adzuna', 'brave', 'ziprecruiter', 'fantastic', 'usajobs', 'jooble', 'findwork', 'apify', 'anthropic', 'gemini', 'groq', 'openrouter', 'openai', 'xai', 'mistral', 'deepseek']);
  assert.ok(Object.values(r.json.keys).every((k) => k.label && k.adds && k.free && k.fields));

  mockCalls.length = 0;
  r = await alice.get('/api/search?stack=vue&work=remote,hybrid,onsite');
  assert.ok(!r.body.includes(JS) && !r.body.includes(SA));
  for (const n of ['jsearch', 'serpapi']) assert.ok(r.json.status.find((x) => x.source === n).ok, n);
  const js = mockCalls.filter((c) => c.host === 'jsearch.p.rapidapi.com');
  const sp = mockCalls.filter((c) => c.host === 'serpapi.com' && c.url.includes('google_jobs'));
  assert.ok(js.length && js.every((c) => c.headers['x-rapidapi-key'] === JS));
  assert.ok(sp.length && sp.every((c) => new URL(c.url).searchParams.get('api_key') === SA));

  r = await alice.get('/api/me/keys');
  const { jsearch, serpapi } = r.json.keys;
  assert.equal(jsearch.usage.calls, js.length);
  assert.deepEqual([jsearch.usage.quota.remaining, jsearch.usage.quota.limit], [187, 200], 'from RapidAPI headers');
  assert.deepEqual([serpapi.usage.quota.remaining, serpapi.usage.quota.limit, serpapi.usage.quota.from], [240, 250, 'account'], 'SerpApi Account API');
  assert.equal(serpapi.usage.calls, sp.length);
  assert.ok(mockCalls.some((c) => c.url.startsWith('https://serpapi.com/account.json')));
  assert.ok(!r.body.includes(JS) && !r.body.includes(SA));

  // Bob has none of these keys and the server neither
  r = await bob.get('/api/search?stack=vue&work=remote,hybrid,onsite');
  for (const n of ['jsearch', 'serpapi']) assert.match(r.json.status.find((x) => x.source === n).skipped, /Settings/);

  // a new key starts counting again
  r = await alice.put('/api/me/keys', { jsearch: { key: `${JS}x` } });
  assert.equal(r.json.keys.jsearch.usage, null);
  r = await alice.post('/api/me/keys/test', { service: 'jsearch' });
  assert.match(r.json.note, /JSearch works: 187 of 200 requests left/);
  assert.equal(r.json.keys.jsearch.usage.calls, 1);
  r = await alice.post('/api/me/keys/test', { service: 'serpapi' });
  assert.match(r.json.note, /240 of 250 searches left/);
  await alice.put('/api/me/keys', { jsearch: { key: '' }, serpapi: { key: '' } });
});

test('test and remove keys', async () => {
  let r = await alice.post('/api/me/keys/test', { service: 'serper' });
  assert.equal(r.status, 200);
  assert.match(r.json.note, /Serper works/);
  r = await alice.post('/api/me/keys/test', { service: 'adzuna' });
  assert.match(r.json.note, /Adzuna works \(2 US/);
  assert.equal((await bob.post('/api/me/keys/test', { service: 'serper' })).status, 400, 'nothing saved');

  r = await alice.put('/api/me/keys', { serper: { key: '' }, adzuna: { appId: '', appKey: '' } });
  assert.deepEqual([r.json.keys.serper.set, r.json.keys.adzuna.set], [false, false]);
  assert.equal((await alice.get('/api/sources')).json.find((s) => s.name === 'websearch').enabled, false);
});

test('US job APIs (Active Jobs DB, USAJOBS, Jooble, Findwork): saved, used for searches, checked', async () => {
  const FJ = 'fantastickey0123456789';
  const JO = 'joobleSecretKey0123456789';
  // USAJOBS needs the key and the email it was sent to
  let r = await bob.put('/api/me/keys', { usajobs: { key: 'usajobskey0123456789' } });
  assert.equal(r.status, 400);
  assert.equal((await bob.put('/api/me/keys', { usajobs: { key: 'usajobskey0123456789', email: 'not-an-email' } })).status, 400);
  r = await bob.put('/api/me/keys', {
    fantastic: { key: FJ }, usajobs: { key: 'usajobskey0123456789', email: 'bob.dev@example.com' },
    jooble: { key: JO }, findwork: { key: 'findworkkey0123456789' },
  });
  assert.equal(r.status, 200, r.body);
  assert.ok(['fantastic', 'usajobs', 'jooble', 'findwork'].every((k) => r.json.keys[k].set));
  assert.deepEqual(r.json.keys.usajobs.fields, { key: 'API key', email: 'Email the key was sent to' });

  mockCalls.length = 0;
  r = await bob.get('/api/search?stack=react,node&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  for (const n of ['fantastic', 'usajobs', 'jooble', 'findwork']) assert.ok(r.json.status.find((x) => x.source === n).ok, n);
  assert.ok(!r.body.includes(FJ) && !r.body.includes(JO));
  const fj = mockCalls.filter((c) => c.host === 'data.fantastic.jobs');
  assert.equal(fj.length, 1, 'one request for all the skills (billed per job)');
  assert.equal(fj[0].headers.Authorization, `Bearer ${FJ}`);
  const q = new URL(fj[0].url).searchParams;
  assert.deepEqual([q.get('title'), q.get('location'), q.get('limit'), q.get('time_frame')], ['react OR node', '"United States"', '50', '7d']);
  const usa = mockCalls.find((c) => c.host === 'data.usajobs.gov');
  assert.deepEqual([usa.headers['User-Agent'], usa.headers['Authorization-Key'], usa.headers.Host], ['bob.dev@example.com', 'usajobskey0123456789', 'data.usajobs.gov']);
  const jo = mockCalls.find((c) => c.host === 'jooble.org');
  assert.equal(jo.method, 'POST');
  assert.deepEqual(JSON.parse(jo.body).location, 'United States');
  assert.equal(mockCalls.find((c) => c.host === 'findwork.dev').headers.Authorization, 'Token findworkkey0123456789');

  // the jobs: career-site links (Greenhouse / Lever forms), yearly salaries, work types
  const by = (src) => r.json.jobs.filter((j) => j.source === src);
  const nw = by('fantastic').find((j) => j.company === 'Northwind Health');
  assert.deepEqual([nw.url, nw.workType, nw.salaryMin, nw.platform], ['https://job-boards.greenhouse.io/northwind/jobs/5501', 'hybrid', 150000, 'greenhouse']);
  const tw = by('fantastic').find((j) => j.company === 'Tidewater Payments');
  assert.deepEqual([tw.workType, tw.salaryMin, tw.salaryMax], ['remote', 145600, 145600], '$70 an hour');
  const gov = by('usajobs')[0];
  assert.deepEqual([gov.workType, gov.salaryMin, gov.salaryMax, gov.company], ['remote', 117962, 153354, 'Technology Transformation Services · General Services Administration']);
  assert.ok(by('jooble').some((j) => j.title === 'React Developer' && j.salaryMin === 95000 && j.url.startsWith('https://jooble.org/')));
  assert.ok(by('findwork').some((j) => j.title === 'Frontend Engineer (React)' && j.workType === 'remote'));

  r = await bob.get('/api/me/keys');
  assert.deepEqual([r.json.keys.fantastic.usage.quota.remaining, r.json.keys.fantastic.usage.quota.limit, r.json.keys.fantastic.usage.quota.unit], [448, 500, 'jobs']);
  assert.ok(r.json.keys.jooble.usage.calls >= 1);

  // Check buttons
  for (const [svc, re] of [['fantastic', /Active Jobs DB works: 448 of 500 jobs left/], ['usajobs', /USAJOBS works \(1 /], ['jooble', /Jooble works \(2 US/], ['findwork', /Findwork works \(1 /]]) {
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

  // outside the US: USAJOBS and Jooble say so instead of searching
  r = await bob.get('/api/search?stack=react&country=gb');
  assert.match(r.json.status.find((x) => x.source === 'usajobs').note, /US government jobs only/);
  await bob.put('/api/me/keys', { fantastic: { key: '' }, usajobs: { key: '', email: '' }, jooble: { key: '' }, findwork: { key: '' } });
});

test('Apify: one actor run per search with the customer\'s token, credit left, job-board scrapers refused', async () => {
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
  assert.ok(!r.body.includes(AP));
  const runs = mockCalls.filter((c) => c.host === 'api.apify.com');
  assert.equal(runs.length, 1, 'one run for all the skills (billed per job)');
  const u = new URL(runs[0].url);
  assert.equal(u.pathname, '/v2/acts/fantastic-jobs~career-site-job-listing-api/run-sync-get-dataset-items');
  assert.equal(runs[0].method, 'POST');
  assert.equal(runs[0].headers.Authorization, `Bearer ${AP}`);
  assert.ok(!u.search.includes(AP), 'the token is never in the URL');
  assert.equal(u.searchParams.get('maxItems'), '50');
  const input = JSON.parse(runs[0].body);
  assert.deepEqual(input, { timeRange: '7d', limit: 50, titleSearch: ['react', 'node', 'c#'], descriptionType: 'text', locationSearch: ['United States'] });

  const jobs = r.json.jobs.filter((j) => j.source === 'apify');
  const cedar = jobs.find((j) => j.company === 'Cedar Analytics');
  assert.deepEqual([cedar.url, cedar.workType, cedar.salaryMin, cedar.platform], ['https://job-boards.greenhouse.io/cedaranalytics/jobs/7701', 'remote', 140000, 'greenhouse']);
  const blue = jobs.find((j) => j.company === 'Bluefin Logistics');
  assert.deepEqual([blue.workType, blue.salaryMin], ['onsite', 124800], '$60 an hour');

  // remote only: the actor's work-arrangement filter
  mockCalls.length = 0;
  await carol.get('/api/search?stack=vue&work=remote');
  assert.deepEqual(JSON.parse(mockCalls.find((c) => c.host === 'api.apify.com').body).aiWorkArrangementFilter, ['Remote OK', 'Remote Solely']);

  // Check (free: the limits API, no run) and Settings show the dollars left
  mockCalls.length = 0;
  r = await carol.post('/api/me/keys/test', { service: 'apify' });
  assert.equal(r.status, 200, r.body);
  assert.match(r.json.note, /Apify works: \$3\.76 of \$5\.00 credit left this month/);
  assert.ok(mockCalls.every((c) => !c.url.includes('run-sync')), 'the check runs no actor');
  r = await carol.get('/api/me/keys');
  assert.deepEqual([r.json.keys.apify.usage.quota.remaining, r.json.keys.apify.usage.quota.limit, r.json.keys.apify.usage.quota.unit], [3.76, 5, 'USD']);

  // an actor that scrapes LinkedIn is refused; the search still works
  process.env.APIFY_ACTOR = 'someone/linkedin-jobs-scraper';
  mockCalls.length = 0;
  r = await carol.get('/api/search?stack=svelte&work=remote,hybrid,onsite');
  assert.equal(r.status, 200);
  assert.match(r.json.status.find((x) => x.source === 'apify').error, /scrapes a job board/);
  assert.ok(!mockCalls.some((c) => c.host === 'api.apify.com'));
  process.env.APIFY_ACTOR = 'not an actor';
  assert.match((await carol.post('/api/me/keys/test', { service: 'apify' })).json.note, /is not an actor name/);
  delete process.env.APIFY_ACTOR;

  // a refused token
  await carol.put('/api/me/keys', { apify: { key: 'apify_bad_token_0123456789' } });
  assert.equal((await carol.post('/api/me/keys/test', { service: 'apify' })).status, 400);
  await carol.put('/api/me/keys', { apify: { key: '' } });
  assert.equal((await carol.get('/api/me/keys')).json.keys.apify.set, false);
});
