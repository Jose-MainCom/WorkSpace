import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSalary, detectWorkType, expandStack, matchStack, salaryMatches, platformOf, pickLink, relativeDate, boardJobKey } from '../src/normalize.js';
import { filterJobs } from '../src/collect.js';
import { ALL_SOURCES } from '../src/sources/index.js';

test('parseSalary handles common formats', () => {
  assert.deepEqual(parseSalary('$120k - $150k'), { min: 120000, max: 150000 });
  assert.deepEqual(parseSalary('USD 100,000–130,000 / year'), { min: 100000, max: 130000 });
  assert.deepEqual(parseSalary('$50/hr'), { min: 104000, max: 104000 });
  assert.deepEqual(parseSalary('Competitive'), { min: null, max: null });
  assert.deepEqual(parseSalary('120K–150K a year'), { min: 120000, max: 150000 });
  assert.deepEqual(parseSalary('25–30 an hour'), { min: 52000, max: 62400 });
});

test('detectWorkType', () => {
  assert.equal(detectWorkType({ title: 'React Dev (Hybrid)', hint: 'remote' }), 'hybrid');
  assert.equal(detectWorkType({ title: 'Dev', location: 'Berlin', description: '3 days office, hybrid setup' }), 'hybrid');
  assert.equal(detectWorkType({ title: 'Dev', location: 'Flexible / Remote' }), 'remote');
  assert.equal(detectWorkType({ title: 'Dev', location: 'Austin, TX' }), 'onsite');
});

test('stack matching uses aliases and word boundaries', () => {
  const ex = expandStack(['node', 'go', 'c++']);
  assert.deepEqual(matchStack({ title: 'Backend (Node.js)', description: '' }, ex), ['node']);
  // "go" must not match the word "go" in a description, only in title/tags
  assert.deepEqual(matchStack({ title: 'Engineer', description: 'ready to go fast' }, ex), []);
  assert.deepEqual(matchStack({ title: 'Golang Engineer', description: '' }, ex), ['go']);
  assert.deepEqual(matchStack({ title: 'C++ Developer', description: '' }, ex), ['c++']);
  assert.deepEqual(matchStack({ title: 'Reactor engineer', description: '' }, expandStack(['react'])), []);
});

test('salary range overlap', () => {
  assert.equal(salaryMatches({ salaryMin: 90000, salaryMax: 120000 }, 100000, null), true);
  assert.equal(salaryMatches({ salaryMin: 50000, salaryMax: 70000 }, 100000, null), false);
  assert.equal(salaryMatches({ salaryMin: 200000, salaryMax: null }, null, 150000), false);
  assert.equal(salaryMatches({ salaryMin: null, salaryMax: null }, 100000, null), null);
});

const now = Date.parse('2026-12-15T00:00:00Z');
const base = { company: 'Acme', location: '', tags: [], description: '', postedAt: '2026-12-10T00:00:00Z' };
const jobs = [
  { ...base, title: 'React Developer', url: 'https://a.com/1?utm_source=x', workType: 'remote', salaryMin: 110000, salaryMax: 140000 },
  { ...base, title: 'React Developer', url: 'https://a.com/1', workType: 'remote', salaryMin: 110000, salaryMax: 140000 }, // dup
  { ...base, title: 'Node + React Engineer', company: 'B', url: 'https://b.com/2', workType: 'hybrid', salaryMin: null, salaryMax: null },
  { ...base, title: 'Senior React Lead', company: 'C', url: 'https://c.com/3', workType: 'onsite', salaryMin: 60000, salaryMax: 70000 },
  { ...base, title: 'Python Dev', company: 'D', url: 'https://d.com/4', workType: 'remote' },
  { ...base, title: 'React Dev', company: 'E', url: 'https://e.com/5', workType: 'remote', postedAt: '2026-10-01T00:00:00Z' },
];

test('filterJobs: stack, dedupe, work type, salary, days, exclude', () => {
  let r = filterJobs(jobs, { stack: ['react'], now });
  assert.equal(r.length, 4); // dup removed, python dropped

  r = filterJobs(jobs, { stack: ['react'], workTypes: ['hybrid', 'onsite'], now });
  assert.deepEqual(r.map((j) => j.company), ['B', 'C']);

  r = filterJobs(jobs, { stack: ['react'], salaryMin: 100000, now });
  assert.deepEqual(r.map((j) => j.company).sort(), ['Acme', 'B', 'E']); // C too low, unknown kept

  r = filterJobs(jobs, { stack: ['react'], salaryMin: 100000, strictSalary: true, now });
  assert.deepEqual(r.map((j) => j.company), ['Acme']);

  r = filterJobs(jobs, { stack: ['react', 'node'], match: 'all', now });
  assert.deepEqual(r.map((j) => j.company), ['B']);

  r = filterJobs(jobs, { stack: ['react'], days: 30, exclude: ['senior'], now });
  assert.deepEqual(r.map((j) => j.company).sort(), ['Acme', 'B']);
});

