import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-accounts-'));
let server; let base; let admin; let alice; let bob; let anon;

const PROFILE = {
  label: 'React roles', fullName: 'Alice Example', email: 'alice.candidate@example.com', phone: '555-0100',
  location: 'Austin, TX', headline: 'Frontend engineer focused on React.', yearsExperience: 6,
  summary: 'Built design systems used by 40 teams.', skills: 'react, typescript', workTypes: ['remote', 'hybrid'],
  country: 'us', days: 30, links: { github: 'https://github.com/alice-example' },
  answers: { workAuthorization: 'US citizen', needsSponsorship: 'No' },
};

before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', JSEARCH_API_KEY: 'test', SERPAPI_KEY: 'test',
  });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  [admin, alice, bob, anon] = [client(base), client(base), client(base), client(base)];
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('logged-out visitors only get the pages, regions and login', async () => {
  assert.equal((await anon.get('/login.html')).status, 200);
  assert.equal((await anon.get('/api/regions')).status, 200);
  assert.equal((await anon.get('/api/search?stack=react')).status, 401);
  assert.equal((await anon.get('/api/profiles')).status, 401);
  assert.equal((await anon.get('/api/sites')).status, 401);
  assert.equal((await anon.get('/api/me')).status, 401);
});

test('register -> waits for approval -> admin approves -> can log in', async () => {
  const bad = [
    [{ name: 'A', email: 'nope', password: 'long-enough-pw', agree: true }, 400],
    [{ name: 'A', email: 'a@example.com', password: 'short', agree: true }, 400],
    [{ name: 'A', email: 'a@example.com', password: 'long-enough-pw' }, 400], // terms not accepted
  ];
  for (const [body, status] of bad) assert.equal((await anon.post('/api/auth/register', body)).status, status, JSON.stringify(body));

  let r = await anon.post('/api/auth/register', { name: 'Alice', email: 'Alice@Example.com', password: 'alice-password-1', company: 'Acme Staffing', note: 'Applying for my own roles', agree: true });
  assert.equal(r.status, 201);
  assert.equal(r.json.status, 'pending');
  assert.equal((await anon.post('/api/auth/register', { name: 'A2', email: 'alice@example.com', password: 'another-password', agree: true })).status, 409);

  r = await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'alice-password-1' });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /waiting for approval/);

  const pending = (await admin.get('/api/admin/users?status=pending')).json.users;
  assert.deepEqual(pending.map((u) => u.email), ['alice@example.com']);
  assert.ok(!('passwordHash' in pending[0]));
  r = await admin.patch(`/api/admin/users/${pending[0].id}`, { status: 'approved' });
  assert.equal(r.json.user.status, 'approved');

  r = await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'alice-password-1' });
  assert.equal(r.status, 200);
  assert.match(r.headers['set-cookie'][0], /HttpOnly; SameSite=Lax/);
  assert.equal((await alice.get('/api/me')).json.user.role, 'customer');
  assert.equal((await alice.get('/api/search?stack=react')).status, 200);

  // data files are private to the server user
  assert.equal(statSync(path.join(tmp, 'users.json')).mode & 0o077, 0);
});

test('customers cannot use admin features', async () => {
  assert.equal((await alice.get('/api/admin/users')).status, 403);
  assert.equal((await alice.post('/api/sites', { url: 'https://jobs.lever.co/brightpath' })).status, 403);
  const me = (await alice.get('/api/me')).json.user;
  assert.equal((await alice.patch(`/api/admin/users/${me.id}`, { status: 'approved' })).status, 403);
});

