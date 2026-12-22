// Wider searches: Google web results (LinkedIn, Indeed, ZipRecruiter, Dice, company boards) through a
// search API (Brave / SerpApi), parsed into jobs; company-board links grow the site DB.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { websearch, parseResult, buildQueries, planQueries, queryBudget, jobPageSite, webProvider, termPhrases } from '../src/sources/websearch.js';
import { fetchAllDetailed, filterJobs } from '../src/collect.js';
import { buildOptions } from '../src/options.js';
import { getStore, resetStore } from '../src/sites.js';
import { clearBoardCache } from '../src/sources/boards.js';

const realFetch = globalThis.fetch;
const dir = mkdtempSync(path.join(tmpdir(), 'jc-web-'));
const KEYS = ['BRAVE_API_KEY', 'SERPAPI_KEY', 'WEB_SEARCH_PROVIDER', 'WEB_SEARCH_PAGES', 'WEB_SEARCH_SITES',
  'WEB_SEARCH_DEEP_PAGES', 'WEB_SEARCH_MAX_QUERIES'];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

before(() => {
  installMockFetch();
  process.env.SITES_SEED = new URL('../dev/sites.demo.json', import.meta.url).pathname;
  process.env.SITES_DB = path.join(dir, 'sites.json');
  resetStore();
  clearBoardCache();
});
beforeEach(() => { for (const k of KEYS) delete process.env[k]; mockCalls.length = 0; });
after(() => {
  globalThis.fetch = realFetch;
  for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  resetStore();
  rmSync(dir, { recursive: true, force: true });
});

test('search results: title, company and location from each site', () => {
  const p = (title, link, snippet = '') => parseResult({ title, link, snippet });
  assert.deepEqual(p('Lumen Retail hiring Senior React Developer in Chicago, IL | LinkedIn', 'https://www.linkedin.com/jobs/view/senior-react-developer-at-lumen-retail-4012345678?trk=x'),
    { site: 'linkedin', title: 'Senior React Developer', company: 'Lumen Retail', location: 'Chicago, IL', url: 'https://www.linkedin.com/jobs/view/senior-react-developer-at-lumen-retail-4012345678' });
  assert.deepEqual(p('React Developer - Coral Bank - Remote - Indeed.com', 'https://www.indeed.com/viewjob?jk=abc123&from=serp'),
    { site: 'indeed', title: 'React Developer', company: 'Coral Bank', location: 'Remote', url: 'https://www.indeed.com/viewjob?jk=abc123' });
  const zr = p('Node.js Engineer Job in Dallas, TX at Harbor Logistics', 'https://www.ziprecruiter.com/c/Harbor-Logistics/Job/Node.js-Engineer/-in-Dallas,TX?jid=z9');
  assert.deepEqual([zr.title, zr.company, zr.location], ['Node.js Engineer', 'Harbor Logistics', 'Dallas, TX']);
  assert.match(zr.url, /jid=z9/, 'keeps the job id');
  const gh = p('Job Application for Frontend Engineer at Quill Analytics', 'https://boards.greenhouse.io/quill/jobs/77123?gh_src=google');
  assert.deepEqual([gh.title, gh.company, gh.url], ['Frontend Engineer', 'Quill Analytics', 'https://boards.greenhouse.io/quill/jobs/77123']);
  assert.deepEqual(Object.values(p('Northwind - Senior TypeScript Engineer', 'https://jobs.lever.co/northwind/0f6a8a8e-1234-4bcd-9abc-1234567890ab')).slice(0, 3),
    ['lever', 'Senior TypeScript Engineer', 'Northwind']);
  assert.equal(p('Platform Engineer @ Acme', 'https://jobs.ashbyhq.com/acme/3f1c9a8e-1234-4bcd-9abc-1234567890ab').company, 'Acme');
  const dice = p('Senior Java Developer - Austin, TX - Dice.com', 'https://www.dice.com/job-detail/1a2b3c4d');
  assert.deepEqual([dice.company, dice.location], ['', 'Austin, TX']);
  assert.equal(p('React Developer at Pixelcraft • Remote | Wellfound', 'https://wellfound.com/jobs/3012345-react-developer').company, 'Pixelcraft');
  // no place in the title: a leading "Remote (US)" in the snippet is the location
  assert.equal(p('Job Application for Staff Engineer at Orbit', 'https://boards.greenhouse.io/orbit/jobs/1', 'Remote (US). React.').location, 'Remote (US)');
  assert.equal(p('Job Application for Staff Engineer at Orbit', 'https://boards.greenhouse.io/orbit/jobs/1', 'Remotely managed teams.').location, '');
});

