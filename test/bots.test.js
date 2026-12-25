// Bots (bots.js): the job seeker Kit — settings, schedule, a run that queues jobs and looks up direct apply links,
// the desktop fox's token (bot routes only), the Apply-button reader (apply-page.js).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { applyLinkIn, applyLinkFromPage, fetchable } from '../src/apply-page.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-bots-'));
let server; let alice; let bob; let base;
const PROFILE = { label: 'React', fullName: 'Alice Example', email: 'alice.candidate@example.com', phone: '555-0100', location: 'Austin, TX', skills: 'react, node', workTypes: ['remote'], country: 'us', days: 30 };

before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0', COMPANY_LINK_AI: 'off', COMPANY_LINK_APIFY: 'off',
  });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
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

const PAGE = 'https://careers.maplecorp.com/jobs/123-react-engineer';
test('the Apply button of a company job page, read like a person', () => {
  const html = `<html><header><a href="/apply-general">Apply</a><a href="/login">Sign in</a></header>
    <main><h1>React Engineer</h1>
    <a href="https://www.linkedin.com/jobs/view/1">Apply with LinkedIn</a>
    <a class="btn btn-primary" href="https://jobs.lever.co/maplecorp/0fa5c455-e2b3-437a-a21d-8d0667ea0001/apply">Apply for this job</a>
    <a href="/jobs/123/save">Save job</a></main></html>`;
  const r = applyLinkIn(html, PAGE);
  assert.equal(r.url, 'https://jobs.lever.co/maplecorp/0fa5c455-e2b3-437a-a21d-8d0667ea0001/apply');
  assert.equal(r.how, 'button');
  assert.equal(r.label, 'Apply for this job');
  // a header link loses to one in the main content; relative links are made whole
  const r2 = applyLinkIn('<header><a href="/careers">Apply now</a></header><article><a href="/jobs/123/apply">Apply now</a></article>', PAGE);
  assert.equal(r2.url, 'https://careers.maplecorp.com/jobs/123/apply');
  // an embedded Greenhouse form -> its own page
  const r3 = applyLinkIn('<iframe src="https://boards.greenhouse.io/embed/job_app?for=maplecorp&amp;token=4567"></iframe>', PAGE);
  assert.deepEqual([r3.url, r3.how], ['https://job-boards.greenhouse.io/maplecorp/jobs/4567', 'ats-frame']);
  // a button that navigates
  assert.equal(applyLinkIn(`<button onclick="window.open('https://maplecorp.wd5.myworkdayjobs.com/en-US/Careers/job/123/apply')">Apply</button>`, PAGE).url,
    'https://maplecorp.wd5.myworkdayjobs.com/en-US/Careers/job/123/apply');
  // the form is on the page
  assert.equal(applyLinkIn('<a href="#apply">Apply</a><form id="apply"><input name="name"><input type="file" name="resume"></form>', PAGE).how, 'form');
  // only job-board ways in, or nothing: none
  assert.equal(applyLinkIn('<a href="https://www.indeed.com/viewjob?jk=1">Apply now</a><a href="javascript:apply()">Apply</a>', PAGE), null);
  assert.equal(applyLinkIn('<p>Send your CV to jobs@maplecorp.com</p>', PAGE), null);
});

test('only public https company pages are fetched; never a job board', async () => {
  assert.ok(fetchable(PAGE));
  for (const u of ['http://careers.maplecorp.com/x', 'https://www.linkedin.com/jobs/view/1', 'https://himalayas.app/jobs/x', 'https://127.0.0.1/x',
    'https://localhost/x', 'https://intranet.local/x', 'https://user:pw@maplecorp.com/x', 'not a url']) assert.ok(!fetchable(u), u);
  let asked = '';
  const fake = async (u) => { asked = u; return new Response('<main><a href="/jobs/123/apply">Apply now</a></main>', { headers: { 'content-type': 'text/html' } }); };
  const r = await applyLinkFromPage(PAGE, { fetchImpl: fake });
  assert.equal(asked, PAGE);
  assert.deepEqual([r.url, r.checked], ['https://careers.maplecorp.com/jobs/123/apply', 'page']);
  const r2 = await applyLinkFromPage('https://www.indeed.com/viewjob?jk=1', { fetchImpl: () => assert.fail('never fetched') });
  assert.match(r2.why, /job board/);
});

