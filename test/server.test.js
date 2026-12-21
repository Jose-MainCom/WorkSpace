import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';

import { client } from './helpers.js';

const realFetch = globalThis.fetch;
let server; let base; let c;

const tmp = mkdtempSync(path.join(tmpdir(), 'jc-server-'));

before(async () => {
  installMockFetch();
  process.env.SITES_SEED = new URL('../dev/sites.demo.json', import.meta.url).pathname;
  process.env.SITES_DB = path.join(tmp, 'sites.json');
  process.env.DATA_DIR = tmp;
  process.env.ADMIN_EMAIL = 'admin@example.com';
  process.env.ADMIN_PASSWORD = 'admin-password-123';
  process.env.DISCOVER = '0'; // keep results deterministic
  process.env.RATE_LIMIT_PER_MIN = '1000';
  process.env.JSEARCH_API_KEY = 'test';
  process.env.SERPAPI_KEY = 'test';
  process.env.ZIPRECRUITER_API_KEY = 'test';
  delete process.env.PREFERRED_PLATFORMS;
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  c = client(base);
  const r = await c.post('/api/auth/login', { email: 'admin@example.com', password: 'admin-password-123' });
  assert.equal(r.status, 200, r.body);
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

const request = (method, p, body) => c.request(method, p, body);
const get = (p) => c.get(p);

test('serves the UI', async () => {
  const r = await get('/');
  assert.equal(r.status, 200);
  assert.match(r.body, /Job Collector/);
  assert.equal((await get('/../package.json')).status, 404);
});

test('search: stack + work type + salary', async () => {
  const r = await get('/api/search?stack=react,node&work=remote,hybrid&salaryMin=100k');
  assert.equal(r.status, 200);
  const d = JSON.parse(r.body);
  assert.ok(d.count > 0);
  for (const j of d.jobs) {
    assert.ok(['remote', 'hybrid'].includes(j.workType));
    if (j.salaryMax != null) assert.ok(j.salaryMax >= 100000, `${j.title} salary`);
    assert.ok(j.matched.length > 0);
  }
  const titles = d.jobs.map((j) => j.title);
  assert.ok(!titles.includes('Python Data Engineer'));
  assert.ok(!titles.includes('Node.js Developer')); // onsite
  assert.ok(titles.includes('React Native Developer')); // 85k–105k overlaps 100k+
});

test('search: onsite only skips remote-only boards', async () => {
  const d = JSON.parse((await get('/api/search?stack=node&work=onsite')).body);
  // ZipRecruiter job ranked before the non-preferred one
  assert.deepEqual(d.jobs.map((j) => j.title), ['Node.js Engineer', 'Node.js Developer']);
  assert.equal(d.jobs[0].platform, 'ziprecruiter');
  assert.equal(d.jobs[0].salaryMin, 55 * 2080); // hourly -> yearly
  assert.ok(d.status.find((s) => s.source === 'remotive').skipped);
});

test('search: strict salary and second call is cached', async () => {
  const d = JSON.parse((await get('/api/search?stack=react&strict=1')).body);
  assert.ok(d.jobs.every((j) => j.salaryMin != null || j.salaryMax != null));
  const d2 = JSON.parse((await get('/api/search?stack=react&strict=1&exclude=intern')).body);
  assert.ok(d2.status.filter((s) => s.ok && s.source !== 'shared').every((s) => s.cached), 'the shared pool is read directly');
});

test('search: Indeed / ZipRecruiter links come first and duplicates collapse', async () => {
  const d = JSON.parse((await get('/api/search?stack=react,node')).body);
  const preferred = ['ziprecruiter', 'indeed', 'jobright'];
  const firstOther = d.jobs.findIndex((j) => !preferred.includes(j.platform));
  assert.ok(firstOther > 0);
  assert.ok(d.jobs.slice(firstOther).every((j) => !preferred.includes(j.platform)), 'preferred jobs ranked first');
  // Same job from JSearch (LinkedIn + Indeed links) and SerpApi (Indeed link): one result, Indeed link
  const lumen = d.jobs.filter((j) => j.company === 'Lumen Retail');
  assert.equal(lumen.length, 1);
  assert.match(lumen[0].url, /^https:\/\/www\.indeed\.com\/viewjob\?jk=a1b2c3/);
  assert.equal(lumen[0].workType, 'hybrid');
  // Greenhouse + ZipRecruiter links -> ZipRecruiter picked
  assert.equal(d.jobs.find((j) => j.company === 'Quill Analytics').platform, 'ziprecruiter');
  assert.ok(d.status.find((s) => s.source === 'jsearch').ok);
  assert.ok(d.status.find((s) => s.source === 'serpapi').ok);

  const only = JSON.parse((await get('/api/search?stack=react,node&platformsOnly=1')).body);
  assert.ok(only.count >= 4);
  assert.ok(only.jobs.every((j) => preferred.includes(j.platform)));

  const zr = JSON.parse((await get('/api/search?stack=react,node&platforms=ziprecruiter&platformsOnly=1')).body);
  assert.ok(zr.count >= 2 && zr.jobs.every((j) => j.platform === 'ziprecruiter'));
});

test('search: company boards are included', async () => {
  const d = JSON.parse((await get('/api/search?stack=react')).body);
  const fe = d.jobs.find((j) => j.title === 'Senior Frontend Engineer (React)');
  assert.ok(fe, 'greenhouse job found');
  assert.equal(fe.platform, 'greenhouse');
  assert.equal(fe.salaryMin, 150000);
  assert.ok(!d.jobs.some((j) => j.title === 'Account Executive'));
  assert.match(d.status.find((s) => s.source === 'boards').note, /^6\/6 company boards/);
});

test('sites API: list, add by company or link, remove', async () => {
  let d = JSON.parse((await get('/api/sites')).body);
  assert.equal(d.total, 6);
  assert.ok(d.sites.every((s) => s.url && s.ats));

  let r = await request('POST', '/api/sites', { company: 'Northwind Labs' });
  assert.equal(r.status, 201);
  assert.deepEqual(JSON.parse(r.body).added.map((s) => s.id), ['greenhouse:northwind']);

  r = await request('POST', '/api/sites', { url: 'https://job-boards.greenhouse.io/northwind/jobs/9101' });
  assert.equal(r.status, 200);
  assert.equal(JSON.parse(r.body).existing[0].id, 'greenhouse:northwind');

  assert.equal((await request('POST', '/api/sites', { url: 'https://example.com/careers' })).status, 400);
  assert.equal((await request('POST', '/api/sites', { url: 'https://jobs.lever.co/nosuchboard' })).status, 400);
  assert.equal((await request('POST', '/api/sites', { company: 'No Such Company' })).status, 400);

  // new board shows up in searches
  const s = JSON.parse((await get('/api/search?stack=node&work=onsite')).body);
  assert.ok(s.jobs.some((j) => j.title === 'Node.js Platform Engineer'));

  assert.equal((await request('DELETE', '/api/sites?id=greenhouse:northwind')).status, 200);
  d = JSON.parse((await get('/api/sites')).body);
  assert.ok(!d.sites.some((x) => x.id === 'greenhouse:northwind'));
  assert.equal((await request('DELETE', '/api/sites?id=greenhouse:northwind')).status, 404);
});

test('ZipRecruiter API source, Jobright links and regions', async () => {
  let d = JSON.parse((await get('/api/search?stack=react,typescript')).body);
  const zr = d.jobs.find((j) => j.company === 'Pinecrest Media');
  assert.equal(zr.source, 'ziprecruiter');
  assert.equal(zr.platform, 'ziprecruiter');
  assert.equal(zr.workType, 'remote');
  assert.equal(zr.salaryMin, 105000);
  assert.equal(d.jobs[0].platform, 'ziprecruiter', 'ZipRecruiter ranked first by default');

  // Ask for Jobright links: the Lumen Retail job comes with its Jobright link
  d = JSON.parse((await get('/api/search?stack=react&platforms=jobright&platformsOnly=1')).body);
  assert.deepEqual(d.jobs.map((j) => [j.company, j.platform]), [['Lumen Retail', 'jobright']]);
  assert.match(d.jobs[0].url, /^https:\/\/jobright\.ai\/jobs\/info\//);

  // Region: ZipRecruiter only covers US/Canada; US-located jobs drop out for gb
  d = JSON.parse((await get('/api/search?stack=react&country=gb')).body);
  assert.match(d.status.find((s) => s.source === 'ziprecruiter').note, /US and Canada/);
  assert.ok(!d.jobs.some((j) => /, (IL|TX|CO|NY)\b/.test(j.location)));

  const regions = JSON.parse((await get('/api/regions')).body);
  assert.equal(regions.us, 'United States');
  assert.equal((await get('/api/search?stack=react&country=usa')).status, 400);

  const sources = JSON.parse((await get('/api/sources')).body);
  assert.deepEqual(sources.find((s) => s.name === 'jsearch').linksTo.slice(0, 3), ['ziprecruiter', 'indeed', 'jobright']);
});

test('csv export', async () => {
  const r = await get('/api/search.csv?stack=react');
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /text\/csv/);
  assert.match(r.body.split('\n')[0], /^title,company,workType/);
});

test('validation errors are 400', async () => {
  assert.equal((await get('/api/search')).status, 400);
  assert.equal((await get('/api/search?stack=react&work=moon')).status, 400);
  assert.equal((await get('/api/search?stack=react&salaryMin=200k&salaryMax=100k')).status, 400);
  assert.equal((await get('/api/search?stack=react&salaryMin=lots')).status, 400);
});
