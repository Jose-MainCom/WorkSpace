import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSalary, detectWorkType, expandStack, matchStack, salaryMatches } from '../src/normalize.js';
import { filterJobs } from '../src/collect.js';
import { ALL_SOURCES } from '../src/sources/index.js';

test('parseSalary handles common formats', () => {
  assert.deepEqual(parseSalary('$120k - $150k'), { min: 120000, max: 150000 });
  assert.deepEqual(parseSalary('USD 100,000–130,000 / year'), { min: 100000, max: 130000 });
  assert.deepEqual(parseSalary('$50/hr'), { min: 104000, max: 104000 });
  assert.deepEqual(parseSalary('Competitive'), { min: null, max: null });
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