test('cross-site writes are refused', async () => {
  let r = await alice.request('POST', '/api/profiles', JSON.stringify(PROFILE), { headers: { 'Content-Type': 'text/plain' } });
  assert.equal(r.status, 403);
  r = await alice.request('POST', '/api/profiles', PROFILE, { headers: { Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

let profileId;
test('profiles: create, validate, limits', async () => {
  assert.equal((await alice.post('/api/profiles', { ...PROFILE, skills: '' })).status, 400);
  assert.equal((await alice.post('/api/profiles', { ...PROFILE, email: 'x' })).status, 400);
  assert.equal((await alice.post('/api/profiles', { ...PROFILE, links: { github: 'javascript:alert(1)' } })).status, 400);

  const r = await alice.post('/api/profiles', PROFILE);
  assert.equal(r.status, 201, r.body);
  profileId = r.json.profile.id;
  assert.deepEqual(r.json.profile.skills, ['react', 'typescript']);
  assert.equal(r.json.profile.auto.enabled, false);
  assert.match(r.json.profile.coverLetter, /\{company\}/); // default template

  const me = (await alice.get('/api/me')).json.user;
  await admin.patch(`/api/admin/users/${me.id}`, { maxProfiles: 1 });
  const second = await alice.post('/api/profiles', { ...PROFILE, label: 'Second' });
  assert.equal(second.status, 400);
  assert.match(second.json.error, /up to 1 profile/);
});

test('run a profile: queue fills with application packets, no duplicates', async () => {
  let r = await alice.post(`/api/profiles/${profileId}/run`);
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.run.added > 0);
  const first = r.json.run.added;
  // "Search now" is a deep search: Google results too (here through SerpApi's google engine)
  assert.equal(r.json.run.wide, true);
  assert.equal(r.json.run.depth, 'deep');
  assert.ok(Object.values(r.json.run.byPlatform).reduce((a, b) => a + b, 0) === r.json.run.found, 'found jobs counted per site');
  const web = r.json.run.sources.find((x) => x.source === 'websearch');
  assert.equal(web.ok, true, JSON.stringify(web));
  assert.match(web.note, /Google queries via serpapi \(deep\)/);

  const q = (await alice.get(`/api/profiles/${profileId}/matches?status=new`)).json;
  assert.equal(q.count, first);
  const m = q.matches.find((x) => x.job.company === 'Lumen Retail');
  assert.ok(m, 'Lumen Retail job queued');
  assert.match(m.packet.coverLetter, /Lumen Retail/);
  assert.match(m.packet.coverLetter, /React Developer/);
  assert.match(m.packet.coverLetter, /Alice Example/);
  assert.equal(m.packet.fields['Work authorization'], 'US citizen');
  assert.ok(q.matches.every((x) => ['remote', 'hybrid'].includes(x.job.workType)));
  // queue keeps the search's order: best fit first (in steps of 10 %), and among jobs that fit
  // about as well, preferred sites (ZipRecruiter, Indeed, Jobright) first
  assert.ok(q.matches.every((x) => Number.isInteger(x.job.fit) && Array.isArray(x.job.matchedSkills)));
  const order = q.matches.map((x) => [-Math.floor(x.job.fit / 10), ['ziprecruiter', 'indeed', 'jobright', x.job.platform].indexOf(x.job.platform)]);
  assert.deepEqual(order, [...order].sort((a, b) => a[0] - b[0] || a[1] - b[1]));

  r = await alice.post(`/api/profiles/${profileId}/run`);
  assert.equal(r.json.run.added, 0, 'same jobs are not queued twice');
  assert.equal(r.json.run.skippedKnown, r.json.run.found);

  // "check first" reasons confirmed (Auto apply → Check first → Confirm): kept on the job, merged, junk ignored
  r = await alice.patch(`/api/matches/${m.id}`, { confirm: ['sponsorship', 'travel'] });
  assert.deepEqual(Object.keys(r.json.match.confirmed), ['sponsorship', 'travel']);
  r = await alice.patch(`/api/matches/${m.id}`, { confirm: ['degree', '<script>', 42] });
  assert.deepEqual(Object.keys(r.json.match.confirmed), ['sponsorship', 'travel', 'degree']);
  assert.equal(r.json.match.status, m.status, 'confirming never applies by itself');
  r = await alice.patch(`/api/matches/${m.id}`, { unconfirm: ['travel'] });
  assert.deepEqual(Object.keys(r.json.match.confirmed), ['sponsorship', 'degree']);

  r = await alice.patch(`/api/matches/${m.id}`, { status: 'applied', note: 'Sent via Indeed' });
  assert.equal(r.json.match.status, 'applied');
  assert.ok(r.json.match.appliedAt);
  assert.equal((await alice.patch(`/api/matches/${m.id}`, { status: 'hired!' })).status, 400);
  const p = (await alice.get(`/api/profiles/${profileId}`)).json.profile;
  assert.equal(p.counts.applied, 1);
});

test('apply queue exports as CSV, following the chosen stage', async () => {
  const all = (await alice.get(`/api/profiles/${profileId}/matches`)).json.matches;
  let r = await alice.get(`/api/profiles/${profileId}/matches.csv`);
  assert.equal(r.status, 200);
  assert.match(r.headers['content-type'], /^text\/csv/);
  assert.match(r.headers['content-disposition'], /^attachment; filename="jobs-[a-z0-9-]+-all-\d{4}-\d{2}-\d{2}\.csv"$/);
  const lines = r.body.replace(/^\uFEFF/, '').trim().split('\r\n');
  assert.equal(lines[0], 'status,fit,title,company,location,workType,salary,platform,url,matchedSkills,missingSkills,postedAt,foundAt,foundBy,appliedAt,note');
  assert.equal(lines.length - 1, all.length, 'one row per job');
  assert.ok(all.every((m) => r.body.includes(m.job.url)), 'every job link is in the file');

  r = await alice.get(`/api/profiles/${profileId}/matches.csv?status=applied`);
  const rows = r.body.replace(/^\uFEFF/, '').trim().split('\r\n').slice(1);
  assert.equal(rows.length, 1);
  assert.match(rows[0], /^applied,\d+,React Developer,Lumen Retail,.*,Sent via Indeed$/);
  assert.match(r.headers['content-disposition'], /-applied-/);
  assert.equal((await anon.get(`/api/profiles/${profileId}/matches.csv`)).status, 401);
});

test('apply queue search and filters (list and CSV agree)', async () => {
  const all = (await alice.get(`/api/profiles/${profileId}/matches`)).json;
  assert.equal(all.total, all.matches.length);
  assert.ok(all.facets.platform && all.facets.workType);
  const one = all.matches[0].job;
  const word = one.company.split(' ')[0];
  const r = await alice.get(`/api/profiles/${profileId}/matches?q=${encodeURIComponent(word)}&sort=company`);
  assert.ok(r.json.matched >= 1 && r.json.matched < all.total, `${word}: ${r.json.matched} of ${all.total}`);
  assert.ok(r.json.matches.every((m) => JSON.stringify(m.job).toLowerCase().includes(word.toLowerCase())));
  assert.equal(r.json.total, all.total, 'total = the whole stage');
  const csv = await alice.get(`/api/profiles/${profileId}/matches.csv?q=${encodeURIComponent(word)}`);
  assert.equal(csv.body.replace(/^\uFEFF/, '').trim().split('\r\n').length - 1, r.json.matched, 'CSV = the filtered list');
  assert.match(csv.headers['content-disposition'], /-all-filtered-/);
  const none = await alice.get(`/api/profiles/${profileId}/matches?q=nothing-like-this-anywhere`);
  assert.deepEqual([none.json.matched, none.json.matches.length, none.json.total], [0, 0, all.total]);
  // pages: 5 a page, every job once, a page past the end gives the last page
  const per = 5;
  const p1 = (await alice.get(`/api/profiles/${profileId}/matches?page=1&perPage=${per}`)).json;
  assert.deepEqual([p1.page, p1.pages, p1.perPage, p1.matches.length], [1, Math.ceil(all.total / per), per, Math.min(per, all.total)]);
  const seen = [];
  for (let n = 1; n <= p1.pages; n++) seen.push(...(await alice.get(`/api/profiles/${profileId}/matches?page=${n}&perPage=${per}`)).json.matches.map((m) => m.id));
  assert.deepEqual(seen, all.matches.map((m) => m.id), 'the pages, in order, are the whole list');
  const past = (await alice.get(`/api/profiles/${profileId}/matches?page=999&perPage=${per}`)).json;
  assert.equal(past.page, p1.pages);
});

test('CSV cells cannot run as spreadsheet formulas', async () => {
  const { csvCell, matchesToCsv } = await import('../src/output.js');
  assert.equal(csvCell('=HYPERLINK("http://x","y")'), `"'=HYPERLINK(""http://x"",""y"")"`);
  assert.equal(csvCell('+1 555'), "'+1 555");
  assert.equal(csvCell('@SUM(A1)'), "'@SUM(A1)");
  assert.equal(csvCell('React, Node'), '"React, Node"');
  assert.equal(csvCell(-5), '-5', 'numbers stay numbers');
  const csv = matchesToCsv([{ status: 'new', job: { title: '-cmd|calc', url: 'https://x.test/j/1' } }]);
  assert.match(csv, /\r\nnew,,'-cmd\|calc,/);
});

test('customers only see their own profiles and matches', async () => {
  await anon.post('/api/auth/register', { name: 'Bob', email: 'bob@example.com', password: 'bob-password-12', agree: true });
  const id = (await admin.get('/api/admin/users?status=pending')).json.users.find((u) => u.email === 'bob@example.com').id;
  await admin.patch(`/api/admin/users/${id}`, { status: 'approved' });
  assert.equal((await bob.post('/api/auth/login', { email: 'bob@example.com', password: 'bob-password-12' })).status, 200);

  assert.deepEqual((await bob.get('/api/profiles')).json.profiles, []);
  assert.equal((await bob.get(`/api/profiles/${profileId}`)).status, 404);
  assert.equal((await bob.get(`/api/profiles/${profileId}/matches`)).status, 404);
  assert.equal((await bob.post(`/api/profiles/${profileId}/run`)).status, 404);
  const mid = (await alice.get(`/api/profiles/${profileId}/matches`)).json.matches[0].id;
  assert.equal((await bob.patch(`/api/matches/${mid}`, { status: 'skipped' })).status, 404);
  // the admin sees every profile
  assert.ok((await admin.get('/api/profiles')).json.profiles.some((p) => p.id === profileId));
});

test('Settings → Blocked job sites: saved per account, used by its searches', async () => {
  let r = await alice.get('/api/me/blocked-sites');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.sites, r.json.known.linkedin, r.json.always], [[], 'linkedin.com', ['jobgether.com']]);
  assert.equal((await alice.put('/api/me/blocked-sites', { sites: ['LinkedIn', 'not a site'] })).status, 400);
  r = await alice.put('/api/me/blocked-sites', { sites: ['LinkedIn', 'https://remotive.com/jobs', 'linkedin.com'] });
  assert.deepEqual(r.json.sites, ['linkedin.com', 'remotive.com']);
  assert.deepEqual((await alice.get('/api/me')).json.user.blockedSites, ['linkedin.com', 'remotive.com']);
  r = await alice.get('/api/search?stack=react&country=any');
  assert.equal(r.status, 200, r.body);
  assert.match(r.json.status.find((s) => s.source === 'remotive').skipped, /blocked/);
  assert.ok(r.json.jobs.every((j) => !/linkedin\.com|remotive\.com/.test(j.url)));
  assert.ok(!(await bob.get('/api/search?stack=react&country=any')).json.status.find((s) => s.source === 'remotive').skipped, "only alice's searches");
  // one search can block more: ?block=
  r = await bob.get('/api/search?stack=react&country=any&block=remotive');
  assert.match(r.json.status.find((s) => s.source === 'remotive').skipped, /blocked/);
  assert.equal((await bob.get('/api/search?stack=react&block=nope')).status, 400);
  r = await alice.put('/api/me/blocked-sites', { sites: [] });
  assert.deepEqual(r.json.sites, []);
});

test('API token works without a cookie and can be revoked', async () => {
  const { token } = (await alice.post('/api/me/token')).json;
  assert.match(token, /^jc_/);
  const bot = client(base);
  const auth = { headers: { Authorization: `Bearer ${token}` } };
  let r = await bot.get(`/api/profiles/${profileId}/matches?status=new`, auth);
  assert.equal(r.status, 200);
  // bots may write without the browser-only JSON/origin rules
  const mid = r.json.matches[0].id;
  assert.equal((await bot.request('PATCH', `/api/matches/${mid}`, JSON.stringify({ status: 'saved' }), { headers: { ...auth.headers, 'Content-Type': 'text/plain' } })).status, 200);
  assert.equal((await bot.get('/api/search?stack=react', auth)).status, 200);
  assert.equal((await bot.get('/api/profiles', { headers: { Authorization: 'Bearer jc_wrongwrongwrongwrongwrong' } })).status, 401);
  await alice.del('/api/me/token');
  assert.equal((await bot.get('/api/profiles', auth)).status, 401);
});

test('autopilot runs due profiles on its schedule', async () => {
  const { dueProfiles, tick } = await import('../src/autopilot.js');
  assert.equal(dueProfiles().length, 0);
  const r = await alice.put(`/api/profiles/${profileId}`, { auto: { enabled: true, everyHours: 3, maxPerRun: 10 } });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(dueProfiles().map((p) => p.id), [profileId]);
  assert.equal(await tick(), 1);
  const p = (await alice.get(`/api/profiles/${profileId}`)).json.profile;
  assert.equal(p.lastRun.reason, 'schedule');
  const hours = (Date.parse(p.nextRunAt) - Date.now()) / 3600_000;
  assert.ok(hours > 2.9 && hours <= 3, `next run in ${hours}h`);
  assert.equal(dueProfiles().length, 0);
});

test('suspending an account ends its sessions and stops its autopilot', async () => {
  const { dueProfiles } = await import('../src/autopilot.js');
  const me = (await alice.get('/api/me')).json.user;
  await admin.patch(`/api/admin/users/${me.id}`, { status: 'suspended' });
  assert.equal((await alice.get('/api/me')).status, 401);
  const r = await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'alice-password-1' });
  assert.equal(r.status, 403);
  await alice.put(`/api/profiles/${profileId}`, {}); // ignored: not logged in
  const { getDb } = await import('../src/store.js');
  getDb().profiles.update(profileId, { nextRunAt: null });
  assert.equal(dueProfiles().length, 0, 'suspended owner -> no autopilot');
});

test('logout, password change and login throttling', async () => {
  let r = await bob.post('/api/me/password', { current: 'wrong-password', next: 'bob-new-password-1' });
  assert.equal(r.status, 400);
  r = await bob.post('/api/me/password', { current: 'bob-password-12', next: 'bob-new-password-1' });
  assert.equal(r.status, 200);
  assert.equal((await bob.get('/api/me')).status, 200, 'still logged in on this device');
  await bob.post('/api/auth/logout');
  assert.equal((await bob.get('/api/me')).status, 401);

  const x = client(base);
  for (let i = 0; i < 8; i++) assert.equal((await x.post('/api/auth/login', { email: 'bob@example.com', password: 'nope' })).status, 401);
  r = await x.post('/api/auth/login', { email: 'bob@example.com', password: 'bob-new-password-1' });
  assert.equal(r.status, 429, 'locked out after repeated failures');
});

test('resume upload: skills, years and contact come back; nothing is stored', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  assert.equal((await anon.post('/api/resume/parse', { text: 'React' })).status, 401);

  const data = readFileSync(new URL('./fixtures/resume.docx', import.meta.url)).toString('base64');
  let r = await admin.post('/api/resume/parse', { filename: 'Jordan Rivera.docx', data });
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.topSkills.includes('react'));
  assert.equal(r.json.years, 7);
  assert.equal(r.json.contact.email, 'jordan.rivera@example.com');
  assert.match(r.json.text, /Brightwave Health/);
  await new Promise((ok) => setTimeout(ok, 600)); // let any pending store write land
  for (const f of readdirSync(tmp, { recursive: true }).filter((x) => /\.json$/.test(x))) {
    assert.doesNotMatch(readFileSync(path.join(tmp, f), 'utf8'), /Brightwave/, `${f} has no resume text`);
  }

  r = await admin.post('/api/resume/parse', { text: 'Skills\nPython, Django, PostgreSQL' });
  assert.deepEqual(r.json.topSkills.sort(), ['django', 'postgresql', 'python']);

  r = await admin.post('/api/resume/parse', { filename: 'cat.png', data: Buffer.from([137, 80, 78, 71, 0, 0, 0, 13, 1, 2]).toString('base64') });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /PDF, Word/);
  r = await admin.post('/api/resume/parse', { text: 'I enjoy cooking and hiking.' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /No technical skills/);
});

