// Autopilot weekday schedules (src/schedule.js), JobLink Shared (src/shared-links.js) and link export / import
// (src/link-transfer.js). User request 2026-12-20.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { nextRun, cleanSchedule, scheduleText, cleanTime } from '../src/schedule.js';
import { PAID_SOURCES } from '../src/shared-links.js';
import { parseLinks, exportCsv } from '../src/link-transfer.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-shared-'));
let server; let admin; let alice; let bob;
const PROFILE = { label: 'React', fullName: 'Bob Example', email: 'bob.candidate@example.com', skills: 'react, node', workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', days: 30 };

before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0', MAX_PROFILES_PER_USER: '20',
  });
  for (const k of ['SERPAPI_KEY', 'BRAVE_API_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY']) delete process.env[k];
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  admin = client(base);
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

test('weekday schedules: next run in the person\'s time zone, DST included', () => {
  const a = { mode: 'weekly', days: [1, 3, 5], times: ['17:30', '09:00'], tz: 'America/Denver' };
  assert.equal(nextRun(a, Date.parse('2026-12-19T12:00:00Z')), '2026-12-21T16:00:00.000Z', 'Saturday -> Monday 9:00 MST');
  assert.equal(nextRun(a, Date.parse('2026-12-21T16:00:00Z')), '2026-12-22T00:30:00.000Z', 'then Monday 17:30');
  assert.equal(nextRun(a, Date.parse('2026-12-26T01:00:00Z')), '2026-12-28T16:00:00.000Z', 'Friday after 17:30 -> next Monday');
  assert.equal(nextRun({ ...a, days: [1], times: ['09:00'] }, Date.parse('2026-03-07T12:00:00Z')), '2026-03-09T15:00:00.000Z', 'after the DST change: 9:00 MDT');
  assert.equal(nextRun({ mode: 'weekly', days: [0], times: ['08:00'], tz: 'Asia/Tokyo' }, Date.parse('2026-12-19T12:00:00Z')), '2026-12-19T23:00:00.000Z');
  assert.equal(nextRun({ everyHours: 3 }, Date.parse('2026-12-19T12:00:00Z')), '2026-12-19T15:00:00.000Z', 'every N hours as before');
  assert.deepEqual(cleanSchedule({ mode: 'weekly', days: [9, '2', 2], times: ['25:00', '7:05', '7:05 pm'], tz: 'Not/AZone' }),
    { mode: 'weekly', days: [2], times: ['07:05', '19:05'], tz: 'UTC' });
  assert.deepEqual(cleanSchedule({}).days, [1, 2, 3, 4, 5], 'weekdays by default');
  assert.equal(cleanTime('12:00 am'), '00:00');
  assert.equal(scheduleText(a), 'Mon, Wed, Fri at 09:00, 17:30 (America/Denver)');
  assert.equal(scheduleText({ mode: 'weekly', days: [1, 2, 3, 4, 5], times: ['08:00'], tz: 'UTC' }), 'Weekdays at 08:00 (UTC)');
});

test('profiles keep a weekly schedule; the first run waits for its day and time', async () => {
  const r = await bob.post('/api/profiles', { ...PROFILE, label: 'Weekly', auto: { enabled: true, mode: 'weekly', days: [2, 4], times: ['10:00'], tz: 'America/New_York' } });
  assert.equal(r.status, 201, r.body);
  const p = r.json.profile;
  assert.deepEqual([p.auto.mode, p.auto.days, p.auto.times, p.auto.tz], ['weekly', [2, 4], ['10:00'], 'America/New_York']);
  assert.ok(Date.parse(p.nextRunAt) > Date.now());
  assert.ok([2, 4].includes(new Date(Date.parse(p.nextRunAt) - 5 * 3600_000).getUTCDay()), 'a Tuesday or Thursday in New York');
  assert.equal(p.scheduleText, 'Tue, Thu at 10:00 (America/New_York)');
  const { dueProfiles } = await import('../src/autopilot.js');
  assert.ok(!dueProfiles().some((x) => x.id === p.id), 'not due before then');
  // back to every N hours: runs at the next pass
  const u = await bob.put(`/api/profiles/${p.id}`, { ...p, auto: { ...p.auto, mode: 'every', everyHours: 6 } });
  assert.equal(u.json.profile.nextRunAt, null);
});

