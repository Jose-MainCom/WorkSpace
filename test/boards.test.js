import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { parseBoardUrl, boardsInText, getStore, resetStore } from '../src/sites.js';
import { checkBoard, discoverFromJobs, guessCompany, slugCandidates, collectBoards, clearBoardCache } from '../src/sources/boards.js';
import { countriesIn, matchDetails, expandStack } from '../src/normalize.js';
import { filterJobs } from '../src/collect.js';

const realFetch = globalThis.fetch;
const dir = mkdtempSync(path.join(tmpdir(), 'jc-boards-'));
const DEMO_SEED = new URL('../dev/sites.demo.json', import.meta.url).pathname;

before(() => {
  installMockFetch();
  process.env.SITES_SEED = DEMO_SEED;
  process.env.SITES_DB = path.join(dir, 'sites.json');
  resetStore();
  clearBoardCache();
});
after(() => {
  globalThis.fetch = realFetch;
  resetStore();
  rmSync(dir, { recursive: true, force: true });
});

test('parseBoardUrl recognizes job-board links', () => {
  const cases = {
    'https://boards.greenhouse.io/acme/jobs/123': 'greenhouse:acme',
    'https://job-boards.greenhouse.io/acme': 'greenhouse:acme',
    'https://boards.greenhouse.io/embed/job_app?for=acme&token=1': 'greenhouse:acme',
    'https://boards-api.greenhouse.io/v1/boards/acme/jobs': 'greenhouse:acme',
    'https://jobs.lever.co/acme/1234-abcd/apply': 'lever:acme',
    'https://jobs.ashbyhq.com/acme/uuid': 'ashby:acme',
    'https://apply.workable.com/acme/j/ABC123/': 'workable:acme',
    'https://jobs.smartrecruiters.com/AcmeInc/744000': 'smartrecruiters:AcmeInc',
    'https://acme.recruitee.com/o/backend-dev': 'recruitee:acme',
  };
  for (const [u, want] of Object.entries(cases)) {
    const r = parseBoardUrl(u);
    assert.equal(r && `${r.ats}:${r.token}`, want, u);
  }
  for (const u of ['https://apply.workable.com/j/ABC123', 'https://www.indeed.com/viewjob?jk=1', 'https://jobs.lever.co/', 'javascript:alert(1)']) {
    assert.equal(parseBoardUrl(u), null, u);
  }
  assert.deepEqual(boardsInText('Apply at <a href="https://jobs.lever.co/zeta/9">here</a> today'), [{ ats: 'lever', token: 'zeta' }]);
});

test('each ATS adapter maps its API format', async () => {
  const store = getStore();
  const by = {};
  for (const s of store.enabled()) by[s.ats] = await checkBoard(s);

  const gh = by.greenhouse;
  assert.equal(gh.total, 3);
  assert.deepEqual(gh.jobs.map((j) => j.title), ['Senior Frontend Engineer (React)', 'Backend Engineer, Node.js']); // sales role dropped
  const fe = gh.jobs[0];
  assert.equal(fe.workType, 'remote');
  assert.deepEqual(fe.countries, ['us']);
  assert.deepEqual([fe.salaryMin, fe.salaryMax], [150000, 185000]); // from the description
  assert.match(fe.description, /React, TypeScript/); // entity-encoded HTML decoded
  assert.deepEqual(gh.jobs[1].countries, ['ie']);

  const lv = by.lever.jobs[0];
  assert.equal(lv.workType, 'hybrid');
  assert.deepEqual([lv.salaryMin, lv.salaryMax], [120000, 150000]);
  assert.match(lv.description, /TypeScript/);

  const ab = by.ashby.jobs[0];
  assert.equal(ab.workType, 'remote');
  assert.deepEqual(ab.countries, ['us']);
  assert.equal(ab.salaryMax, 170000);

  assert.equal(by.workable.company, 'Nimbus Data');
  assert.deepEqual(by.workable.jobs[0].countries, ['de']);
  assert.equal(by.smartrecruiters.jobs[0].url, 'https://jobs.smartrecruiters.com/HelioTech/7440001');
  assert.equal(by.smartrecruiters.jobs[0].workType, 'onsite');
  const rc = by.recruitee.jobs[0];
  assert.equal(rc.workType, 'remote');
  assert.equal(rc.salaryMin, 70 * 2080);
  assert.equal(rc.postedAt, '2026-12-14T10:00:00.000Z');
});

