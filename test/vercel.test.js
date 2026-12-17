// Vercel: the api/index.js function, data kept in (fake) Upstash Redis across instances, /api/cron.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { client } from './helpers.js';

const tmp = mkdtempSync(path.join(tmpdir(), 'jc-vercel-'));
const realFetch = globalThis.fetch;

// ---------------------------------------------------------------- a fake Upstash REST API (pipeline only)
const kv = new Map(); // key -> string | Map (hash)
let redisCalls = 0;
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
    default: throw new Error(`ERR unknown command '${cmd}'`);
  }
}
const redisServer = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401); res.end('{"error":"Unauthorized"}'); return; }
    redisCalls++;
    const out = JSON.parse(body).map((c) => { try { return { result: run(c) }; } catch (e) { return { error: e.message }; } });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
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

test('changes made by another instance show up; unchanged collections are not reloaded', async () => {
  const admin = client(base);
  await admin.post('/api/auth/login', { email: 'boss@example.com', password: 'boss-password-123' });
  // another instance renames the admin directly in Redis
  const users = kv.get('jc:users');
  const [id, raw] = [...users].find(([, v]) => JSON.parse(v).email === 'boss@example.com');
  users.set(id, JSON.stringify({ ...JSON.parse(raw), name: 'Renamed Elsewhere' }));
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
