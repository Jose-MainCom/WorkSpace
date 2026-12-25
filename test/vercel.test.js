// Vercel: the api/index.js function, data kept in (fake) Upstash Redis across instances, /api/cron.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { client } from './helpers.js';
import { WRITE_SCRIPT } from '../src/store.js';

const tmp = mkdtempSync(path.join(tmpdir(), 'jc-vercel-'));
const realFetch = globalThis.fetch;

// ---------------------------------------------------------------- a fake Upstash REST API (pipeline only)
const kv = new Map(); // key -> string | Map (hash)
let redisCalls = 0;
let hscans = 0;
let biggest = 0; // the largest request body seen (bytes)
let refuse = null; // [status, body]: the fake Upstash refuses every request (a plan limit)
let zranges = 0;
let failWrites = false; // the write script is refused (Redis without scripting)
let answered = 0; // bytes of answers sent (Upstash bills the traffic)
function run([cmd, key, ...args]) {
  switch (cmd) {
    case 'GET': return kv.has(key) ? kv.get(key) : null;
    case 'SET': {
      if (args.includes('NX') && kv.has(key)) return null;
      kv.set(key, String(args[0]));
      return 'OK';
    }
    case 'INCR': { const n = Number(kv.get(key) || 0) + 1; kv.set(key, String(n)); return n; }
    case 'HSET': {
      const h = kv.get(key) || new Map();
      for (let i = 0; i < args.length; i += 2) h.set(args[i], String(args[i + 1]));
      kv.set(key, h);
      return args.length / 2;
    }
    case 'HDEL': { const h = kv.get(key); let n = 0; for (const f of args) if (h?.delete(f)) n++; return n; }
    case 'HGETALL': return [...(kv.get(key) || new Map())].flat();
    case 'HSCAN': { // cursor = position; COUNT items a page
      const all = [...(kv.get(key) || new Map())];
      const at = Number(args[0]);
      const n = Number(args[args.indexOf('COUNT') + 1]) || 10;
      hscans++;
      return [String(at + n >= all.length ? 0 : at + n), all.slice(at, at + n).flat()];
    }
    case 'MGET': return [key, ...args].map((k) => (kv.has(k) ? kv.get(k) : null));
    case 'HMGET': return args.map((f) => kv.get(key)?.get(f) ?? null);
    case 'ZADD': { const z = kv.get(key) || new Map(); z.set(args[1], Number(args[0])); kv.set(key, z); return 1; }
    case 'ZREMRANGEBYSCORE': { const z = kv.get(key); let n = 0; for (const [m, sc] of z || []) if (sc <= Number(args[1])) { z.delete(m); n++; } return n; }
    case 'ZRANGEBYSCORE': { // (min +inf WITHSCORES only
      zranges++;
      const min = Number(String(args[0]).replace('(', ''));
      return [...(kv.get(key) || new Map())].filter(([, sc]) => sc > min).sort((x, y) => x[1] - y[1]).flatMap(([m, sc]) => [m, String(sc)]);
    }
    case 'EVAL': {
      const [script, , ...rest] = [key, ...args];
      if (script === WRITE_SCRIPT) { // the store's logged write, step by step as the Lua does it
        if (failWrites) throw new Error('ERR Error running script (call to f_x): @user_script:1: user_script:1: Script attempted to access a non local key');
        const [hash, revKey, log, logRev, logFrom, nSets, keep, ...argv] = rest;
        const rev = run(['INCR', revKey]);
        const last = Number(kv.get(logRev) ?? -1);
        if (last !== rev - 1) kv.set(logFrom, String(rev - 1));
        const n = Number(nSets);
        for (let i = 0; i < 2 * n; i += 2) { run(['HSET', hash, argv[i], argv[i + 1]]); run(['ZADD', log, String(rev), argv[i]]); }
        for (const id of argv.slice(2 * n)) { run(['HDEL', hash, id]); run(['ZADD', log, String(rev), id]); }
        kv.set(logRev, String(rev));
        if (rev - Number(keep) > Number(kv.get(logFrom) ?? 0)) { run(['ZREMRANGEBYSCORE', log, '-inf', String(rev - Number(keep))]); kv.set(logFrom, String(rev - Number(keep))); }
        return rev;
      }
      // else the store's pack script: HSET field new IF it still holds old
      const [script2, , hash, ...argv] = [key, ...args];
      assert.match(script2, /redis\.call\('HGET'/);
      const h = kv.get(hash);
      let n = 0;
      for (let i = 0; i < argv.length; i += 3) if (h?.get(argv[i]) === argv[i + 1]) { h.set(argv[i], argv[i + 2]); n++; }
      return n;
    }
    default: throw new Error(`ERR unknown command '${cmd}'`);
  }
}
const redisServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); res.end('{"error":"Unauthorized"}'); return; }
    if (refuse) { res.writeHead(refuse[0], { 'Content-Type': 'application/json' }); res.end(refuse[1]); return; }
    redisCalls++;
    biggest = Math.max(biggest, Buffer.byteLength(body));
    let out = JSON.parse(body).map((c) => { try { return { result: run(c) }; } catch (e) { return { error: e.message }; } });
    // like Upstash: at most 10 MB a request, the answer included
    const size = Math.max(Buffer.byteLength(body), Buffer.byteLength(JSON.stringify(out)));
    if (size > 10_485_760) out = out.map(() => ({ error: `ERR max request size exceeded. Limit: 10485760 bytes, Actual: ${size} bytes.` }));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    const text = JSON.stringify(out);
    answered += Buffer.byteLength(text);
    res.end(text);
  });
});