test('making Kit: settings checked, one job seeker each, other roles not yet', async () => {
  const p = (await alice.post('/api/profiles', PROFILE)).json.profile;
  let r = await alice.get('/api/bots');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.bots, []);
  assert.ok(r.json.roles.some((x) => x.id === 'seeker' && x.ready));
  r = await alice.post('/api/bots', { role: 'tailor' });
  assert.equal(r.status, 400);
  r = await alice.post('/api/bots', { role: 'seeker', everyMinutes: 45, profileIds: [p.id, 'not-mine'], name: '  <b>Kit</b>  ' });
  assert.equal(r.status, 201, r.body);
  const bot = r.json.bot;
  assert.equal(bot.name, 'bKit/b', 'no markup');
  assert.equal(bot.everyMinutes, 45, 'any number of minutes');
  assert.equal(bot.schedule, 'Every 45 min');
  assert.deepEqual(bot.profileIds, [p.id]);
  assert.equal(bot.state, 'idle');
  assert.ok(Date.parse(bot.nextRunAt) - Date.now() < 2 * 60_000, 'a new bot starts in a minute');
  assert.equal((await alice.post('/api/bots', { role: 'seeker' })).status, 400, 'one job seeker');
  r = await alice.put(`/api/bots/${bot.id}`, { everyMinutes: 2 });
  assert.equal(r.json.bot.everyMinutes, 5, 'at least every 5 minutes');
  r = await alice.put(`/api/bots/${bot.id}`, { everyMinutes: 90 });
  assert.equal(r.json.bot.schedule, 'Every 1 h 30 min');
  assert.ok(Math.abs(Date.parse(r.json.bot.nextRunAt) - Date.now()) < 5000, 'never ran: due now');
  r = await alice.put(`/api/bots/${bot.id}`, { name: 'Kit', mode: 'weekly', days: [1, 3], times: ['9:30'], tz: 'America/Chicago' });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.bot.mode, r.json.bot.days, r.json.bot.times, r.json.bot.tz], ['weekly', [1, 3], ['09:30'], 'America/Chicago']);
  assert.match(r.json.bot.schedule, /Mon, Wed at 09:30/);
  assert.equal(new Date(r.json.bot.nextRunAt).getUTCMinutes(), 30);
  // someone else's bot: no
  assert.equal((await bob.put(`/api/bots/${bot.id}`, { name: 'x' })).status, 404);
  assert.equal((await bob.post(`/api/bots/${bot.id}/run`, {})).status, 404);
  // the bot takes over the profile's own schedule
  await alice.put(`/api/profiles/${p.id}`, { auto: { enabled: true, everyHours: 6 } });
  const { dueProfiles } = await import('../src/autopilot.js');
  assert.ok(!dueProfiles(Date.now() + 30 * 86400_000).some((x) => x.id === p.id), 'covered by Kit');
  await alice.put(`/api/bots/${bot.id}`, { enabled: false });
  assert.ok(dueProfiles(Date.now() + 30 * 86400_000).some((x) => x.id === p.id), 'Kit off: the profile runs itself again');
  await alice.put(`/api/bots/${bot.id}`, { enabled: true, mode: 'every', everyHours: 4 });
});