test('search with resume fit: jobs carry fit % and missing skills', async () => {
  const r = await admin.get('/api/search?stack=react,typescript&known=graphql,aws&years=5&work=remote,hybrid,onsite&country=any');
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.jobs.length > 0);
  assert.ok(r.json.jobs.every((j) => Number.isInteger(j.fit) && Array.isArray(j.missingSkills)));
  const fits = r.json.jobs.map((j) => Math.floor(j.fit / 10));
  assert.deepEqual(fits, [...fits].sort((a, b) => b - a));
  const csv = await admin.get('/api/search.csv?stack=react&known=aws&country=any');
  assert.match(csv.body.split('\n')[0], /,fit,missingSkills$/);
});

test('an account registered with the admin email only becomes admin with ADMIN_PASSWORD', async () => {
  await anon.post('/api/auth/register', { name: 'Not the owner', email: 'boss@example.com', password: 'squatter-pass-1', agree: true });
  const { ensureAdmin, login } = await import('../src/auth.js');
  const saved = { ...process.env };
  Object.assign(process.env, { ADMIN_EMAIL: 'boss@example.com', ADMIN_PASSWORD: 'the-real-admin-pass-1' });
  try {
    assert.equal(ensureAdmin().role, 'admin');
  } finally {
    process.env.ADMIN_EMAIL = saved.ADMIN_EMAIL; process.env.ADMIN_PASSWORD = saved.ADMIN_PASSWORD;
  }
  // (another IP: earlier tests used up 127.0.0.1's failed-login allowance)
  assert.throws(() => login({ email: 'boss@example.com', password: 'squatter-pass-1' }, '10.0.0.9'), /password/i);
  assert.equal(login({ email: 'boss@example.com', password: 'the-real-admin-pass-1' }, '10.0.0.9').role, 'admin');
});