let app; let base; let vercelHandler;
before(async () => {
  await new Promise((r) => redisServer.listen(0, '127.0.0.1', r));
  const redisUrl = `http://127.0.0.1:${redisServer.address().port}`;
  Object.assign(process.env, {
    VERCEL: '1',
    KV_REST_API_URL: redisUrl,
    KV_REST_API_TOKEN: 'test-token',
    DATA_DIR: path.join(tmp, 'data'),
    SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'boss@example.com',
    ADMIN_PASSWORD: 'boss-password-123',
    CRON_SECRET: 'cron-secret-xyz',
    AUTOPILOT: '0',
  });
  // Only the fake Redis may be reached; job APIs are not needed here.
  globalThis.fetch = (url, init) => (String(url).startsWith(redisUrl) ? realFetch(url, init) : Promise.resolve(new Response('offline', { status: 503 })));
  vercelHandler = (await import('../api/index.js')).default;
  app = http.createServer((req, res) => { vercelHandler(req, res); });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${app.address().port}`;
});
after(() => {
  globalThis.fetch = realFetch;
  app?.close();
  redisServer.close();
  rmSync(tmp, { recursive: true, force: true });
});

/** A fresh Vercel instance: nothing in memory, everything must come back from Redis. */
async function newInstance() {
  const { resetDb } = await import('../src/store.js');
  const { resetSecret } = await import('../src/auth.js');
  resetDb();
  resetSecret();
}

test('Vercel function: health, nested API paths, and vercel.json sends every /api path to it', async () => {
  const c = client(base);
  const h = await c.get('/api/health');
  assert.equal(h.status, 200);
  assert.deepEqual(h.json, { ok: true, storage: 'redis' });
  assert.equal((await c.get('/api/regions')).json.us, 'United States');
  assert.equal((await c.post('/api/auth/login', { email: 'nobody@example.com', password: 'wrong-password-1' })).status, 401, 'nested path reaches the handler');
  const { readFileSync } = await import('node:fs');
  const v = JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url)));
  assert.deepEqual(v.rewrites, [{ source: '/api/(.*)', destination: '/api/index' }]);
  assert.ok(v.functions['api/index.js'], 'function settings point at the real file');
  assert.equal(v.outputDirectory, 'public');
});

test('data and logins survive a new instance; the admin is created once', async () => {
  const admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' })).status, 200);
  const anon = client(base);
  assert.equal((await anon.post('/api/auth/register', { name: 'Cy', email: 'cy@example.com', password: 'cy-password-123', agree: true })).status, 201);

  await newInstance();
  // the same session cookie still works: the signing secret is shared through Redis
  const pending = (await admin.get('/api/admin/users?status=pending')).json.users;
  assert.deepEqual(pending.map((u) => u.email), ['cy@example.com'], 'registration kept');
  assert.equal(kv.get('jc:users').size, 2, 'admin + Cy: the admin was not added again');
  const o = (await admin.get('/api/admin/overview')).json;
  assert.equal(o.storage, 'redis');
  assert.deepEqual(o.setup, [], 'nothing left to set up');

  // approve, then a profile on another "instance"
  await admin.patch(`/api/admin/users/${pending[0].id}`, { status: 'approved' });
  await newInstance();
  const cy = client(base);
  assert.equal((await cy.post('/api/auth/login', { email: 'cy@example.com', password: 'cy-password-123' })).status, 200);
  const p = await cy.post('/api/profiles', { label: '.NET roles', fullName: 'Cy Test', email: 'cy@example.com', skills: '.net, c#' });
  assert.equal(p.status, 201, p.body);
  await newInstance();
  assert.deepEqual((await cy.get('/api/profiles')).json.profiles.map((x) => x.label), ['.NET roles']);

  // a profile deleted in one instance is gone for the others too
  assert.equal((await cy.del(`/api/profiles/${p.json.profile.id}`)).status, 200);
  await newInstance();
  assert.deepEqual((await cy.get('/api/profiles')).json.profiles, []);
});

test('a deleted profile leaves nothing in Redis: its jobs, its share links, syncs and the Gmail import into it', async () => {
  const admin = client(base);
  await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' });
  const cy = client(base);
  assert.equal((await cy.post('/api/auth/login', { email: 'cy@example.com', password: 'cy-password-123' })).status, 200);
  const p = (await cy.post('/api/profiles', { label: 'Gone soon', fullName: 'Cy Test', email: 'cy@example.com', skills: 'react' })).json.profile;
  const keep = (await cy.post('/api/profiles', { label: 'Kept', fullName: 'Cy Test', email: 'cy@example.com', skills: 'react' })).json.profile;
  const csv = 'title,company,url\nReact Engineer,Acme,https://boards.greenhouse.io/acme/jobs/1\nReact Developer,Birch,https://jobs.lever.co/birch/2\n';
  assert.equal((await cy.post(`/api/profiles/${p.id}/import`, { text: csv })).json.added, 2);
  assert.equal((await cy.post('/api/shares', { profileId: p.id })).status, 201);
  const kept = (await cy.post('/api/shares', { profileId: keep.id })).json.share;
  // the admin's link, synced into the profile; Gmail alerts go into it too
  await admin.post('/api/profiles', { label: 'Boss', fullName: 'Boss', email: 'boss@example.com', skills: 'react' });
  const token = (await admin.post('/api/shares', {})).json.share.token;
  assert.equal((await cy.post('/api/shares/sync', { link: token, profileId: p.id })).status, 200);
  const { unpackValue } = await import('../src/store.js');
  const users = kv.get('jc:users');
  const [cyId, raw] = [...users].find(([, v]) => unpackValue(v).email === 'cy@example.com');
  users.set(cyId, JSON.stringify({ ...unpackValue(raw), gmail: { status: 'ok', email: 'cy@example.com', profileId: p.id } }));
  run(['INCR', 'jc:users:rev']);

  const r = await cy.del(`/api/profiles/${p.id}`);
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.removed, { jobs: 2, shareLinks: 1 });
  const stored = (name) => [...(kv.get(`jc:${name}`) || new Map()).values()].map(unpackValue);
  assert.ok(!stored('profiles').some((x) => x.id === p.id));
  assert.ok(!stored('matches').some((x) => x.profileId === p.id), 'its jobs are deleted (HDEL)');
  assert.deepEqual(stored('shares').filter((x) => x.ownerId === unpackValue(users.get(cyId)).id).map((x) => x.id), [kept.id], 'its share link is gone, the other stays');
  const cyNow = unpackValue(users.get(cyId));
  assert.deepEqual([cyNow.syncs, cyNow.gmail.profileId], [[], null]);
});

test('Admin → Storage clean-up: what profiles deleted earlier left in Redis is counted, then removed', async () => {
  const admin = client(base);
  await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' });
  const { unpackValue, packValue } = await import('../src/store.js');
  // left by a profile deleted before the clean-up existed: two jobs, a share link, a synced link (and Gmail, kept)
  const old = new Date(Date.now() - 3600_000).toISOString();
  const recent = new Date().toISOString();
  const job = (id, at) => ({ id, profileId: 'gone-profile', status: 'new', job: { title: 'React Engineer', company: 'Acme', url: `https://example.com/${id}` }, createdAt: at, updatedAt: at });
  kv.get('jc:matches').set('orphan-1', packValue(job('orphan-1', old)));
  kv.get('jc:matches').set('orphan-2', packValue(job('orphan-2', old)));
  kv.get('jc:matches').set('orphan-new', packValue(job('orphan-new', recent))); // maybe another instance's new profile
  kv.get('jc:shares').set('orphan-share', packValue({ id: 'orphan-share', token: 'tok', ownerId: 'x', profileId: 'gone-profile', createdAt: old, updatedAt: old }));
  const users = kv.get('jc:users');
  const [cyId, raw] = [...users].find(([, v]) => unpackValue(v).email === 'cy@example.com');
  users.set(cyId, JSON.stringify({ ...unpackValue(raw), syncs: [{ token: 'tok', profileId: 'gone-profile' }], gmail: { status: 'ok', profileId: 'gone-profile' } }));
  for (const c of ['matches', 'shares', 'users']) run(['INCR', `jc:${c}:rev`]);
  const jobsBefore = kv.get('jc:matches').size;

  const cy = client(base);
  await cy.post('/api/auth/login', { email: 'cy@example.com', password: 'cy-password-123' });
  assert.equal((await cy.get('/api/admin/cleanup')).status, 403, 'admins only');
  let r = await admin.get('/api/admin/cleanup');
  assert.deepEqual([r.json.jobs, r.json.shareLinks, r.json.syncs, r.json.done], [2, 1, 1, false]);
  assert.ok(r.json.bytes > 200);
  assert.equal(kv.get('jc:matches').size, jobsBefore, 'counting changes nothing');

  r = await admin.post('/api/admin/cleanup', {});
  assert.deepEqual([r.json.jobs, r.json.shareLinks, r.json.syncs, r.json.done], [2, 1, 1, true]);
  assert.ok(!kv.get('jc:matches').has('orphan-1') && !kv.get('jc:matches').has('orphan-2') && !kv.get('jc:shares').has('orphan-share'));
  assert.ok(kv.get('jc:matches').has('orphan-new'), 'a job written in the last minutes is left for later');
  const cyNow = unpackValue(users.get(cyId));
  assert.deepEqual([cyNow.syncs, cyNow.gmail.profileId], [[], 'gone-profile'], 'Gmail settings are not touched');
  assert.deepEqual((await admin.get('/api/admin/cleanup')).json.jobs, 0);
  kv.get('jc:matches').delete('orphan-new');
  run(['INCR', 'jc:matches:rev']);
});