test('a run: every new job queued, direct apply links looked up, news for the fox', async () => {
  const bot = (await alice.get('/api/bots')).json.bots[0];
  let r = await alice.post(`/api/bots/${bot.id}/run`, {});
  assert.equal(r.status, 202, r.body);
  assert.equal(r.json.started, true);
  let b;
  for (let i = 0; i < 100; i++) {
    b = (await alice.get('/api/bots')).json.bots[0];
    if (b.state !== 'running' && b.lastRun) break;
    await new Promise((res) => setTimeout(res, 200));
  }
  assert.ok(b.lastRun, 'the run finished');
  assert.ok(b.lastRun.added > 0, JSON.stringify(b.lastRun));
  assert.ok(b.lastRun.direct, 'direct links were looked up');
  assert.equal(b.lastRun.direct.total, b.lastRun.added);
  assert.ok(b.lastRun.direct.found > 0, JSON.stringify(b.lastRun.direct));
  assert.match(b.log.at(-1).text, /Found \d+ new jobs?, \d+ with a direct apply link/);
  assert.ok(Date.parse(b.nextRunAt) - Date.now() > 3 * 3600_000, 'next run in 4 hours');
  const { getDb } = await import('../src/store.js');
  const mine = getDb().matches.filter((m) => m.foundBy === 'bot');
  assert.equal(mine.length, b.lastRun.added);

  // the fox's view and its token
  r = await alice.post('/api/bots/fox-token', {});
  assert.equal(r.status, 201);
  const fox = client(base);
  const auth = { headers: { authorization: `Bearer ${r.json.token}` } };
  assert.match(r.json.token, /^jcfox_/);
  r = await fox.get('/api/bots/status', auth);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.bots[0].name, 'Kit');
  assert.ok(r.json.bots[0].news.some((e) => e.kind === 'found'));
  assert.equal(r.json.queue.new, b.lastRun.added);
  assert.ok(r.json.queue.direct > 0);
  assert.equal((await fox.post('/api/bots/seen', {}, auth)).status, 200);
  assert.deepEqual((await fox.get('/api/bots/status', auth)).json.bots[0].news, []);
  // live: the same status as a stream of events
  const http = await import('node:http');
  const first = await new Promise((resolve, reject) => {
    const req = http.get(`${base}/api/bots/stream`, { headers: { authorization: auth.headers.authorization } }, (res) => {
      assert.equal(res.statusCode, 200);
      assert.match(res.headers['content-type'], /text\/event-stream/);
      let buf = '';
      res.on('data', (c) => {
        buf += c;
        const m = buf.match(/event: status\ndata: (.*)\n\n/);
        if (m) { req.destroy(); resolve(JSON.parse(m[1])); }
      });
    });
    req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
  });
  assert.equal(first.bots[0].name, 'Kit');
  assert.equal(first.bots[0].state, 'idle');
  assert.equal((await alice.get('/api/bots')).json.fox.connected, true, 'the page sees the fox');
  // nothing else with that token
  for (const [m, p] of [['GET', '/api/profiles'], ['GET', '/api/me'], ['PUT', `/api/bots/${bot.id}`], ['POST', '/api/bots/fox-token'], ['DELETE', `/api/bots/${bot.id}`]]) {
    assert.equal((await fox.request(m, p, m === 'GET' || m === 'DELETE' ? undefined : {}, auth)).status, 401, `${m} ${p}`);
  }
  // a new fox token ends the old one
  await alice.post('/api/bots/fox-token', {});
  assert.equal((await fox.get('/api/bots/status', auth)).status, 401);
});