test('source mappers handle documented API shapes', () => {
  const m = {
    remotive: { id: 1, url: 'https://remotive.com/j/1', title: 'React Dev', company_name: 'X', tags: ['react'], candidate_required_location: 'USA', salary: '$100k-$130k', publication_date: '2026-12-01T10:00:00' },
    remoteok: { id: '9', position: 'Node Eng', company: 'Y', url: 'https://remoteok.com/9', tags: ['node'], salary_min: 90000, salary_max: 0, epoch: 1765000000 },
    arbeitnow: { slug: 'abc', title: 'Vue Dev (Hybrid)', company_name: 'Z', url: 'https://arbeitnow.com/abc', remote: false, location: 'Berlin', tags: [], job_types: ['full time'], created_at: 1765000000 },
    himalayas: { guid: 'g1', title: 'TS Dev', companyName: 'H', applicationLink: 'https://himalayas.app/g1', minSalary: 120000, maxSalary: 160000, currency: 'USD', pubDate: 1765000000 },
    jobicy: { id: 7, url: 'https://jobicy.com/7', jobTitle: 'React Native', companyName: 'J', jobGeo: 'Anywhere', annualSalaryMin: '80000', annualSalaryMax: '100000', salaryCurrency: 'USD', pubDate: '2026-12-01 10:00:00' },
    themuse: { id: 5, name: 'Software Engineer', company: { name: 'M' }, refs: { landing_page: 'https://themuse.com/5' }, locations: [{ name: 'New York, NY' }], contents: '<p>Hybrid, 3 days in office</p>', publication_date: '2026-12-01T00:00:00Z' },
    adzuna: { id: '42', title: 'Java Developer', company: { display_name: 'A' }, redirect_url: 'https://adzuna.com/42', location: { display_name: 'Chicago, IL' }, salary_min: 100000, salary_max: 120000, created: '2026-12-01T00:00:00Z' },
  };
  const expect = { remotive: 'remote', remoteok: 'remote', arbeitnow: 'hybrid', himalayas: 'remote', jobicy: 'remote', themuse: 'hybrid', adzuna: 'onsite' };
  for (const [name, raw] of Object.entries(m)) {
    const j = ALL_SOURCES[name].map(raw);
    assert.ok(j.title && j.url && j.company, `${name} basic fields`);
    assert.equal(j.workType, expect[name], `${name} workType`);
    assert.ok(j.postedAt === null || !Number.isNaN(Date.parse(j.postedAt)), `${name} date`);
  }
  assert.equal(ALL_SOURCES.remotive.map(m.remotive).salaryMin, 100000);
  assert.equal(ALL_SOURCES.remoteok.map(m.remoteok).salaryMax, null);
  assert.equal(ALL_SOURCES.jobicy.map(m.jobicy).salaryMax, 100000);
});

test('platformOf / pickLink / relativeDate', () => {
  assert.equal(platformOf('https://www.indeed.com/viewjob?jk=1'), 'indeed');
  assert.equal(platformOf('https://uk.indeed.co.uk/viewjob?jk=1'), 'indeed');
  assert.equal(platformOf('https://www.ziprecruiter.com/c/X/Job/Y'), 'ziprecruiter');
  assert.equal(platformOf('https://boards.greenhouse.io/x/jobs/1'), 'greenhouse');
  assert.equal(platformOf('not a url'), '');
  assert.equal(platformOf('https://jobs.ashbyhq.com/acme/1'), 'ashby');

  const job = { url: 'https://www.linkedin.com/jobs/view/1', links: [
    { url: 'https://www.ziprecruiter.com/j/1' }, { url: 'https://www.indeed.com/viewjob?jk=1' }, { url: 'javascript:alert(1)' },
  ] };
  assert.deepEqual(pickLink(job, ['indeed', 'ziprecruiter']), { url: 'https://www.indeed.com/viewjob?jk=1', platform: 'indeed' });
  assert.deepEqual(pickLink(job, ['ziprecruiter', 'indeed']), { url: 'https://www.ziprecruiter.com/j/1', platform: 'ziprecruiter' });
  assert.deepEqual(pickLink(job, []), { url: 'https://www.linkedin.com/jobs/view/1', platform: 'linkedin' });
  // Lensa has no API: its links come from Google for Jobs (SerpApi apply options)
  const lensa = { url: 'https://www.example-company.com/careers/1', links: [{ url: 'https://lensa.com/job-v1/acme/remote/software-engineer/abc123' }] };
  assert.equal(platformOf(lensa.links[0].url), 'lensa');
  assert.deepEqual(pickLink(lensa, ['ziprecruiter', 'indeed', 'lensa']), { url: lensa.links[0].url, platform: 'lensa' });

  const t = Date.parse('2026-12-15T12:00:00Z');
  assert.equal(relativeDate('3 days ago', t), '2026-12-12T12:00:00.000Z');
  assert.equal(relativeDate('17 hours ago', t), '2026-12-14T19:00:00.000Z');
  assert.equal(relativeDate('30+ days ago', t), '2026-11-15T12:00:00.000Z');
  assert.equal(relativeDate('', t), null);
});