test('collectBoards + filterJobs: country filter and relevance order', async () => {
  const r = await collectBoards({ waitMs: 5000 });
  assert.equal(r.ready, 6);
  const out = filterJobs(r.jobs, { stack: ['react', 'node'], country: 'us', now: Date.now() });
  const titles = out.map((j) => j.title);
  assert.ok(!titles.includes('Backend Engineer, Node.js'), 'Dublin job dropped for country=us');
  assert.ok(!titles.includes('Python Data Engineer'));
  // Stack in the title ranks above stack only in the description
  assert.ok(titles.indexOf('Senior Node.js Engineer') < titles.indexOf('Full Stack Developer'));
  const again = await collectBoards({ waitMs: 5000 });
  assert.ok(again.cached);
});

test('discovery and guessing add boards to the DB file', async () => {
  const store = getStore();
  const before = store.list().length;
  const added = discoverFromJobs([
    { source: 'jsearch', company: 'Zeta', url: 'https://www.indeed.com/viewjob?jk=1', links: [{ url: 'https://jobs.lever.co/zeta/abc' }], description: '' },
    { source: 'remotive', company: 'Kappa', url: 'https://remotive.com/1', description: 'Apply: https://jobs.ashbyhq.com/kappa/123' },
    { source: 'remotive', company: 'Acme', url: 'https://boards.greenhouse.io/acmecloud/jobs/1' }, // already known
  ]);
  assert.deepEqual(added.map((s) => s.id).sort(), ['ashby:kappa', 'lever:zeta']);

  assert.deepEqual(slugCandidates('Northwind Labs, Inc.'), ['northwind']);
  assert.deepEqual(slugCandidates('Lumen Retail'), ['lumenretail', 'lumen-retail']);
  const guessed = await guessCompany('Northwind Labs');
  assert.deepEqual(guessed.map((s) => s.id), ['greenhouse:northwind']);
  assert.equal(store.get('greenhouse:northwind').jobs, 1);
  assert.deepEqual(await guessCompany('Northwind Labs'), [], 'each company is tried once');

  store.flush();
  const saved = JSON.parse(readFileSync(process.env.SITES_DB, 'utf8'));
  assert.equal(saved.sites.length, before + 3);
  assert.ok(saved.tried.includes('northwind'));

  // Removed sites stay removed, even when discovered again.
  assert.ok(store.remove('lever:zeta'));
  discoverFromJobs([{ source: 'jsearch', url: 'https://jobs.lever.co/zeta/abc' }]);
  assert.ok(store.get('lever:zeta').removed);
  resetStore();
  assert.ok(getStore().get('lever:zeta').removed, 'removal survives a reload');
});

test('country filter applies to every source; country=any turns it off', async () => {
  const { buildOptions } = await import('../src/options.js');
  const list = [
    { title: 'React Dev', company: 'A', url: 'https://a.com/1', location: 'Berlin', workType: 'remote', tags: [], description: '' },
    { title: 'React Dev', company: 'B', url: 'https://b.com/1', location: 'Worldwide', workType: 'remote', tags: [], description: '' },
    { title: 'React Dev', company: 'C', url: 'https://c.com/1', location: 'Austin, TX', workType: 'onsite', tags: [], description: '' },
  ];
  const us = buildOptions({ stack: 'react' });
  assert.deepEqual(filterJobs(list, us).map((j) => j.company).sort(), ['B', 'C']);
  const any = buildOptions({ stack: 'react', country: 'any' });
  assert.equal(any.country, undefined);
  assert.equal(filterJobs(list, any).length, 3);
});

test('only "not found" answers switch a board off', () => {
  const store = getStore();
  const id = 'recruitee:quantafin';
  for (let i = 0; i < 5; i++) store.record(id, { error: 'timed out', status: undefined });
  assert.equal(store.get(id).enabled, true);
  for (let i = 0; i < 3; i++) store.record(id, { error: 'HTTP 404', status: 404 });
  assert.equal(store.get(id).enabled, false);
  store.add({ ats: 'recruitee', token: 'quantafin' }); // adding again switches it back on
  assert.equal(store.get(id).enabled, true);
});

test('countriesIn and matchDetails', () => {
  assert.deepEqual(countriesIn('Hybrid - Helsinki, Uusimaa'), ['fi']);
  assert.deepEqual(countriesIn('US-CA-Menlo Park'), ['us']);
  assert.deepEqual(countriesIn('Remote'), []);
  const ex = expandStack(['react', 'node']);
  assert.deepEqual(matchDetails({ title: 'React Engineer', tags: ['node'], description: '' }, ex), { hits: ['react', 'node'], score: 5 });
  assert.deepEqual(matchDetails({ title: 'Engineer', tags: [], description: 'We use React' }, ex), { hits: ['react'], score: 1 });
});
