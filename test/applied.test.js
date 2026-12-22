// Jobs applied to before stay out of later searches: every profile of the same person, Find jobs (marked, hidden by
// the page, not in the CSV), and after the profile they were applied from is deleted.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { roleKey, jobKeys, appliedBefore } from '../src/applied.js';

test('a job is known by its links, its title + company and its role at the company', () => {
  assert.equal(roleKey({ title: 'Senior React Developer (Remote)', company: 'Acme, Inc.' }), roleKey({ title: 'Sr. React Engineer', company: 'ACME' }));
  assert.notEqual(roleKey({ title: 'Senior React Developer', company: 'Acme' }), roleKey({ title: 'Junior React Developer', company: 'Acme' }));
  assert.notEqual(roleKey({ title: 'React Developer', company: 'Acme' }), roleKey({ title: 'React Developer', company: 'Birch' }));
  assert.equal(roleKey({ title: 'React Developer', company: '' }), '', 'no company: no role key');
  const keys = jobKeys({ title: 'React Developer', company: 'Acme', url: 'https://www.indeed.com/viewjob?jk=1&utm_source=x',
    companyUrl: 'https://boards.greenhouse.io/acme/jobs/9', links: [{ url: 'https://www.ziprecruiter.com/c/Acme/Job/1' }, 'javascript:alert(1)'] });
  assert.ok(keys.includes('www.indeed.com/viewjob?jk=1') && keys.includes('boards.greenhouse.io/acme/jobs/9') && keys.includes('www.ziprecruiter.com/c/acme/job/1'));
  assert.ok(!keys.some((k) => k.startsWith('javascript')));
  const applied = new Set(keys);
  assert.ok(appliedBefore({ title: 'Other title', company: 'Other', url: 'https://boards.greenhouse.io/acme/jobs/9' }, applied), 'its company-site link');
  assert.ok(appliedBefore({ title: 'React Engineer (Hybrid)', company: 'Acme LLC', url: 'https://example.com/x' }, applied), 'the same role there');
  assert.ok(!appliedBefore({ title: 'Data Engineer', company: 'Acme', url: 'https://example.com/y' }, applied));
  assert.ok(!appliedBefore({ title: 'React Developer', company: 'Acme' }, new Set()));
});

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-applied-'));
let server; let alice; let bob;
before(async () => {
  installMockFetch();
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
  [alice, bob] = [client(base), client(base)];
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob']]) {
    assert.equal((await c.post('/api/auth/register', { name, email: `${name}@example.com`, password: `${name}-password-1`, agree: true })).status, 201);
  }
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) {
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved', maxProfiles: 10 })).status, 200);
  }
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob']]) {
    assert.equal((await c.post('/api/auth/login', { email: `${name}@example.com`, password: `${name}-password-1` })).status, 200);
  }
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

const PROFILE = { fullName: 'Alice Example', email: 'alice.candidate@example.com', skills: 'react, typescript', workTypes: ['remote', 'hybrid'], country: 'us' };
const queued = async (c, pid) => (await c.get(`/api/profiles/${pid}/matches?limit=200&status=`)).json.matches;

test('applied in one profile: never queued in another, hidden in Find jobs, still after that profile is deleted', async () => {
  const a = (await alice.post('/api/profiles', { ...PROFILE, label: 'A' })).json.profile;
  let r = await alice.post(`/api/profiles/${a.id}/run`);
  assert.equal(r.status, 200, r.body);
  const list = await queued(alice, a.id);
  const job = list[0];
  assert.ok(job, 'jobs queued in A');
  const CO = job.job.company;
  assert.equal((await alice.patch(`/api/matches/${job.id}`, { status: 'applied' })).status, 200);

  // another profile of the same person: everything else, not that one
  const b = (await alice.post('/api/profiles', { ...PROFILE, label: 'B' })).json.profile;
  r = await alice.post(`/api/profiles/${b.id}/run`);
  assert.ok(r.json.run.added > 0);
  assert.ok(r.json.run.skippedApplied >= 1, JSON.stringify(r.json.run));
  assert.ok(!(await queued(alice, b.id)).some((x) => x.job.company === CO));

  // Find jobs: marked (the page hides it), and left out of the CSV; someone else sees it as usual
  const q = '/api/search?stack=react,typescript&work=remote,hybrid';
  r = await alice.get(q);
  const hit = r.json.jobs.filter((j) => j.company === CO && j.title === job.job.title);
  assert.ok(hit.length && hit.every((j) => j.appliedBefore), JSON.stringify(hit));
  assert.equal(r.json.appliedBefore, r.json.jobs.filter((j) => j.appliedBefore).length);
  const csv = (await alice.get(q.replace('/api/search', '/api/search.csv'))).body;
  assert.ok(!csv.includes(job.job.url), 'not in the CSV');
  r = await bob.get(q);
  assert.ok(r.json.jobs.some((j) => j.company === CO) && !r.json.jobs.some((j) => j.appliedBefore));
  assert.equal(r.json.appliedBefore, 0);

  // profile A deleted with its applied job: the job still stays out
  assert.equal((await alice.del(`/api/profiles/${a.id}`)).status, 200);
  const c = (await alice.post('/api/profiles', { ...PROFILE, label: 'C' })).json.profile;
  r = await alice.post(`/api/profiles/${c.id}/run`);
  assert.ok(r.json.run.skippedApplied >= 1);
  assert.ok(!(await queued(alice, c.id)).some((x) => x.job.company === CO));
  assert.equal((await alice.get('/api/me')).json.user.appliedKeys, undefined, 'the keys are never sent');
});
