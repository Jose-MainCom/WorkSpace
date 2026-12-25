// "Sign in with Google" and the Gmail job-alert import, against a fake Google (token endpoint + Gmail API).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { jobsFromAlert, jobLink, alertSite } from '../src/gmail.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-google-'));
const CLIENT_ID = 'test-client.apps.googleusercontent.com';
let server; let base; let admin;

// ---------------------------------------------------------------- fake Google
const google = {
  pending: new Map(), // code -> { claims, scope, refresh }
  tokenCalls: [],
  revoked: [],
  refreshFails: false,
  messages: [], // Gmail API messages
  gmailQueries: [],
};
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const idToken = (claims) => `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`;

function fakeGoogle(next) {
  return async (url, init = {}) => {
    const u = new URL(url);
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    if (u.href === 'https://oauth2.googleapis.com/token') {
      const p = new URLSearchParams(init.body);
      google.tokenCalls.push(Object.fromEntries(p));
      if (p.get('grant_type') === 'refresh_token') {
        if (google.refreshFails) return json({ error: 'invalid_grant', error_description: 'Token has been expired or revoked.' }, 400);
        return json({ access_token: 'fresh-access', expires_in: 3599, scope: 'openid email https://www.googleapis.com/auth/gmail.readonly' });
      }
      const grant = google.pending.get(p.get('code'));
      if (!grant || p.get('client_secret') !== 'test-secret') return json({ error: 'invalid_grant' }, 400);
      // PKCE: the verifier must match the challenge sent to the auth endpoint
      if (createHash('sha256').update(p.get('code_verifier')).digest('base64url') !== grant.challenge) return json({ error: 'invalid_grant' }, 400);
      google.pending.delete(p.get('code'));
      return json({
        access_token: 'access-1', expires_in: 3599, id_token: idToken(grant.claims), scope: grant.scope,
        ...(grant.refresh && { refresh_token: grant.refresh }),
      });
    }
    if (u.href === 'https://oauth2.googleapis.com/revoke') { google.revoked.push(new URLSearchParams(init.body).get('token')); return json({}); }
    if (u.host === 'gmail.googleapis.com') {
      if (!/^Bearer (access-1|fresh-access)$/.test(init.headers?.Authorization || '')) return json({ error: { message: 'unauthorized' } }, 401);
      const m = u.pathname.match(/\/messages\/([^/]+)$/);
      if (m) return json(google.messages.find((x) => x.id === m[1]) || { error: { message: 'not found' } }, google.messages.some((x) => x.id === m[1]) ? 200 : 404);
      google.gmailQueries.push(u.searchParams.get('q'));
      return json({ messages: google.messages.map(({ id }) => ({ id, threadId: id })), resultSizeEstimate: google.messages.length });
    }
    return next(url, init);
  };
}