test('scheduled runs search Google only when the profile opts in', async () => {
  const { searchOptions } = await import('../src/profiles.js');
  const p = (await admin.get(`/api/profiles/${profileId}`)).json.profile;
  assert.equal(p.auto.wide, false);
  assert.equal(searchOptions(p).wide, false);
  assert.equal(searchOptions(p, { wide: true }).wide, true);
  const r = await admin.put(`/api/profiles/${profileId}`, { ...p, auto: { ...p.auto, wide: true } });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.profile.auto.wide, true);
  assert.equal(searchOptions(r.json.profile).wide, true);
  assert.equal(r.json.profile.auto.depth, 'wide', 'old clients sending only wide: true still work');
  assert.equal(searchOptions(r.json.profile).deep, false);
  // depth: scheduled runs can go deep; a manual "Search now" is always deep
  const d = await admin.put(`/api/profiles/${profileId}`, { ...p, auto: { ...p.auto, depth: 'deep' } });
  assert.deepEqual([d.json.profile.auto.depth, d.json.profile.auto.wide, searchOptions(d.json.profile).depth], ['deep', true, 'deep']);
  assert.equal(searchOptions(p, { depth: 'deep' }).depth, 'deep');
  assert.equal(searchOptions(d.json.profile, { wide: true }).depth, 'deep', 'never shallower than the profile asks');
  assert.equal((await admin.put(`/api/profiles/${profileId}`, { ...p, auto: { ...p.auto, depth: 'standard' } })).json.profile.auto.depth, 'standard');
});