test('changes made by another instance show up; unchanged collections are not reloaded', async () => {
  const admin = client(base);
  await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' });
  // another instance renames the admin directly in Redis
  const users = kv.get('jc:users');
  const { unpackValue } = await import('../src/store.js');
  const [id, raw] = [...users].find(([, v]) => unpackValue(v).email === 'boss@example.com');
  users.set(id, JSON.stringify({ ...unpackValue(raw), name: 'Renamed Elsewhere' }));
  run(['INCR', 'jc:users:rev']);
  assert.equal((await admin.get('/api/me')).json.user.name, 'Renamed Elsewhere');

  const before = redisCalls;
  await admin.get('/api/me');
  assert.equal(redisCalls - before, 1, 'one round trip (revisions + secret) when nothing changed');
});

test('/api/cron needs the secret and runs the due work', async () => {
  const c = client(base);
  assert.equal((await c.get('/api/cron')).status, 401);
  assert.equal((await c.get('/api/cron', { headers: { Authorization: 'Bearer wrong-secret-xy' } })).status, 401);
  const r = await c.get('/api/cron', { headers: { Authorization: 'Bearer cron-secret-xyz' } });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.ok, r.json.profiles, r.json.stillDue], [true, 0, 0]);

  const saved = process.env.CRON_SECRET;
  delete process.env.CRON_SECRET;
  assert.equal((await c.get('/api/cron', { headers: { Authorization: 'Bearer cron-secret-xyz' } })).status, 404);
  process.env.CRON_SECRET = saved;
});