/** Follow the start redirect like a browser + Google would; returns the callback response. */
async function googleLogin(c, { mode = 'login', claims, scope, refresh, tamper } = {}) {
  const start = await c.get(`/api/auth/google/start?mode=${mode}&next=/app.html%23queue`);
  assert.equal(start.status, 302, start.body);
  if (!/^https:/.test(start.headers.location)) throw new Error(`start went to ${start.headers.location}`);
  const auth = new URL(start.headers.location);
  assert.equal(auth.origin + auth.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  const q = auth.searchParams;
  const code = `code-${Math.random()}`;
  google.pending.set(code, {
    claims: {
      iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600,
      email_verified: true, nonce: q.get('nonce'), ...claims,
    },
    scope: scope ?? q.get('scope'), refresh, challenge: q.get('code_challenge'),
  });
  const state = tamper === 'state' ? 'forged' : q.get('state');
  return { auth: q, res: await c.get(`/api/auth/google/callback?${new URLSearchParams({ code, state })}`) };
}
const where = (res) => { const u = new URL(res.headers.location, 'http://x'); return { path: u.pathname, ...Object.fromEntries(u.searchParams), hash: u.hash }; };

before(async () => {
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@gmail.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000',
    GOOGLE_CLIENT_ID: CLIENT_ID, GOOGLE_CLIENT_SECRET: 'test-secret',
  });
  installMockFetch();
  globalThis.fetch = fakeGoogle(globalThis.fetch);
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
  process.env.PUBLIC_URL = `${base}/`; // trailing slash is ignored
  admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@gmail.com', password: 'owner-password-1' })).status, 200);
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

// ---------------------------------------------------------------- sign in with Google

test('the login page learns that Google sign-in is available', async () => {
  assert.deepEqual((await client(base).get('/api/auth/providers')).json, { google: true });
});

test('started on another address than PUBLIC_URL: moves there first (cookies are per host)', async () => {
  const r = await client(base).get('/api/auth/google/start?mode=login&next=/app.html', { headers: { Host: 'other.example:3000' } });
  assert.equal(r.headers.location, `${base}/api/auth/google/start?mode=login&next=/app.html`);
});

test('Google sign-up waits for approval, then signs in', async () => {
  const c = client(base);
  const { auth, res } = await googleLogin(c, { claims: { sub: 'g-ann', email: 'Ann.Lee@gmail.com', name: 'Ann Lee' } });
  assert.equal(auth.get('redirect_uri'), `${base}/api/auth/google/callback`);
  assert.equal(auth.get('code_challenge_method'), 'S256');
  assert.equal(auth.get('scope'), 'openid email profile');
  assert.deepEqual([where(res).path, /waiting for approval/.test(where(res).notice)], ['/login.html', true]);
  assert.equal((await c.get('/api/me')).status, 401, 'no session before approval');

  const pending = (await admin.get('/api/admin/users?status=pending')).json.users.find((u) => u.email === 'ann.lee@gmail.com');
  assert.ok(pending, 'account created, waiting');
  assert.deepEqual([pending.hasPassword, pending.google], [false, { email: 'ann.lee@gmail.com' }]);
  await admin.patch(`/api/admin/users/${pending.id}`, { status: 'approved' });

  const again = await googleLogin(c, { claims: { sub: 'g-ann', email: 'ann.lee@gmail.com' } });
  assert.equal(again.res.headers.location, '/app.html#queue', 'back to where she was going');
  assert.equal((await c.get('/api/me')).json.user.email, 'ann.lee@gmail.com');
  // no password yet: she can set one without a current password
  assert.equal((await c.post('/api/me/password', { current: '', next: 'ann-new-password-1' })).status, 200);
});

test('the admin (a Gmail address) signs in with Google and keeps the password', async () => {
  const c = client(base);
  const { res } = await googleLogin(c, { claims: { sub: 'g-owner', email: 'owner@gmail.com' } });
  assert.equal(res.headers.location, '/app.html#queue');
  assert.equal((await c.get('/api/me')).json.user.role, 'admin');
  assert.equal((await client(base).post('/api/auth/login', { email: 'owner@gmail.com', password: 'owner-password-1' })).status, 200);
});

test('someone who registered a Gmail address they do not own loses it to its owner', async () => {
  const squatter = client(base);
  await squatter.post('/api/auth/register', { name: 'Not Bea', email: 'bea@gmail.com', password: 'squatter-pass-1', agree: true });
  await googleLogin(client(base), { claims: { sub: 'g-bea', email: 'bea@gmail.com' } });
  const bea = (await admin.get('/api/admin/users?status=pending')).json.users.find((u) => u.email === 'bea@gmail.com');
  assert.deepEqual([bea.hasPassword, bea.google?.email], [false, 'bea@gmail.com'], 'the password set by someone else is gone');
});

test('non-Google emails are not linked automatically; checks on state, nonce and audience', async () => {
  await client(base).post('/api/auth/register', { name: 'Cal', email: 'cal@corp.example', password: 'cal-password-12', agree: true });
  let r = (await googleLogin(client(base), { claims: { sub: 'g-cal', email: 'cal@corp.example' } })).res;
  assert.match(where(r).error, /Log in with your password, then connect Google/);

  r = (await googleLogin(client(base), { claims: { sub: 'g-x', email: 'x@gmail.com' }, tamper: 'state' })).res;
  assert.match(where(r).error, /expired or was started elsewhere/);
  r = (await googleLogin(client(base), { claims: { sub: 'g-x', email: 'x@gmail.com', nonce: 'other' } })).res;
  assert.match(where(r).error, /nonce/);
  r = (await googleLogin(client(base), { claims: { sub: 'g-x', email: 'x@gmail.com', aud: 'someone-else' } })).res;
  assert.match(where(r).error, /another app/);
  r = (await googleLogin(client(base), { claims: { sub: 'g-x', email: 'x@gmail.com', email_verified: false } })).res;
  assert.match(where(r).error, /verified/);
  // no state cookie at all (callback opened from another browser)
  r = await client(base).get('/api/auth/google/callback?code=c&state=s');
  assert.match(where(r).error, /expired or was started elsewhere/);
});

test('a logged-in user can add Google sign-in (link) and remove it', async () => {
  const cal = client(base);
  const id = (await admin.get('/api/admin/users?status=pending')).json.users.find((u) => u.email === 'cal@corp.example').id;
  await admin.patch(`/api/admin/users/${id}`, { status: 'approved' });
  await cal.post('/api/auth/login', { email: 'cal@corp.example', password: 'cal-password-12' });
  const { res } = await googleLogin(cal, { mode: 'link', claims: { sub: 'g-cal', email: 'cal.private@gmail.com' } });
  assert.deepEqual([where(res).path, where(res).hash], ['/app.html', '#account']);
  assert.match(where(res).notice, /sign in with Google/);
  assert.equal((await cal.get('/api/me')).json.user.google.email, 'cal.private@gmail.com');
  // ...and now signs in with it
  const fresh = client(base);
  assert.equal((await googleLogin(fresh, { claims: { sub: 'g-cal', email: 'cal.private@gmail.com' } })).res.headers.location, '/app.html#queue');
  assert.equal((await cal.del('/api/me/google')).status, 200);
  assert.equal((await cal.get('/api/me')).json.user.google, null);
  // link mode needs a logged-in user
  assert.equal(where(await client(base).get('/api/auth/google/start?mode=link')).path, '/login.html');
});

// ---------------------------------------------------------------- job-alert emails

const LINKEDIN_ALERT = `<html><head><style>.x{color:red}</style></head><body>
  <table><tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc&amp;refId=xyz&amp;lipi=urn"><img src="logo.png"></a></td>
  <td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc&amp;refId=xyz">Senior React Developer</a>
  <p>Lumen Retail &middot; Chicago, IL (Hybrid)</p><p>$130K/yr - $160K/yr</p><p>Actively recruiting</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/view/4012399999/?trackingId=def">Frontend Engineer</a>
  <p>Tidewater Labs</p><p>United States (Remote)</p><p>2 days ago</p></td></tr>
  <tr><td><a href="https://www.linkedin.com/comm/jobs/search/?keywords=react">See all jobs</a>
  <a href="https://www.linkedin.com/comm/psettings/email-unsubscribe?x=1">Unsubscribe</a>
  <a href="https://evil.example/jobs/view/4012345678">Totally real job</a></td></tr></table></body></html>`;

const INDEED_ALERT = `<div><a href="https://www.indeed.com/rc/clk/dl?jk=a1b2c3d4e5f6&amp;from=ja&amp;tk=x"><b>Node.js Engineer</b></a><br>
  Harbor Logistics<br>Dallas, TX<br>$120,000 - $140,000 a year</div>
  <div><a href="https://cts.indeed.com/v3/H4sIAAAA-very-long-tracking-token">TypeScript Developer</a><br>Granite Health<br>Remote</div>
  <div><a href="https://www.indeed.com/q-react-jobs.html">View all jobs</a></div>`;

test('alert emails: jobs with title, company, place and a clean link', () => {
  const li = jobsFromAlert(LINKEDIN_ALERT, 'linkedin');
  assert.deepEqual(li.map((j) => [j.title, j.company, j.location, j.url, j.salaryText]), [
    ['Senior React Developer', 'Lumen Retail', 'Chicago, IL (Hybrid)', 'https://www.linkedin.com/jobs/view/4012345678', '$130K/yr - $160K/yr'],
    ['Frontend Engineer', 'Tidewater Labs', 'United States (Remote)', 'https://www.linkedin.com/jobs/view/4012399999', ''],
  ]);
  const ind = jobsFromAlert(INDEED_ALERT, 'indeed');
  assert.deepEqual(ind.map((j) => [j.title, j.company, j.location, j.url]), [
    ['Node.js Engineer', 'Harbor Logistics', 'Dallas, TX', 'https://www.indeed.com/viewjob?jk=a1b2c3d4e5f6'],
    ['TypeScript Developer', 'Granite Health', 'Remote', 'https://cts.indeed.com/v3/H4sIAAAA-very-long-tracking-token'], // tracking link kept: it opens the job
  ]);
  assert.equal(jobLink('https://www.linkedin.com.evil.example/jobs/view/4012345678', 'linkedin'), null);
  assert.equal(jobLink('javascript:alert(1)//www.linkedin.com/jobs/view/4012345678', 'linkedin'), null);
});

const message = (id, { from, auth, html, internalDate = Date.now() }) => ({
  id, internalDate: String(internalDate),
  payload: {
    mimeType: 'multipart/alternative',
    headers: [{ name: 'Authentication-Results', value: auth }, { name: 'From', value: from }, { name: 'Subject', value: 'Jobs for you' }],
    parts: [
      { mimeType: 'text/plain', body: { data: Buffer.from('plain version').toString('base64url') } },
      { mimeType: 'text/html', body: { data: Buffer.from(html).toString('base64url') } },
    ],
  },
});
const PASS = (d) => `mx.google.com; dkim=pass header.i=@${d}; spf=pass smtp.mailfrom=${d}; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=${d}`;

test('only genuine alerts count: Gmail must have checked the sender (DMARC pass)', () => {
  const ok = message('a', { from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', auth: PASS('linkedin.com'), html: '' });
  assert.equal(alertSite(ok), 'linkedin');
  assert.equal(alertSite(message('b', { from: 'LinkedIn <jobalerts-noreply@linkedin.com>', auth: 'mx.google.com; dmarc=fail (p=REJECT) header.from=linkedin.com', html: '' })), null);
  assert.equal(alertSite(message('c', { from: 'LinkedIn <alerts@linkedln-jobs.com>', auth: PASS('linkedln-jobs.com'), html: '' })), null);
  assert.equal(alertSite(message('d', { from: 'jobalerts@linkedin.com', auth: 'evil.example; dmarc=pass header.from=linkedin.com', html: '' })), null);
  assert.equal(alertSite(message('e', { from: 'Indeed <alert@jobalert.indeed.com>', auth: PASS('jobalert.indeed.com'), html: '' })), 'indeed');
});

test('connect Gmail, import alert jobs into a profile, no repeats, disconnect', async () => {
  const ann = client(base);
  await ann.post('/api/auth/login', { email: 'ann.lee@gmail.com', password: 'ann-new-password-1' });
  const profile = (await ann.post('/api/profiles', {
    label: 'Ann React', fullName: 'Ann Lee', email: 'ann.lee@gmail.com', skills: 'react, typescript', knownSkills: 'graphql',
    workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', exclude: 'principal',
  })).json.profile;

  // Gmail permission not granted (box unticked on Google's screen)
  let r = (await googleLogin(ann, { mode: 'gmail', claims: { sub: 'g-ann', email: 'ann.lee@gmail.com' }, scope: 'openid email', refresh: 'r-1' })).res;
  assert.match(where(r).error, /Gmail access was not granted/);

  const { auth, res } = await googleLogin(ann, { mode: 'gmail', claims: { sub: 'g-ann', email: 'ann.lee@gmail.com' }, refresh: 'refresh-secret-1' });
  assert.match(auth.get('scope'), /gmail\.readonly/);
  assert.deepEqual([auth.get('access_type'), auth.get('prompt')], ['offline', 'consent']);
  assert.match(where(res).notice, /Gmail connected/);
  let g = (await ann.get('/api/gmail')).json;
  assert.deepEqual([g.configured, g.connected, g.email, g.status, g.profileId], [true, true, 'ann.lee@gmail.com', 'ok', profile.id]);
  await new Promise((ok) => setTimeout(ok, 600)); // let the store write
  assert.doesNotMatch(readFileSync(path.join(tmp, 'users.json'), 'utf8'), /refresh-secret-1/, 'refresh token is stored encrypted');

  google.messages = [
    message('m1', { from: 'LinkedIn Job Alerts <jobalerts-noreply@linkedin.com>', auth: PASS('linkedin.com'), html: LINKEDIN_ALERT }),
    message('m2', { from: 'Indeed <alert@indeed.com>', auth: PASS('indeed.com'), html: INDEED_ALERT }),
    message('m3', { from: 'LinkedIn <jobalerts-noreply@linkedin.com>', auth: 'mx.google.com; dmarc=fail header.from=linkedin.com', html: LINKEDIN_ALERT.replace(/4012/g, '9999') }),
    message('m4', { from: 'Friend <friend@gmail.com>', auth: PASS('gmail.com'), html: '<a href="https://www.linkedin.com/jobs/view/5555555555">Great job</a>' }),
  ];
  r = await ann.post('/api/gmail/sync');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.sync.messages, r.json.sync.alerts, r.json.sync.jobs, r.json.sync.added], [4, 2, 4, 4]);
  const alertQueries = () => google.gmailQueries.filter((x) => x.startsWith('from:('));
  assert.match(alertQueries().at(-1), /^from:\(linkedin\.com OR indeed\.com OR ziprecruiter\.com OR glassdoor\.com OR dice\.com\) newer_than:14d$/);
  assert.match(google.gmailQueries.at(-1), /^\(subject:\(application .*greenhouse\.io.* -in:sent -in:drafts -in:chats newer_than:30d$/, 'replies are looked for too');

  const q = (await ann.get(`/api/profiles/${profile.id}/matches`)).json.matches;
  const li = q.find((m) => m.job.url === 'https://www.linkedin.com/jobs/view/4012345678');
  assert.ok(li, 'LinkedIn alert job queued with the clean link');
  assert.deepEqual([li.foundBy, li.job.platform, li.job.company, li.job.workType, li.job.salaryMin, li.job.fit], ['gmail', 'linkedin', 'Lumen Retail', 'hybrid', 130000, 100]);
  assert.ok(!q.some((m) => /\/(9999345678|9999399999|5555555555)$/.test(m.job.url)), 'fake alert and non-alert mail ignored');
  // the title names a skill the profile lacks: low fit, but still queued (the site chose it for her)
  assert.ok(q.find((m) => m.job.title === 'Node.js Engineer').job.fit < 50);
  assert.equal(q.find((m) => m.job.title === 'Frontend Engineer').job.fit, undefined, 'no skill in the title: fit unknown');

  // the same emails again: nothing new (already seen), and the next search starts after the last import
  r = await ann.post('/api/gmail/sync');
  assert.deepEqual([r.json.sync.messages, r.json.sync.added, r.json.sync.replies.messages], [0, 0, 0]);
  assert.match(alertQueries().at(-1), /after:\d+$/);
  assert.match(google.gmailQueries.at(-1), /after:\d+$/);

  // Google ended the access (test-mode projects: after 7 days)
  google.refreshFails = true;
  const { syncGmail } = await import('../src/gmail.js');
  const { getDb } = await import('../src/store.js');
  const annId = getDb().users.find((u) => u.email === 'ann.lee@gmail.com').id;
  // forget the cached access token so a refresh is needed
  getDb().users.update(annId, { gmail: { ...getDb().users.get(annId).gmail } });
  await assert.rejects(syncGmailFresh(syncGmail, annId), /reconnect Gmail/i);
  g = (await ann.get('/api/gmail')).json;
  assert.equal(g.status, 'expired');
  google.refreshFails = false;

  r = await ann.del('/api/gmail');
  assert.equal(r.status, 200);
  assert.deepEqual(google.revoked, ['refresh-secret-1']);
  assert.equal((await ann.get('/api/gmail')).json.connected, false);
});

const replyMsg = (id, { from, subject, body = '', auth, at }) => ({
  id, internalDate: String(Date.parse(at)), snippet: body.replace(/<[^>]+>/g, '').slice(0, 12), // Gmail's short preview
  payload: {
    mimeType: 'text/html',
    headers: [{ name: 'Authentication-Results', value: auth ?? PASS(from.match(/@([\w.-]+)>?$/)[1]) }, { name: 'From', value: from }, { name: 'Subject', value: subject }],
    body: { data: Buffer.from(body).toString('base64url') },
  },
});

test('replies to applications: matched to jobs, statuses moved (verified senders only), link / unlink / dismiss', async () => {
  const ann = client(base);
  await ann.post('/api/auth/login', { email: 'ann.lee@gmail.com', password: 'ann-new-password-1' });
  const profile = (await ann.get('/api/profiles')).json.profiles[0];
  await googleLogin(ann, { mode: 'gmail', claims: { sub: 'g-ann', email: 'ann.lee@gmail.com' }, refresh: 'refresh-secret-2' });
  assert.equal((await ann.get('/api/gmail')).json.trackReplies, true, 'on by default');

  const add = async (company, title, n) => (await ann.post(`/api/profiles/${profile.id}/jobs`, {
    title, company, url: `https://boards.greenhouse.io/${company.toLowerCase()}/jobs/${n}`, workType: 'remote', skills: ['React'],
  })).json.match;
  const acme = await add('Acme', 'Backend Engineer', 1);
  const globex = await add('Globex', 'Platform Engineer', 2);
  const initech = await add('Initech', 'Data Engineer', 3);
  await ann.patch(`/api/matches/${acme.id}`, { status: 'skipped' });

  google.messages = [
    replyMsg('r5', { from: 'Medium <noreply@medium.com>', subject: 'Your application tips for 2027', body: 'Read more', at: '2026-12-14T09:00:00Z' }),
    replyMsg('r4', { from: 'Careers <no-reply@myworkday.com>', subject: 'Thank you for applying', body: '<p>We received your application.</p>', at: '2026-12-13T09:00:00Z' }),
    replyMsg('r3', { from: 'Initech HR <hr@initech.com>', subject: 'Update on your application', body: 'Unfortunately we will not be moving forward.', auth: 'mx.google.com; dmarc=fail header.from=initech.com', at: '2026-12-12T09:00:00Z' }),
    replyMsg('r2', { from: 'Jane at Globex <jane@globex.com>', subject: 'Interview invitation: Platform Engineer', body: 'We would love to schedule a call.', at: '2026-12-11T09:00:00Z' }),
    replyMsg('r1', { from: 'Acme Hiring <no-reply@greenhouse.io>', subject: 'Thank you for applying to Acme', body: '<p>Thanks for your application.</p>', at: '2026-12-10T09:00:00Z' }),
  ];
  let r = await ann.post('/api/gmail/sync');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.sync.replies, { messages: 5, recognized: 4, matched: 3, updated: 2, unmatched: 1 });

  const get = async (id) => (await ann.get(`/api/profiles/${profile.id}/matches?limit=1000`)).json.matches.find((m) => m.id === id);
  let a = await get(acme.id);
  assert.deepEqual([a.status, a.appliedAt, a.lastReply.kind], ['applied', '2026-12-10T09:00:00.000Z', 'received']);
  assert.deepEqual([(await get(globex.id)).status, (await get(globex.id)).statusBy.kind], ['interview', 'interview']);
  const i = await get(initech.id);
  assert.deepEqual([i.status, i.replies[0].verified, i.replies[0].kind], ['new', false, 'rejected'], 'unverified sender: listed, status unchanged');
  assert.equal(i.replies[0].text, undefined);
  await new Promise((ok) => setTimeout(ok, 600)); // let the store write
  assert.doesNotMatch(readFileSync(path.join(tmp, 'matches.json'), 'utf8'), /would love to schedule/, 'email bodies are not stored');

  let rep = (await ann.get('/api/gmail/replies')).json;
  assert.deepEqual(rep.recent.map((x) => x.id), ['r3', 'r2', 'r1']);
  assert.deepEqual(rep.unmatched.map((x) => [x.id, x.kind]), [['r4', 'received']]);
  assert.equal(rep.stats.interviews, 1);

  // the person says the Workday email is about Initech: trusted, so Initech moves to applied
  r = await ann.post('/api/gmail/replies/r4/link', { matchId: initech.id });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.match.status, 'applied');
  // the Globex email was about another job: taken off, status back to what it was
  r = await ann.post(`/api/matches/${globex.id}/replies/r2/unlink`, {});
  assert.deepEqual([r.json.match.status, r.json.match.replies.length], ['new', 0]);
  rep = (await ann.get('/api/gmail/replies')).json;
  assert.deepEqual(rep.unmatched.map((x) => x.id), ['r2']);
  assert.equal((await ann.del('/api/gmail/replies/r2')).status, 200);
  assert.equal((await ann.get('/api/gmail/replies')).json.unmatched.length, 0);
  // someone else can't link to Ann's jobs or touch her replies
  assert.equal((await admin.post(`/api/gmail/replies/r4/link`, { matchId: initech.id })).status, 404);

  // the same emails again: nothing new
  r = await ann.post('/api/gmail/sync');
  assert.equal(r.json.sync.replies.messages, 0);

  // replies only (no alert import), then nothing at all
  assert.equal((await ann.put('/api/gmail', { profileId: '' })).json.profileId, null);
  r = await ann.post('/api/gmail/sync');
  assert.deepEqual([r.status, r.json.sync.alerts, typeof r.json.sync.replies], [200, undefined, 'object']);
  assert.equal((await ann.put('/api/gmail', { trackReplies: false })).json.trackReplies, false);
  r = await ann.post('/api/gmail/sync');
  assert.equal(r.status, 400);
  assert.match(r.json.error, /reply tracking/);
  await ann.put('/api/gmail', { profileId: profile.id, trackReplies: true });
});

test('GOOGLE_SIGNIN=off: no "Sign in with Google", Gmail can still be connected', async () => {
  const ann = client(base);
  await ann.post('/api/auth/login', { email: 'ann.lee@gmail.com', password: 'ann-new-password-1' });
  const late = client(base);
  const started = await late.get('/api/auth/google/start?mode=login'); // begun while it was on
  process.env.GOOGLE_SIGNIN = 'off';
  try {
    assert.deepEqual((await client(base).get('/api/auth/providers')).json, { google: false });
    let r = await client(base).get('/api/auth/google/start?mode=login');
    assert.match(where(r).error, /not offered/);
    r = await ann.get('/api/auth/google/start?mode=link');
    assert.match(where(r).error, /turned off/);
    assert.equal((await ann.get('/api/gmail')).json.signin, false);
    r = await ann.get('/api/auth/google/start?mode=gmail');
    assert.match(r.headers.location, /^https:\/\/accounts\.google\.com\//);
    // a login started before: refused on the way back
    const q = new URL(started.headers.location).searchParams;
    const code = 'code-late';
    google.pending.set(code, { claims: { iss: 'https://accounts.google.com', aud: CLIENT_ID, exp: Math.floor(Date.now() / 1000) + 3600, email_verified: true, nonce: q.get('nonce'), sub: 'g-ann', email: 'ann.lee@gmail.com' }, scope: q.get('scope'), challenge: q.get('code_challenge') });
    r = await late.get(`/api/auth/google/callback?${new URLSearchParams({ code, state: q.get('state') })}`);
    assert.match(where(r).error, /turned off/);
  } finally {
    delete process.env.GOOGLE_SIGNIN;
  }
});

/** syncGmail after making the cached access token look expired. */
async function syncGmailFresh(syncGmail, userId) {
  const realNow = Date.now;
  Date.now = () => realNow() + 2 * 3600_000; // cached access token (1h) has expired
  try { return await syncGmail(userId); } finally { Date.now = realNow; }
}

test('Gmail endpoints need a login and a profile of your own', async () => {
  assert.equal((await client(base).get('/api/gmail')).status, 401);
  const r = await admin.put('/api/gmail', { profileId: 'nope' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Connect Gmail first/);
});