test('only single-job pages count (not search or company pages)', () => {
  for (const u of [
    'https://www.linkedin.com/jobs/react-developer-jobs', 'https://www.linkedin.com/company/acme',
    'https://www.indeed.com/q-react-jobs.html', 'https://www.indeed.com/cmp/Acme', 'https://www.ziprecruiter.com/Jobs/React-Developer',
    'https://boards.greenhouse.io/acme', 'https://jobs.lever.co/acme', 'https://example.com/jobs/1',
  ]) assert.equal(jobPageSite(u), null, u);
});

test('queries: one per site group, top 4 skills, vague words made specific', () => {
  const qs = buildQueries(buildOptions({ stack: 'React,Node.js,Go,TypeScript,AWS', work: 'remote' }));
  assert.deepEqual(qs.map((x) => x.group), ['linkedin', 'indeed', 'ziprecruiter', 'boards', 'more']);
  assert.equal(qs[0].q, 'site:linkedin.com/jobs/view ("React" OR "Node.js" OR "Go developer" OR "TypeScript") remote');
  assert.match(qs[3].q, /^\(site:boards\.greenhouse\.io OR .*site:jobs\.lever\.co/);
  process.env.WEB_SEARCH_SITES = 'linkedin,indeed';
  assert.equal(buildQueries(buildOptions({ stack: 'react' })).length, 2);
});

test('provider: Brave first, then SerpApi; WEB_SEARCH_PROVIDER picks one', () => {
  assert.equal(webProvider(), null);
  assert.equal(websearch.enabled(), false);
  process.env.SERPAPI_KEY = 'k';
  assert.equal(webProvider(), 'serpapi');
  process.env.BRAVE_API_KEY = 'k';
  assert.equal(webProvider(), 'brave');
  process.env.WEB_SEARCH_PROVIDER = 'serpapi';
  assert.equal(webProvider(), 'serpapi');
});

for (const [provider, host] of [['brave', 'api.search.brave.com'], ['serpapi', 'serpapi.com']]) {
  test(`${provider}: Google results become jobs, with recency and region`, async () => {
    process.env[{ brave: 'BRAVE_API_KEY', serpapi: 'SERPAPI_KEY' }[provider]] = 'k';
    const opts = buildOptions({ stack: 'react,node', wide: '1', days: '7' });
    const out = await websearch.fetch(opts);
    const calls = mockCalls.filter((c) => c.host === host);
    assert.equal(calls.length, 5, 'one query per site group (pages stop when a page comes back short)');
    if (provider === 'brave') {
      assert.match(new URL(calls[0].url).searchParams.get('q'), /^site:linkedin\.com\/jobs\/view /);
      assert.match(calls[0].url, /freshness=\d{4}-\d{2}-\d{2}to\d{4}-\d{2}-\d{2}/, '7 days + 2 (Google lists job pages late)');
      assert.match(calls[0].url, /country=US/);
    } else {
      assert.match(calls[0].url, /engine=google&/);
    }
    assert.match(out.note, new RegExp(`5 Google queries via ${provider}`));
    const jobs = out.items.map((r) => websearch.map(r));
    // (the mock answers every query with the same 7 results; each job page is kept once)
    assert.equal(jobs.length, 5, 'non-job pages dropped, the same job page from several queries kept once');
    const li = jobs.find((j) => j.url.includes('linkedin.com'));
    assert.deepEqual([li.title, li.company, li.location, li.workType, li.salaryMin, li.salaryMax],
      ['Senior React Developer', 'Lumen Retail', 'Chicago, IL', 'hybrid', 130000, 160000]);
    assert.ok(Date.now() - Date.parse(li.postedAt) < 3 * 86400000);
  });
}

test('only wider searches use Google; their board links grow the site DB', async () => {
  process.env.BRAVE_API_KEY = 'k';
  const sources = ['websearch', 'boards'];
  let r = await fetchAllDetailed(buildOptions({ stack: 'react', sources: sources.join(','), country: 'any' }));
  assert.match(r.status.find((s) => s.source === 'websearch').skipped, /wider searches only/);
  assert.equal(mockCalls.filter((c) => c.host === 'api.search.brave.com').length, 0, 'no credits spent');

  assert.equal(getStore().has('greenhouse', 'orbit'), false);
  r = await fetchAllDetailed(buildOptions({ stack: 'react', sources: sources.join(','), country: 'any', wide: '1' }));
  const st = r.status.find((s) => s.source === 'websearch');
  assert.equal(st.ok, true, JSON.stringify(st));
  assert.ok(getStore().has('greenhouse', 'orbit'), 'board found through Google was recorded');

  const jobs = filterJobs(r.jobs, buildOptions({ stack: 'react', country: 'any' }));
  // LinkedIn is a preferred site (after ZipRecruiter, Indeed, Jobright); then Lensa (links from Google for Jobs)
  assert.deepEqual(buildOptions({ stack: 'x' }).platforms, ['ziprecruiter', 'indeed', 'jobright', 'linkedin', 'lensa']);
  assert.ok(jobs.some((j) => j.platform === 'linkedin' && j.company === 'Lumen Retail'));
});

test('wider search reads more pages from the paid APIs', () => {
  assert.equal(buildOptions({ stack: 'react' }).maxPages, 3);
  assert.equal(buildOptions({ stack: 'react', wide: '1' }).maxPages, 5);
  assert.equal(buildOptions({ stack: 'react', wide: '1', pages: '2' }).maxPages, 2);
});

// ---------------------------------------------------------------- deep search

test('search depth: standard / wide / deep, from depth= or the wide / deep flags', () => {
  const d = (o) => { const x = buildOptions({ stack: 'react', ...o }); return [x.depth, x.wide, x.deep]; };
  assert.deepEqual(d({}), ['standard', false, false]);
  assert.deepEqual(d({ wide: '1' }), ['wide', true, false]);
  assert.deepEqual(d({ deep: '1' }), ['deep', true, true]);
  assert.deepEqual(d({ depth: 'deep' }), ['deep', true, true]);
  assert.deepEqual(d({ depth: 'wide', deep: '1' }), ['wide', true, false], 'depth= wins');
  assert.throws(() => buildOptions({ stack: 'react', depth: 'bottomless' }), /Depth must be one of/);
});

test('deep plan: wider queries first, then every skill on each job site, ZipRecruiter first', () => {
  const wide = planQueries(buildOptions({ stack: 'react,node', wide: '1' }));
  assert.deepEqual(wide.map((x) => x.group), ['linkedin', 'indeed', 'ziprecruiter', 'boards', 'more']);
  assert.ok(wide.every((x) => x.pages === 2));

  const opts = buildOptions({ stack: 'react,node,go', deep: '1', work: 'remote' });
  const plan = planQueries(opts);
  assert.deepEqual(plan.slice(0, 5).map((x) => [x.group, x.pages]),
    [['linkedin', 3], ['indeed', 3], ['ziprecruiter', 3], ['boards', 3], ['more', 3]], 'the wider queries, more pages');
  const extra = plan.slice(5);
  // per skill: ZipRecruiter's two link types, then Indeed, then LinkedIn (the default platform order)
  assert.deepEqual(extra.slice(0, 4).map((x) => x.q), [
    'site:ziprecruiter.com/c "react" remote',
    'site:ziprecruiter.com/jobs "react" remote',
    'site:indeed.com/viewjob "react" remote',
    'site:linkedin.com/jobs/view "react" remote',
  ]);
  assert.equal(extra[4].q, 'site:ziprecruiter.com/c "node" remote', 'round-robin over the skills');
  assert.ok(extra.some((x) => x.q === 'site:ziprecruiter.com/c "go developer" remote'), 'vague skills get "developer"');
  assert.equal(extra.filter((x) => ['ziprecruiter', 'indeed', 'linkedin'].includes(x.group)).length, 3 * 4);
  assert.equal(extra.filter((x) => ['boards', 'more'].includes(x.group)).length, 3 * 2, 'each skill on boards and other sites');
  assert.equal(new Set(plan.map((x) => x.q)).size, plan.length, 'no query twice');

  // preferred platforms reorder the job sites
  const li = planQueries(buildOptions({ stack: 'react', deep: '1', platforms: 'linkedin,indeed' })).slice(5);
  assert.deepEqual(li.map((x) => x.q), ['site:ziprecruiter.com/c "react"', 'site:ziprecruiter.com/jobs "react"'],
    'one skill: Indeed / LinkedIn / boards were already asked exactly this; ZipRecruiter gets each link type on its own');
  const li2 = planQueries(buildOptions({ stack: 'react,node', deep: '1', platforms: 'linkedin,indeed' })).slice(5);
  assert.deepEqual(li2.slice(0, 4).map((x) => x.group), ['linkedin', 'indeed', 'ziprecruiter', 'ziprecruiter'], 'preferred sites first');

  assert.equal(queryBudget(opts, 'brave'), 40);
  assert.equal(queryBudget(opts, 'serpapi'), 15, 'SerpApi has a small free plan');
  process.env.WEB_SEARCH_MAX_QUERIES = '12';
  assert.equal(queryBudget(opts, 'brave'), 12);
});

// A search API whose answers depend on the query: `fresh` new job pages per page, or the same ones again.
function fakeBrave({ perPage = 10, repeat = false } = {}) {
  const calls = [];
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    if (u.host !== 'api.search.brave.com') throw new Error('offline');
    const body = { q: u.searchParams.get('q'), page: Number(u.searchParams.get('offset')) + 1 };
    calls.push(body);
    const site = (body.q.match(/site:(\S+)/) || [])[1] || 'boards.greenhouse.io';
    const host = site.split('/')[0];
    const organic = Array.from({ length: perPage }, (_, i) => {
      const n = repeat ? i : `${calls.length}x${i}`;
      const link = host.includes('ziprecruiter') ? `https://www.ziprecruiter.com/c/Acme-${n}/Job/React-Developer/-in-Austin,TX?jid=${n}`
        : host.includes('indeed') ? `https://www.indeed.com/viewjob?jk=k${n}`
          : host.includes('linkedin') ? `https://www.linkedin.com/jobs/view/react-developer-at-acme-${String(n).replace(/\D/g, '')}9${i}`
            : `https://boards.greenhouse.io/acme${String(n).replace(/\W/g, '')}/jobs/1${i}`;
      return { title: `Acme ${n} hiring React Developer in Austin, TX`, url: link, description: 'React.' };
    });
    return new Response(JSON.stringify({ web: { results: organic } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  return calls;
}

test('deep search: more queries and job pages than wider, and stops at the query budget', async (t) => {
  t.after(() => installMockFetch());
  process.env.BRAVE_API_KEY = 'k';
  let calls = fakeBrave();
  const wide = await websearch.fetch(buildOptions({ stack: 'react,node', wide: '1' }));
  assert.equal(calls.length, 5 * 2, 'wider: 5 site groups × 2 pages');

  calls = fakeBrave();
  const wide3 = await websearch.fetch(buildOptions({ stack: 'react,node,typescript', wide: '1' }));
  assert.equal(calls.length, 10, 'wider asks the same 10 queries however many skills');
  calls = fakeBrave();
  const deep = await websearch.fetch(buildOptions({ stack: 'react,node,typescript', deep: '1' }));
  assert.equal(calls.length, 40, 'deep: stops at the 40-query budget');
  assert.match(deep.note, /^40 Google queries via brave \(deep\), \d+ more skipped at the 40-query limit/);
  assert.ok(deep.items.length > wide3.items.length * 3, `${deep.items.length} vs ${wide3.items.length} job pages`);
  const zr = deep.items.filter((r) => r.link.includes('ziprecruiter.com')).length;
  assert.ok(zr > wide3.items.filter((r) => r.link.includes('ziprecruiter.com')).length * 3, 'many more ZipRecruiter links');
  assert.equal(wide.items.length, wide3.items.length);
  // every ZipRecruiter skill query ran before the budget ran out
  for (const q of ['site:ziprecruiter.com/c "react"', 'site:ziprecruiter.com/jobs "node"']) assert.ok(calls.some((c) => c.q === q), q);

  process.env.WEB_SEARCH_MAX_QUERIES = '7';
  calls = fakeBrave();
  await websearch.fetch(buildOptions({ stack: 'react,node,typescript', deep: '1' }));
  assert.equal(calls.length, 7);
});

test('a query stops paging when a page brings no new job links', async (t) => {
  t.after(() => installMockFetch());
  process.env.BRAVE_API_KEY = 'k';
  process.env.WEB_SEARCH_SITES = 'ziprecruiter';
  const calls = fakeBrave({ repeat: true });
  const out = await websearch.fetch(buildOptions({ stack: 'react', deep: '1' }));
  // ziprecruiter group (page 1 new, page 2 same links -> stop), then the per-site queries return the same links: 1 page each
  assert.deepEqual(calls.map((c) => [c.q, c.page]).sort(), [
    ['(site:ziprecruiter.com/c OR site:ziprecruiter.com/jobs) "react"', 1],
    ['(site:ziprecruiter.com/c OR site:ziprecruiter.com/jobs) "react"', 2],
    ['site:ziprecruiter.com/c "react"', 1],
    ['site:ziprecruiter.com/jobs "react"', 1],
  ].sort());
  assert.equal(out.items.length, 10, 'each job page once');
});

test('.NET and C# are searched as job-title phrases (Google drops the dot in ".net")', () => {
  assert.deepEqual(termPhrases('.net'), ['".NET developer"', '".NET engineer"', '"ASP.NET"', '"dotnet"']);
  assert.deepEqual(termPhrases('C#'), ['"C# developer"', '"C# engineer"']);
  assert.deepEqual(termPhrases('react'), ['"react"']);
  const [li] = buildQueries(buildOptions({ stack: '.net,c#', wide: '1' }));
  assert.equal(li.q, 'site:linkedin.com/jobs/view (".NET developer" OR ".NET engineer" OR "ASP.NET" OR "dotnet" OR "C# developer" OR "C# engineer")');
  assert.ok(!/"\.net"/i.test(li.q));
  const deep = planQueries(buildOptions({ stack: '.net,dotnet,c#', deep: '1' })).slice(5);
  assert.equal(deep[0].q, 'site:ziprecruiter.com/c (".NET developer" OR ".NET engineer" OR "ASP.NET" OR "dotnet")');
  assert.equal(deep.filter((x) => x.q.startsWith('site:ziprecruiter.com/c ')).length, 2, '".net" and "dotnet" are one skill');
  // at most 8 phrases in one query
  const big = buildQueries(buildOptions({ stack: '.net,c#,c++,react', wide: '1' }))[0].q;
  assert.equal(big.split(' OR ').length, 8);
});

test('sources removed on 2026-12-21 (JSearch, ZipRecruiter API, USAJOBS, Findwork) are ignored, not an error', () => {
  assert.deepEqual(buildOptions({ stack: 'react', sources: 'jsearch,serpapi,findwork' }).sources, ['serpapi']);
  assert.throws(() => buildOptions({ stack: 'react', sources: 'nosuchsource' }), /Unknown source/);
});

test('web searches look back 2 days more than the search window (Google lists job pages late)', async () => {
  const { googleWindow } = await import('../src/sources/websearch.js');
  const now = Date.parse('2026-12-22T12:00:00Z');
  assert.deepEqual(googleWindow(1, now), { n: 3, letter: 'w', qdr: 'd3', brave: '2026-12-19to2026-12-22' });
  assert.equal(googleWindow(7, now).qdr, 'd9');
  assert.deepEqual(googleWindow(0, now), { n: 0, letter: 'm', qdr: 'm', brave: 'pm' });
  process.env.WEB_SEARCH_LAG_DAYS = '0';
  assert.equal(googleWindow(1, now).qdr, 'd1');
  delete process.env.WEB_SEARCH_LAG_DAYS;
});