test('spare time: older jobs get their company link and description looked up, once a week, never Easy Apply', async () => {
  const { getDb } = await import('../src/store.js');
  const { botChores, dueChores, needsLink, needsDescription } = await import('../src/bots.js');
  const u = getDb().users.filter((x) => x.email === 'alice@example.com')[0];
  const bot = u.bots[0];
  const profileId = getDb().profiles.filter((p) => p.userId === u.id)[0].id;
  const { matches } = getDb();
  const add = (job, extra = {}) => matches.insert({ userId: u.id, profileId, status: 'new', job: { fit: 50, ...job }, ...extra });
  const li = add({ title: 'Spare React Engineer', company: 'Birchwood', url: 'https://www.linkedin.com/jobs/view/4455667788', platform: 'linkedin' });
  const easy = add({ title: 'Easy React Engineer', company: 'Birchwood', url: 'https://www.linkedin.com/jobs/view/4455667799', platform: 'linkedin', applyType: 'EASY_APPLY' });
  const tried = add({ title: 'Tried React Engineer', company: 'Nowhere Inc', url: 'https://jobs.example-nowhere.com/1' }, { direct: { state: 'none', at: new Date(Date.now() - 2 * 86_400_000).toISOString() }, description: 'x'.repeat(500) });
  const shortDesc = add({ title: 'Short React Engineer', company: 'Maple', url: 'https://jobs.example-maple.com/2' }, { description: 'React.' });
  assert.equal(needsLink(matches.get(li.id)), true);
  assert.equal(needsLink(matches.get(easy.id)), false, 'Easy Apply happens on LinkedIn itself');
  assert.equal(needsLink(matches.get(tried.id)), false, 'tried two days ago');
  assert.equal(needsDescription(matches.get(shortDesc.id)), true);
  assert.equal(needsDescription(matches.get(tried.id)), false);

  const r = await botChores(u.id, bot.id);
  assert.ok(r.links.checked >= 2, JSON.stringify(r));
  assert.ok(r.descs.checked >= 1, JSON.stringify(r));
  assert.ok(['found', 'none'].includes(matches.get(li.id).companyLink?.state), JSON.stringify(matches.get(li.id).companyLink));
  assert.equal(matches.get(easy.id).companyLink, undefined);
  assert.equal(matches.get(tried.id).direct.at, tried.direct.at, 'not tried again within a week');
  assert.ok(matches.get(shortDesc.id).descTry, 'description looked up');
  assert.equal(needsDescription(matches.get(shortDesc.id)), false);
  assert.equal(needsLink(matches.get(li.id)), false, 'looked at: not again this week');
  const after = getDb().users.get(u.id).bots[0];
  assert.ok(after.choreAt && after.choreLast, 'the pass is remembered');
  assert.ok(!dueChores().some((d) => d.botId === bot.id), 'not again right away');
  // the page: settings, leftovers, "now"
  let res = await alice.put(`/api/bots/${bot.id}`, { spare: 'free', sparePer: 99 });
  assert.equal(res.json.bot.spare, 'free');
  assert.equal(res.json.bot.sparePer, 30);
  const view = (await alice.get('/api/bots')).json.bots[0];
  assert.equal(typeof view.left.links, 'number');
  assert.ok(view.choreLast);
  res = await alice.post(`/api/bots/${bot.id}/chores`, {});
  assert.equal(res.status, 202, res.body);
  for (let i = 0; i < 50 && (await alice.get('/api/bots')).json.bots[0].chore; i++) await new Promise((ok) => setTimeout(ok, 100));
  await alice.put(`/api/bots/${bot.id}`, { spare: 'off' });
  assert.equal(await botChores(u.id, bot.id), null, 'off: nothing');
  await alice.put(`/api/bots/${bot.id}`, { spare: 'all', sparePer: 8 });
});

test('the scheduler runs a bot when its time comes', async () => {
  const { getDb } = await import('../src/store.js');
  const { dueBots, botsTick } = await import('../src/bots.js');
  const u = getDb().users.filter((x) => x.email === 'alice@example.com')[0];
  getDb().users.update(u.id, { bots: u.bots.map((b) => ({ ...b, nextRunAt: new Date(Date.now() - 1000).toISOString() })) });
  assert.equal(dueBots().length, 1);
  const before = getDb().users.get(u.id).bots[0].lastRunAt;
  assert.equal(await botsTick(), 1);
  const after = getDb().users.get(u.id).bots[0];
  assert.notEqual(after.lastRunAt, before);
  assert.equal(after.lastRun.reason, 'schedule');
  assert.equal(dueBots().length, 0);
  assert.equal((await alice.del(`/api/bots/${after.id}`)).status, 200);
  assert.deepEqual((await alice.get('/api/bots')).json.bots, []);
});
