// Review & apply → 🗑 Clear jobs: remove found job links still to apply to (a stage, with the list's filters);
// applied jobs never; cleared ones kept out of later searches unless asked otherwise.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-clear-'));
let server; let alice; let bob;

const PROFILE = {
  label: 'React', fullName: 'Alice Example', email: 'alice.candidate@example.com', skills: 'react, node',
  workTypes: ['remote', 'hybrid', 'onsite'], country: 'us',
};
const CSV = 'title,company,url,location,workType\n'
  + 'React Engineer,Acme,https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea0001,"Denver, CO",remote\n'
  + 'Node Developer,Birch,https://boards.greenhouse.io/birch/jobs/1002,"Austin, TX",onsite\n'
  + 'React Native Developer,Cedar,https://jobs.ashbyhq.com/cedar/1003,Remote,remote\n'
  + 'Frontend Engineer,Dune,https://boards.greenhouse.io/dune/jobs/1004,Remote,remote\n'
  + 'Platform Engineer,Elm,https://boards.greenhouse.io/elm/jobs/1005,Remote,remote\n';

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
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' })).status, 200);
  }
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob']]) {
    assert.equal((await c.post('/api/auth/login', { email: `${name}@example.com`, password: `${name}-password-1` })).status, 200);
  }
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

async function setup(label, text = CSV) {
  const p = (await alice.post('/api/profiles', { ...PROFILE, label })).json.profile;
  assert.equal((await alice.post(`/api/profiles/${p.id}/import`, { text })).json.added, 5);
  const list = (await alice.get(`/api/profiles/${p.id}/matches?limit=50`)).json.matches;
  const by = (company) => list.find((x) => x.job.company === company);
  return { p, by };
}
const titles = async (pid, status = '') => (await alice.get(`/api/profiles/${pid}/matches?limit=50${status ? `&status=${status}` : ''}`)).json.matches
  .map((x) => x.job.company).sort();

test('clear the filtered jobs of a stage: counted first, applied jobs never, kept out of later searches', async () => {
  const { p, by } = await setup('Clear');
  assert.equal((await alice.patch(`/api/matches/${by('Elm').id}`, { status: 'applied' })).status, 200);
  assert.equal((await alice.patch(`/api/matches/${by('Dune').id}`, { status: 'saved' })).status, 200);
  const url = `/api/profiles/${p.id}/clear`;

  // dry run: the filtered list of New, and the whole stage
  let r = await alice.post(url, { status: 'new', q: 'react', dryRun: true });
  assert.deepEqual([r.json.count, r.json.total, r.json.byStatus], [2, 3, { new: 2 }]);
  assert.deepEqual(await titles(p.id), ['Acme', 'Birch', 'Cedar', 'Dune', 'Elm'], 'a dry run changes nothing');

  // only New / Saved / Skipped; other people's profiles: no
  assert.equal((await alice.post(url, { status: 'applied' })).status, 400);
  assert.equal((await bob.post(url, { status: 'new' })).status, 404);

  r = await alice.post(url, { status: 'new', q: 'react' });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.cleared, r.json.keptOut, r.json.profile.clearedCount], [2, true, 2]);
  assert.deepEqual(await titles(p.id), ['Birch', 'Dune', 'Elm']);
  assert.equal(r.json.profile.clearedKeys, undefined, 'the keys stay on the server');
  assert.equal(r.json.profile.counts.new, 1);

  // later searches / imports don't queue them again (same link, or same title + company)
  const { queueJobs } = await import('../src/autopilot.js');
  const { getDb } = await import('../src/store.js');
  const again = queueJobs(getDb().profiles.get(p.id), [
    { title: 'React Engineer', company: 'Acme', url: 'https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea0001' },
    { title: 'React Native Developer', company: 'Cedar', url: 'https://www.indeed.com/viewjob?jk=cedar1' },
    { title: 'Vue Developer', company: 'Fir', url: 'https://boards.greenhouse.io/fir/jobs/1006' },
  ], { reason: 'manual' });
  assert.deepEqual(again.added.map((x) => x.job.company), ['Fir']);

  // "Everything" clears New + Saved + Skipped, never Applied
  r = await alice.post(url, { status: '', keepOut: false });
  assert.deepEqual([r.json.cleared, r.json.byStatus, r.json.keptOut], [3, { new: 2, saved: 1 }, false]);
  assert.deepEqual(await titles(p.id), ['Elm']);
  assert.equal(r.json.profile.clearedCount, 2, 'not remembered this time');
  const back = queueJobs(getDb().profiles.get(p.id), [{ title: 'Vue Developer', company: 'Fir', url: 'https://boards.greenhouse.io/fir/jobs/1006' }], { reason: 'manual' });
  assert.equal(back.added.length, 1, 'a job cleared without "keep out" can come back');

  // let the kept-out ones come back
  r = await alice.del(`/api/profiles/${p.id}/cleared`);
  assert.equal(r.json.profile.clearedCount, 0);
  const acme = queueJobs(getDb().profiles.get(p.id), [{ title: 'React Engineer', company: 'Acme', url: 'https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea0001' }], { reason: 'manual' });
  assert.equal(acme.added.length, 1);
});

test('saving the profile keeps the cleared jobs out; the memory is bounded', async () => {
  // other jobs: an import leaves out jobs the member has in any profile
  const { p } = await setup('Bounded', CSV.replace(/,(Acme|Birch|Cedar|Dune|Elm),/g, ',$1 Two,').replace(/100(\d)/g, '200$1').replace('ea0001', 'ea0002'));
  await alice.post(`/api/profiles/${p.id}/clear`, { status: 'new', platform: 'greenhouse' });
  const prof = (await alice.get(`/api/profiles/${p.id}`)).json.profile;
  assert.equal(prof.clearedCount, 3);
  assert.equal((await alice.put(`/api/profiles/${p.id}`, { ...prof, label: 'Bounded 2' })).status, 200);
  const { getDb } = await import('../src/store.js');
  assert.equal(getDb().profiles.get(p.id).clearedKeys.length, 6, 'a profile save keeps them');

  const { withCleared, MAX_CLEARED_KEYS } = await import('../src/autopilot.js');
  const many = Array.from({ length: MAX_CLEARED_KEYS }, (_, i) => ({ urlKey: `u${i}`, titleKey: `t${i}` }));
  const keys = withCleared({ clearedKeys: ['old1', 'old2', 'u5'] }, many);
  assert.equal(keys.length, MAX_CLEARED_KEYS);
  assert.ok(!keys.includes('old1') && keys.includes(`t${MAX_CLEARED_KEYS - 1}`), 'the oldest go first');
  assert.equal(keys.filter((k) => k === 'u5').length, 0, 'u5 was pushed out with the older half');
  assert.deepEqual(withCleared({ clearedKeys: ['a', 'b'] }, [{ urlKey: 'a', titleKey: 'c' }]), ['b', 'a', 'c'], 'each key once, newest last');
});