test('filterJobs: preferred platforms ranked first, platformsOnly filter', () => {
  const list = [
    { ...base, title: 'React Developer', company: 'P', url: 'https://remotive.com/1', workType: 'remote', tags: ['react', 'node'] },
    { ...base, title: 'React Dev', company: 'Q', url: 'https://boards.greenhouse.io/q/1', workType: 'remote',
      links: [{ url: 'https://www.ziprecruiter.com/j/q1' }] },
    { ...base, title: 'React Engineer', company: 'R', url: 'https://www.indeed.com/viewjob?jk=r1', workType: 'remote' },
  ];
  const opts = { stack: ['react', 'node'], platforms: ['indeed', 'ziprecruiter'], now };
  let r = filterJobs(list, opts);
  assert.deepEqual(r.map((j) => j.company), ['R', 'Q', 'P']);
  assert.equal(r[1].url, 'https://www.ziprecruiter.com/j/q1');
  assert.ok(!('links' in r[1]));

  r = filterJobs(list, { ...opts, platformsOnly: true });
  assert.deepEqual(r.map((j) => j.company), ['R', 'Q']);

  // Without preferences the old order applies: most stack matches first.
  assert.equal(filterJobs(list, { stack: ['react', 'node'], now })[0].company, 'P');
});

test('Google for Jobs mapper (serpapi)', () => {
  const sp = ALL_SOURCES.serpapi.map({
    job_id: 'y', title: 'Node Dev', company_name: 'F', location: 'Austin, TX', via: 'ZipRecruiter',
    apply_options: [{ title: 'ZipRecruiter', link: 'https://www.ziprecruiter.com/j/y' }],
    detected_extensions: { posted_at: '2 days ago', salary: '$50–$60 an hour' },
  });
  assert.equal(sp.workType, 'onsite');
  assert.equal(sp.url, 'https://www.ziprecruiter.com/j/y');
  assert.deepEqual([sp.salaryMin, sp.salaryMax], [104000, 124800]);
  assert.ok(Date.parse(sp.postedAt) > 0);
});

test('fetchAllDetailed: slow sources answer later from the cache (waitMs)', async () => {
  const { fetchAllDetailed } = await import('../src/collect.js');
  let calls = 0;
  ALL_SOURCES.slowtest = {
    name: 'slowtest',
    async fetch() { calls++; await new Promise((r) => setTimeout(r, 200)); return [{ title: 'React Dev', url: 'https://x.com/1' }]; },
    map: (x) => x,
  };
  const prev = process.env.DISCOVER;
  process.env.DISCOVER = '0';
  try {
    const store = new Map();
    const cache = { get: (k) => store.get(k), set: (k, v) => store.set(k, v) };
    const opts = { stack: ['react'], workTypes: ['remote'], sources: ['slowtest'] };
    const first = await fetchAllDetailed(opts, cache, { waitMs: 20 });
    assert.equal(first.status[0].pending, true);
    assert.equal(first.jobs.length, 0);
    const second = await fetchAllDetailed(opts, cache, { waitMs: 20 }); // joins the running fetch
    assert.equal(second.status[0].pending, true);
    await new Promise((r) => setTimeout(r, 300));
    const third = await fetchAllDetailed(opts, cache, { waitMs: 20 });
    assert.deepEqual([third.status[0].ok, third.status[0].cached, third.jobs.length], [true, true, 1]);
    assert.equal(calls, 1);
  } finally {
    delete ALL_SOURCES.slowtest;
    if (prev === undefined) delete process.env.DISCOVER; else process.env.DISCOVER = prev;
  }
});

test('.NET and C# roles: matched in titles, not in look-alikes', () => {
  const ex = expandStack(['.net', 'c#']);
  const hits = (title) => matchStack({ title, tags: [], description: '' }, ex);
  assert.deepEqual(hits('Software Engineer (C#/.NET)'), ['.net', 'c#']);
  assert.deepEqual(hits('ASP.NET Core Engineer'), ['.net']);
  assert.deepEqual(hits('Blazor Developer'), ['.net']);
  assert.deepEqual(hits('Dotnet developer'), ['.net']);
  for (const t of ['Network Engineer', 'Senior Engineer - Net Zero', 'C++ developer', 'Clinical Data Specialist']) assert.deepEqual(hits(t), [], t);
});

