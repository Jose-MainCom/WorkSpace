// ⚡ Auto apply → Apply: jobs the person (or the extension) sent but that stayed in "Needs you" are marked applied by
// hand, many at once, with an undo; the extension's PATCH never moves a job backwards (`from`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-applied-'));
let server; let alice; let bob;

const PROFILE = {
  label: 'React', fullName: 'Alice Example', email: 'alice.candidate@example.com', skills: 'react, node',
  workTypes: ['remote', 'hybrid', 'onsite'], country: 'us',
};
const CSV = 'title,company,url,location,workType\n'
  + 'React Engineer,Acme,https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea0001,"Denver, CO",remote\n'
  + 'Node Developer,Birch,https://boards.greenhouse.io/birch/jobs/1002,"Austin, TX",onsite\n'
  + 'React Native Developer,Cedar,https://jobs.ashbyhq.com/cedar/1003,Remote,remote\n'
  + 'Frontend Engineer,Dune,https://boards.greenhouse.io/dune/jobs/1004,Remote,remote\n';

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
  assert.equal((await alice.post(`/api/profiles/${p.id}/import`, { text })).json.added, 4);
  const list = (await alice.get(`/api/profiles/${p.id}/matches?limit=50`)).json.matches;
  return { p, by: (company) => list.find((x) => x.job.company === company) };
}

test('mark many jobs applied at once (new, skipped), then undo puts each one back', async () => {
  const { p, by } = await setup('Mark');
  const [acme, birch, cedar, dune] = ['Acme', 'Birch', 'Cedar', 'Dune'].map(by);
  // no "Saved" stage any more (2026-12-24): an old page's 'saved' means New
  assert.equal((await alice.patch(`/api/matches/${birch.id}`, { status: 'saved' })).json.match.status, 'new');
  await alice.post(`/api/profiles/${p.id}/skip`, { ids: [cedar.id] });
  await alice.patch(`/api/matches/${dune.id}`, { status: 'interview' });
  const url = `/api/profiles/${p.id}/applied`;

  assert.equal((await alice.post(url, { ids: 'x' })).status, 400);
  assert.equal((await bob.post(url, { ids: [acme.id] })).status, 404, 'not someone else\'s profile');

  let r = await alice.post(url, { ids: [acme.id, birch.id, cedar.id, dune.id, acme.id, 'nope'] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.ids.sort(), r.json.status], [[acme.id, birch.id, cedar.id].sort(), 'applied'], 'an interview is never moved back');
  const { getDb } = await import('../src/store.js');
  const m = getDb().matches;
  for (const x of [acme, birch, cedar]) assert.equal(m.get(x.id).status, 'applied');
  assert.ok(m.get(acme.id).appliedAt && m.get(acme.id).appliedAt === m.get(acme.id).markedAt);
  assert.equal(m.get(dune.id).status, 'interview');

  r = await alice.post(url, { ids: [acme.id, birch.id, cedar.id], undo: true });
  assert.deepEqual(r.json.ids.length, 3);
  assert.deepEqual([acme, birch, cedar].map((x) => m.get(x.id).status), ['new', 'new', 'skipped']);
  assert.equal(m.get(acme.id).appliedAt ?? null, null, 'the date set by the mark goes with the undo');

  // jobs stored in the old "Saved" stage go back to New (and so does an undo that would have put one there)
  const { savedToNew } = await import('../src/cleanup.js');
  m.update(acme.id, { status: 'saved' });
  m.update(birch.id, { status: 'skipped', skippedFrom: 'saved' });
  assert.equal(savedToNew(), 2);
  assert.deepEqual([m.get(acme.id).status, m.get(birch.id).skippedFrom], ['new', 'new']);
  assert.equal(savedToNew(), 0, 'once');
  const view = (await alice.get(`/api/profiles/${p.id}`)).json.profile;
  assert.equal(view.counts.saved ?? 0, 0);
});

test('the extension\'s PATCH with `from` only moves a job still to apply to', async () => {
  // other jobs: an import leaves out jobs the member has in any profile
  const { by } = await setup('From', CSV.replace(/,(Acme|Birch|Cedar|Dune),/g, ',$1 Two,').replace(/100(\d)/g, '200$1').replace('ea0001', 'ea0002'));
  const [acme, birch] = ['Acme Two', 'Birch Two'].map(by);
  const from = ['new', 'saved', 'skipped'];
  let r = await alice.patch(`/api/matches/${acme.id}`, { status: 'applied', from });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.match.status, 'applied');

  await alice.patch(`/api/matches/${birch.id}`, { status: 'interview' });
  r = await alice.patch(`/api/matches/${birch.id}`, { status: 'applied', from });
  assert.equal(r.status, 200);
  assert.equal(r.json.match.status, 'interview', 'a later stage is kept');

  r = await alice.patch(`/api/matches/${birch.id}`, { status: 'applied' });
  assert.equal(r.json.match.status, 'applied', 'without `from` a person can still set any status');
});