test('the paid sources list matches the adapters', async () => {
  const { ALL_SOURCES } = await import('../src/sources/index.js');
  assert.deepEqual([...PAID_SOURCES].sort(), Object.values(ALL_SOURCES).filter((s) => s.needsKey).map((s) => s.name).sort());
});

test('JobLink Shared: one member\'s paid finds are free for the others; never who found them', async () => {
  // alice searches with her own SerpApi key: those jobs go to the pool
  assert.equal((await alice.put('/api/me/keys', { serpapi: { key: 'alice-serpapi-key-0123456789' } })).status, 200);
  const s1 = (await alice.get('/api/search?stack=react,node')).json;
  assert.ok(s1.jobs.some((j) => j.source === 'serpapi'));
  const pool = (await bob.get('/api/shared?perPage=200')).json;
  assert.ok(pool.total >= 3, JSON.stringify(pool).slice(0, 300));
  const lumen = pool.items.find((x) => x.job.company === 'Lumen Retail');
  assert.equal(lumen.via, 'serpapi');
  assert.ok(!JSON.stringify(pool).includes('alice'), 'never who found it');
  assert.equal(lumen.have, false);
  const sum = (await bob.get('/api/shared/summary')).json;
  assert.ok(sum.fresh >= 3);

  // bob has no key: his search still gets them, from the pool
  const s2 = (await bob.get('/api/search?stack=react,node')).json;
  assert.ok(s2.jobs.some((j) => j.source === 'shared' && j.company === 'Lumen Retail'), 'shared jobs in his results');
  assert.ok(s2.status.find((s) => s.source === 'serpapi').skipped, 'no SerpApi request of his own');

  // into his queue, once
  const p = (await bob.post('/api/profiles', PROFILE)).json.profile;
  let r = (await bob.post(`/api/profiles/${p.id}/import`, { sharedIds: [lumen.id] })).json;
  assert.deepEqual([r.added, r.duplicates], [1, 0]);
  r = (await bob.post(`/api/profiles/${p.id}/import`, { sharedIds: [lumen.id] })).json;
  assert.deepEqual([r.added, r.duplicates], [0, 1], 'already his');
  assert.equal((await bob.get('/api/shared?perPage=200')).json.items.find((x) => x.id === lumen.id).have, true);
  // seen: the badge counts only links shared after this
  await bob.post('/api/shared/seen', {});
  assert.equal((await bob.get('/api/shared/summary')).json.fresh, 0);

  // he can leave the pool out of his searches
  assert.equal((await bob.put('/api/me/shared', { use: false })).json.settings.use, false);
  const s3 = (await bob.get('/api/search?stack=react,node&exclude=zzz')).json;
  assert.ok(!s3.jobs.some((j) => j.source === 'shared'));
  await bob.put('/api/me/shared', { use: true });

  // only an admin clears the pool
  assert.equal((await bob.del('/api/shared')).status, 403);
});

test('save credits: a scheduled run skips the paid APIs when shared + free sources fill it', async () => {
  assert.equal((await bob.put('/api/me/keys', { serpapi: { key: 'bob-serpapi-key-0123456789' } })).status, 200);
  const p = (await bob.post('/api/profiles', { ...PROFILE, label: 'Small runs', auto: { enabled: true, maxPerRun: 1 } })).json.profile;
  const { runProfile } = await import('../src/autopilot.js');
  const run = await runProfile(p.id, { reason: 'schedule', waitMs: 5000 });
  const js = run.sources.find((s) => s.source === 'serpapi');
  assert.match(js.skipped || '', /credits saved/);
  // "Search now" (manual) always asks every source
  const now = await runProfile(p.id, { reason: 'manual', waitMs: 5000 });
  assert.ok(!now.sources.find((s) => s.source === 'serpapi').skipped);
  // turned off: scheduled runs ask the paid APIs too
  await bob.put('/api/me/shared', { saveCredits: false });
  const off = await runProfile(p.id, { reason: 'schedule', waitMs: 5000 });
  assert.ok(!off.sources.find((s) => s.source === 'serpapi').skipped);
});