test('region filter knows local country names; Arbeitnow jobs without a country are German', () => {
  const ar = (location) => ALL_SOURCES.arbeitnow.map({ slug: location, title: '.NET Developer', company_name: `Z ${location}`, url: `https://arbeitnow.com/${encodeURIComponent(location)}`, location, tags: [], created_at: 1765000000 });
  assert.deepEqual(ar('Zwolle, Overijssel, Nederland').countries, ['nl']);
  assert.deepEqual(ar('Berlin-Mitte').countries, ['de'], 'Arbeitnow names no country: Germany');
  assert.deepEqual(ar('Wien, Österreich').countries, ['at']);
  const jobs = ['Zwolle, Overijssel, Nederland', 'Berlin-Mitte', 'Remote'].map((l) => ({ ...ar(l), workType: 'onsite' }));
  const kept = (country) => filterJobs(jobs, { stack: ['.net'], workTypes: ['onsite'], country, platforms: [] }).map((j) => j.location);
  assert.deepEqual(kept('us'), [], 'no European jobs in a US search');
  assert.deepEqual(kept('de').sort(), ['Berlin-Mitte', 'Remote']);
  assert.deepEqual(kept('nl'), ['Zwolle, Overijssel, Nederland']);
});

test('Himalayas: keyword search in the wanted country; allowed countries kept for the filter', async () => {
  const { installMockFetch, mockCalls } = await import('../dev/mock-fetch.js');
  const real = globalThis.fetch;
  installMockFetch();
  try {
    mockCalls.length = 0;
    await ALL_SOURCES.himalayas.fetch({ stack: ['.net', 'c#'], country: 'us', maxPages: 2 });
    const urls = mockCalls.filter((c) => c.host === 'himalayas.app').map((c) => new URL(c.url));
    assert.deepEqual(urls.map((u) => [u.pathname, u.searchParams.get('q'), u.searchParams.get('country'), u.searchParams.get('page')]),
      [['/jobs/api/search', '.net', 'US', '1'], ['/jobs/api/search', 'c#', 'US', '1']], 'one search per skill (a short page ends it)');
  } finally { globalThis.fetch = real; }
  assert.equal(ALL_SOURCES.himalayas.byKeyword, true);
  const map = (locationRestrictions) => ALL_SOURCES.himalayas.map({ guid: 'g', title: '.NET Dev', companyName: 'H', applicationLink: 'https://himalayas.app/g', locationRestrictions, pubDate: 1765000000 });
  assert.deepEqual([map(['United States']).location, map(['United States']).countries], ['United States', ['us']]);
  const many = map(['Austria', 'Belgium', 'Germany', 'United States', 'Canada']);
  assert.equal(many.location, 'Remote (United States + 4 countries)');
  assert.deepEqual(many.countries.sort(), ['at', 'be', 'ca', 'de', 'us']);
  assert.deepEqual([map([]).location, map([]).countries], ['Remote', undefined], 'worldwide');
});

test('boardJobKey: one key per LinkedIn / Indeed job however the link is written; filterJobs keeps one copy', () => {
  const li = ['https://www.linkedin.com/jobs/view/4200000001', 'https://www.linkedin.com/jobs/view/senior-react-developer-at-lumen-retail-4200000001?trk=public_jobs',
    'www.linkedin.com/jobs/view/4200000001/', 'https://www.linkedin.com/jobs/search/?currentJobId=4200000001&keywords=react'];
  assert.deepEqual([...new Set(li.map(boardJobKey))], ['li:4200000001']);
  assert.equal(boardJobKey('https://www.indeed.com/viewjob?jk=1E6E49448374145B&from=serp'), 'in:1e6e49448374145b');
  assert.equal(boardJobKey('https://uk.indeed.co.uk/rc/clk?jk=1e6e49448374145b'), 'in:1e6e49448374145b');
  assert.equal(boardJobKey('https://jobs.lever.co/acme/1234567'), '');
  const copy = (url, title, company) => ({ id: url, source: 'test', title, company, url, workType: 'remote', location: 'Remote', description: 'React' });
  const kept = filterJobs([copy(li[0], 'Senior React Developer', 'Lumen Retail'), copy(li[1], 'Sr. React Developer', 'Lumen Retail Inc.')], { stack: ['react'], workTypes: ['remote'] });
  assert.equal(kept.length, 1);
});