test('without Redis on Vercel the admin is told what to set up', async () => {
  const { setupWarnings } = await import('../src/platform.js');
  const { storageMode } = await import('../src/store.js');
  const saved = { ...process.env };
  try {
    delete process.env.KV_REST_API_URL;
    delete process.env.CRON_SECRET;
    assert.equal(storageMode(), 'temporary');
    const w = setupWarnings().join('\n');
    assert.match(w, /Upstash for Redis/);
    assert.match(w, /SESSION_SECRET/);
    assert.match(w, /CRON_SECRET/);
    process.env.SESSION_SECRET = 'x'.repeat(40);
    assert.doesNotMatch(setupWarnings().join('\n'), /SESSION_SECRET/);
    delete process.env.VERCEL;
    assert.equal(storageMode(), 'files');
    assert.deepEqual(setupWarnings(), [], 'a normal server needs none of this');
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  }
});

test('Upstash refusing requests: its reason reaches the logs and the message, not just "HTTP 400"', async () => {
  const c = client(base);
  refuse = [400, JSON.stringify({ error: 'ERR max monthly bandwidth limit exceeded. Limit: 10 GB' })];
  const logged = [];
  const realError = console.error;
  console.error = (...a) => logged.push(a.join(' '));
  try {
    await newInstance();
    const r = await c.get('/api/health');
    assert.equal(r.status, 500);
    assert.equal(r.json.error, 'Storage is not reachable right now (Upstash HTTP 400: ERR max monthly bandwidth limit exceeded. Limit: 10 GB).');
    assert.ok(logged.some((l) => l.startsWith('Storage error: Redis HTTP 400: ERR max monthly bandwidth limit exceeded')), logged.join('\n'));
    assert.ok(!logged.join('\n').includes('test-token'), 'never the token');
  } finally {
    console.error = realError;
    refuse = null;
  }
  assert.equal((await c.get('/api/health')).status, 200, 'works again once Upstash answers');
});