test('export and import: JSON and CSV; nothing the member already has, nothing twice', async () => {
  const p1 = (await bob.post('/api/profiles', { ...PROFILE, label: 'Export me' })).json.profile;
  const csvIn = 'title,company,url,location,workType\n'
    + 'React Engineer,Acme,https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea085d,"Denver, CO",remote\n'
    + 'React Engineer,Acme,https://www.indeed.com/viewjob?jk=acme1,Denver,remote\n' // same title + company: once
    + 'No link,Acme,,Denver,remote\n' // invalid
    + '=HYPERLINK("x"),Evil,javascript:alert(1),x,remote\n'; // invalid link
  let r = (await bob.post(`/api/profiles/${p1.id}/import`, { text: csvIn })).json;
  assert.deepEqual([r.added, r.duplicates, r.invalid], [1, 1, 2]);

  const json = await bob.get(`/api/me/links.json?profile=${p1.id}`);
  assert.match(json.headers['content-disposition'], /attachment; filename="job-links-Export-me-/);
  const file = JSON.parse(json.body);
  assert.equal(file.format, 'job-collector-links');
  assert.equal(file.links.length, 1);
  assert.equal(file.links[0].url, 'https://jobs.lever.co/acme/0fa5c455-e2b3-437a-a21d-8d0667ea085d');
  assert.equal(file.links[0].status, 'new');

  // importing the same file into another profile: already his
  const p2 = (await bob.post('/api/profiles', { ...PROFILE, label: 'Second' })).json.profile;
  r = (await bob.post(`/api/profiles/${p2.id}/import`, { text: json.body })).json;
  assert.deepEqual([r.added, r.duplicates], [0, 1]);
  // alice imports bob's file: new to her
  const ap = (await alice.post('/api/profiles', { ...PROFILE, label: 'Alice' })).json.profile;
  r = (await alice.post(`/api/profiles/${ap.id}/import`, { text: json.body })).json;
  assert.equal(r.added, 1);
  // and can't import into bob's profile
  assert.equal((await alice.post(`/api/profiles/${p1.id}/import`, { text: json.body })).status, 404);

  const csv = await bob.get('/api/me/links.csv');
  assert.match(csv.body, /^\uFEFFtitle,company,url,companyUrl,location/);
  assert.match(csv.body, /"Denver, CO"/);
  assert.equal((await bob.post(`/api/profiles/${p1.id}/import`, { text: 'name,place\nx,y' })).status, 400);
});

test('import parsing and export cells', () => {
  const { jobs, invalid } = parseLinks(JSON.stringify([{ title: 'Dev', url: 'https://example.com/j/1', salaryMin: '$120,000' }, { title: 'x' }]));
  assert.equal(jobs.length, 1);
  assert.equal(invalid, 1);
  assert.equal(jobs[0].salaryMin, 120000);
  assert.equal(jobs[0].platform, 'example');
  assert.throws(() => parseLinks(''), /empty/);
  assert.throws(() => parseLinks('{"nope":1}'), /links/);
  const out = exportCsv([{ title: '=cmd()', company: 'A, B', url: 'https://x.test/1' }]);
  assert.match(out, /'=cmd\(\),"A, B",https:\/\/x\.test\/1/, 'formulas never run in a spreadsheet');
});

test('share links: one live link per scope that other members open and sync; never statuses or email', async () => {
  const p = (await bob.post('/api/profiles', { ...PROFILE, label: 'To share' })).json.profile;
  const csv = 'title,company,url,location\n'
    + 'Vue Developer,Birch,https://jobs.lever.co/birch/11111111-2222-3333-4444-555555555555,Remote\n'
    + 'Go Engineer,Cedar,https://boards.greenhouse.io/cedar/jobs/42,Austin\n';
  assert.equal((await bob.post(`/api/profiles/${p.id}/import`, { text: csv })).json.added, 2);
  const made = await bob.post('/api/shares', { profileId: p.id });
  assert.equal(made.status, 201, made.body);
  const { share } = made.json;
  assert.deepEqual([share.count, share.title, share.scope], [2, 'To share', 'To share']);
  assert.match(share.token, /^[\w-]{24}$/);
  assert.equal((await bob.post('/api/shares', { profileId: p.id })).json.share.token, share.token, 'one link per scope');
  assert.equal((await alice.post('/api/shares', { profileId: p.id })).status, 400, 'not someone else\'s profile');

  // alice opens it, then syncs it into her profile: everything she doesn't have
  const v = await alice.get(`/api/shares/view/${share.token}`);
  assert.equal(v.status, 200);
  assert.deepEqual([v.json.from, v.json.links.length, v.json.following], ['bob', 2, null]);
  assert.ok(!/bob@example|bob\.candidate|"status"/.test(v.body), 'no email, no statuses');
  const ap = (await alice.post('/api/profiles', { ...PROFILE, label: 'Synced' })).json.profile;
  assert.equal((await alice.post(`/api/shares/view/${share.token}/import`, { profileId: ap.id, items: [1] })).json.added, 1, 'or just picked ones');
  let r = (await alice.post('/api/shares/sync', { link: `http://x.test/app.html#share/${share.token}`, profileId: ap.id })).json;
  assert.deepEqual([r.added, r.duplicates], [1, 1], 'a pasted link works; only what she lacks');
  assert.equal((await bob.post('/api/shares/sync', { link: share.token, profileId: p.id })).status, 400, 'not your own link');

  // bob finds another job: it shows on the link, and her next sync (or her profile's autopilot run) brings it
  await bob.post(`/api/profiles/${p.id}/import`, { text: 'title,company,url\nRust Engineer,Dune,https://jobs.ashbyhq.com/dune/11111111-2222-3333-4444-666666666666\n' });
  let mine = (await alice.get('/api/shares')).json.following[0];
  assert.deepEqual([mine.count, mine.fresh, mine.profile], [3, 1, 'Synced']);
  r = (await alice.post('/api/shares/sync', { all: true })).json;
  assert.equal(r.added, 1);
  await bob.post(`/api/profiles/${p.id}/import`, { text: 'title,company,url\nZig Engineer,Elm,https://jobs.ashbyhq.com/elm/11111111-2222-3333-4444-777777777777\n' });
  const { runProfile } = await import('../src/autopilot.js');
  const run = await runProfile(ap.id, { reason: 'manual', waitMs: 5000 });
  assert.equal(run.synced, 1, 'autopilot syncs it too');

  // bob sees opens, followers and adds; only he turns it off; then syncing says so
  const own = (await bob.get('/api/shares')).json.shares.find((x) => x.id === share.id);
  assert.deepEqual([own.views, own.followers, own.adds, own.count], [1, 1, 4, 4]);
  assert.equal((await alice.del(`/api/shares/${share.id}`)).status, 404);
  assert.equal((await bob.del(`/api/shares/${share.id}`)).status, 200);
  assert.equal((await alice.get(`/api/shares/view/${share.token}`)).status, 404);
  r = (await alice.post('/api/shares/sync', { all: true })).json;
  assert.match(r.results[0].error, /turned off/);
  assert.equal((await alice.del(`/api/shares/sync?token=${share.token}`)).status, 200);
  assert.equal((await alice.get('/api/shares')).json.following.length, 0);
  const anon = client(`http://127.0.0.1:${server.address().port}`);
  assert.equal((await anon.get(`/api/shares/view/${share.token}`)).status, 401);
});

test('export by job state', async () => {
  const p = (await bob.post('/api/profiles', { ...PROFILE, label: 'States' })).json.profile;
  await bob.post(`/api/profiles/${p.id}/import`, { text: 'title,company,url\nA Dev,Ash,https://example.com/a\nB Dev,Bay,https://example.com/b\n' });
  const { getDb } = await import('../src/store.js');
  const b = getDb().matches.find((m) => m.profileId === p.id && m.job.company === 'Bay');
  getDb().matches.update(b.id, { status: 'interview' });
  const only = JSON.parse((await bob.get(`/api/me/links.json?profile=${p.id}&status=interview,offer`)).body);
  assert.deepEqual(only.links.map((l) => l.company), ['Bay']);
  const both = JSON.parse((await bob.get(`/api/me/links.json?profile=${p.id}&status=new,interview`)).body);
  assert.equal(both.links.length, 2);
  assert.equal(JSON.parse((await bob.get(`/api/me/links.json?profile=${p.id}`)).body).links.length, 2, 'no states = every job');
  const act = (await bob.get('/api/me/activity')).json;
  assert.equal(act.weeks.length, 8);
  assert.ok(act.totals.found >= 2, 'Overview charts count the imported jobs');
  assert.ok(act.sources.some((x) => x.count > 0));
});

test('share links by found time line: last n days (rolling) or between two days; one link per scope + time line', async () => {
  const { getDb } = await import('../src/store.js');
  const { cleanFound, foundText, onTimeline } = await import('../src/share-links.js');
  const p = (await bob.post('/api/profiles', { ...PROFILE, label: 'Timeline' })).json.profile;
  const csv = 'title,company,url\n'
    + 'Old Engineer,Ash,https://jobs.lever.co/ash/11111111-2222-3333-4444-000000000001\n'
    + 'Week Engineer,Bay,https://jobs.lever.co/bay/11111111-2222-3333-4444-000000000002\n'
    + 'Today Engineer,Oak,https://jobs.lever.co/oak/11111111-2222-3333-4444-000000000003\n';
  assert.equal((await bob.post(`/api/profiles/${p.id}/import`, { text: csv })).json.added, 3);
  const day = 86400_000;
  const at = { Old: new Date(Date.now() - 40 * day), Week: new Date(Date.now() - 5 * day), Today: new Date(Date.now() - 3600_000) };
  for (const m of getDb().matches.filter((x) => x.profileId === p.id)) getDb().matches.update(m.id, { createdAt: at[m.job.title.split(' ')[0]].toISOString() });

  const all = (await bob.post('/api/shares', { profileId: p.id })).json.share;
  const week = (await bob.post('/api/shares', { profileId: p.id, foundDays: 7 })).json.share;
  const today = (await bob.post('/api/shares', { profileId: p.id, foundDays: 1 })).json.share;
  assert.deepEqual([all.count, week.count, today.count], [3, 2, 1]);
  assert.deepEqual([all.found, week.found, today.found], ['', 'found in the last 7 days', 'found in the last 24 hours']);
  assert.notEqual(week.token, all.token, 'another time line = another link');
  assert.equal((await bob.post('/api/shares', { profileId: p.id, foundDays: 7 })).json.share.token, week.token, 'same one again');

  // between two days (the owner's calendar days: offset = minutes east of UTC)
  const ymd = (d) => d.toISOString().slice(0, 10);
  const from = ymd(new Date(Date.now() - 45 * day));
  const to = ymd(new Date(Date.now() - 4 * day));
  const range = (await bob.post('/api/shares', { profileId: p.id, foundFrom: from, foundTo: to, offset: 0 })).json.share;
  assert.equal(range.count, 2, 'Old and Week, not Today');
  assert.match(range.found, /^found \w{3} \d+, \d{4} – \w{3} \d+, \d{4}$/);
  const since = (await bob.post('/api/shares', { profileId: p.id, foundFrom: ymd(new Date(Date.now() - 10 * day)) })).json.share;
  assert.equal(since.count, 2);
  assert.match(since.found, /^found since /);
  assert.equal((await bob.post('/api/shares', { profileId: p.id, foundFrom: to, foundTo: from })).status, 400, 'from after to');
  assert.equal((await bob.post('/api/shares', { profileId: p.id, foundFrom: '2026-13-40' })).status, 400);
  assert.equal((await bob.post('/api/shares', { profileId: p.id, foundDays: 0.5 })).status, 400);

  // the member who opens it sees only that time line, each job with when it was found
  const v = (await alice.get(`/api/shares/view/${week.token}`)).json;
  assert.deepEqual(v.links.map((j) => j.title).sort(), ['Today Engineer', 'Week Engineer']);
  assert.equal(v.found, 'found in the last 7 days');
  assert.ok(v.links.every((j) => j.foundAt));
  const ap = (await alice.post('/api/profiles', { ...PROFILE, label: 'Weekly from bob' })).json.profile;
  assert.equal((await alice.post('/api/shares/sync', { link: week.token, profileId: ap.id })).json.added, 2, 'syncing brings only that time line');
  assert.equal((await alice.get('/api/shares')).json.following.find((f) => f.token === week.token).found, 'found in the last 7 days');

  // pure helpers
  assert.equal(cleanFound({}), null);
  assert.deepEqual(cleanFound({ foundDays: '14' }), { days: 14 });
  const c = cleanFound({ foundFrom: '2026-12-01', foundTo: '2026-12-01', offset: -300 });
  assert.deepEqual([c.start, c.end], ['2026-12-01T05:00:00.000Z', '2026-12-02T05:00:00.000Z'], 'New York days');
  assert.equal(foundText(c), 'found on Dec 1, 2026');
  assert.equal(onTimeline(c, '2026-12-01T04:59:00Z'), false);
  assert.equal(onTimeline(c, '2026-12-02T04:59:00Z'), true);
  assert.equal(onTimeline({ days: 1 }, undefined), false, 'no found time: not on a time line');
  for (const s of [all, week, today, range, since]) await bob.del(`/api/shares/${s.id}`);
});