test('a queue over Upstash\'s 10 MB a request: read in pages, written in pieces, old items packed (about half the size)', async () => {
  const { randomBytes } = await import('node:crypto');
  const { unpackValue, getDb, persistDb, syncDb } = await import('../src/store.js');
  // 450 queued jobs of ~25 KB stored the old way (plain JSON): 11+ MB, more than one request may carry
  const h = new Map();
  for (let i = 0; i < 450; i++) {
    const id = `big-${i}`;
    h.set(id, JSON.stringify({ id, profileId: 'nobody', status: 'new', job: { title: `Job ${i}`, url: `https://example.com/${i}` }, description: randomBytes(18_000).toString('base64') }));
  }
  const original = new Map(h);
  kv.set('jc:matches', h);
  run(['INCR', 'jc:matches:rev']);
  assert.ok([...h.values()].reduce((n, v) => n + v.length, 0) > 10_485_760);

  biggest = 0;
  hscans = 0;
  await newInstance();
  const c = client(base);
  assert.equal((await c.get('/api/health')).status, 200, 'no "max request size exceeded"');
  assert.ok(hscans >= 5, `read in pages (${hscans})`);
  assert.equal(getDb().matches.all().length, 450);
  // the old plain items are packed a piece per request, never changing their content
  for (let i = 0; i < 8; i++) await c.get('/api/health');
  assert.ok([...h.values()].every((v) => v.startsWith('z1:')), 'all packed');
  for (const [id, v] of h) assert.deepEqual(unpackValue(v), JSON.parse(original.get(id)));
  assert.equal((await c.get('/api/health')).status, 200);

  // a change to every job at once: written in several requests, each under the limit
  await syncDb();
  for (const m of getDb().matches.all()) getDb().matches.update(m.id, { notes: randomBytes(9_000).toString('base64') });
  await persistDb();
  await newInstance();
  await syncDb();
  assert.equal(getDb().matches.all().filter((m) => m.notes?.length > 10_000).length, 450, 'every change saved');
  assert.ok(biggest < 10_485_760, `largest request ${biggest} bytes`);
  kv.delete('jc:matches');
  run(['INCR', 'jc:matches:rev']);
});

test('another instance\'s change: only the changed jobs are fetched, not the whole queue (2026-12-22: 4 GB of traffic)', async () => {
  const { packValue, unpackValue, getDb } = await import('../src/store.js');
  const admin = client(base);
  await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' });
  const p = (await admin.post('/api/profiles', { label: 'Traffic', fullName: 'Boss', email: 'boss@example.com', skills: 'react' })).json.profile;
  const rows = Array.from({ length: 60 }, (_, i) => `React Engineer ${i},Company ${i},https://boards.greenhouse.io/c${i}/jobs/${i}`);
  assert.equal((await admin.post(`/api/profiles/${p.id}/import`, { text: `title,company,url\n${rows.join('\n')}\n` })).json.added, 60);
  // jobs with long descriptions, as tailored ones are
  for (const m of getDb().matches.filter((x) => x.profileId === p.id)) getDb().matches.update(m.id, { description: `Build things with React. ${'x'.repeat(6000)} ${m.id}` });
  await admin.get('/api/me'); // saved (this instance's own writes keep it current)
  const list = async () => (await admin.get(`/api/profiles/${p.id}/matches?limit=100`)).json.matches;
  const [one, two] = (await list()).slice(0, 2);
  const full = [...kv.get('jc:matches').values()].reduce((n, v) => n + v.length, 0);
  const keys = ['jc:matches', 'jc:matches:rev', 'jc:matches:log', 'jc:matches:logrev', 'jc:matches:logfrom'];
  const elsewhere = (sets, dels = []) => run(['EVAL', WRITE_SCRIPT, '5', ...keys, String(sets.length), '20000', ...sets.flatMap((x) => [x.id, packValue(x)]), ...dels]);
  const counters = () => { hscans = 0; zranges = 0; answered = 0; };

  // nothing changed: nothing read but the revisions
  counters();
  await list();
  assert.deepEqual([hscans, zranges], [0, 0]);

  // another instance saves one job and deletes another: this one fetches just those two
  elsewhere([{ ...unpackValue(kv.get('jc:matches').get(one.id)), status: 'skipped' }], [two.id]);
  counters();
  let now = await list();
  assert.equal(now.find((x) => x.id === one.id).status, 'skipped');
  assert.ok(!now.some((x) => x.id === two.id), 'the deletion arrived');
  assert.deepEqual([hscans, zranges], [0, 1], 'no full reload');
  assert.ok(answered < full / 20, `${answered} bytes read, the queue is ${full}`);

  // an older deployment writes without the log: the next sync can't trust the log and reloads in full
  const h = kv.get('jc:matches');
  h.set(one.id, JSON.stringify({ ...unpackValue(h.get(one.id)), status: 'skipped' }));
  run(['INCR', 'jc:matches:rev']);
  counters();
  now = await list();
  assert.equal(now.find((x) => x.id === one.id).status, 'skipped');
  assert.ok(hscans > 0, 'full reload');

  // the next logged write starts the log afresh; instances that loaded since step again
  elsewhere([{ ...unpackValue(h.get(one.id)), notes: 'from elsewhere' }]);
  counters();
  now = await list();
  assert.equal(now.find((x) => x.id === one.id).notes, 'from elsewhere');
  assert.deepEqual([hscans, zranges], [0, 1]);

  // an instance further behind than the log reaches reloads in full
  const rev = Number(kv.get('jc:matches:rev'));
  elsewhere([{ ...unpackValue(h.get(one.id)), notes: 'later' }]);
  kv.set('jc:matches:logfrom', String(rev + 1)); // log pruned past this instance's revision
  counters();
  now = await list();
  assert.equal(now.find((x) => x.id === one.id).notes, 'later');
  assert.ok(hscans > 0 && zranges === 0, 'full reload');

  // its own write keeps an instance current: no reading afterwards
  assert.equal((await admin.patch(`/api/matches/${one.id}`, { status: 'skipped' })).status, 200);
  assert.ok(kv.get('jc:matches:log').get(one.id) === Number(kv.get('jc:matches:rev')), 'logged');
  counters();
  await list();
  assert.deepEqual([hscans, zranges], [0, 0]);

  // Redis refusing the script: the change is still saved (plain writes), and readers reload in full
  failWrites = true;
  const r = await admin.patch(`/api/matches/${one.id}`, { note: 'saved without the log' });
  failWrites = false;
  assert.equal(r.status, 200, r.body);
  assert.equal(unpackValue(kv.get('jc:matches').get(one.id)).note, 'saved without the log');
  await newInstance();
  assert.equal((await list()).find((x) => x.id === one.id).note, 'saved without the log');
});
