#!/usr/bin/env node
// Web service: serves the UI from ./public and a JSON API. No dependencies.
//
//   GET /api/search?stack=react,node&work=remote,hybrid&salaryMin=90k&salaryMax=&strict=0&days=14&exclude=senior&match=any
//   (titles=.net engineer,c# developer: a job's title must hold one of them; stack optional then)
//   GET /api/search.csv?...same params...     -> CSV download
//   GET /api/sources                          -> which sources are available
//   GET /api/sites                            -> the job-site DB (company boards) with stats
//   POST /api/sites {"url": "..."}            -> add a board by link, or {"company": "Acme"} to look it up
//   DELETE /api/sites?id=greenhouse:acme      -> remove a board
//   GET /api/health                           -> { ok, storage: files | redis | temporary }
//   GET /api/cron   (Authorization: Bearer $CRON_SECRET) -> run due autopilot profiles and Gmail imports
//       (for hosts without an always-on server, such as Vercel; see vercel.json)
// Accounts, profiles, apply queue and admin: see src/api.js. Everything except health, regions and
// login/register needs an approved account (session cookie, or "Authorization: Bearer <API token>").

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { fetchAllDetailed, filterJobs } from './collect.js';
import { jobsToCsv } from './output.js';
import { buildOptions, UserError, REGIONS } from './options.js';
import { ALL_SOURCES, REMOTE_ONLY } from './sources/index.js';
import { getStore, parseSiteRef, siteId } from './sites.js';
import { checkBoard, guessCompany, warmBoards } from './sources/boards.js';
import { handleApi } from './api.js';
import { appliedKeys, appliedBefore } from './applied.js';
import { startGmailSync, gmailPass } from './gmail.js';
import { googleConfigured } from './google.js';
import { parseCookies, readSession, userFromToken, isFoxToken, ensureAdmin, useSharedSecret, COOKIE } from './auth.js';
import { startAutopilot, tick, dueProfiles } from './autopilot.js';
import { cleanOrphans, savedToNew } from './cleanup.js';
import { syncDb, persistDb, storageMode } from './store.js';
import { redisConfigured } from './redis.js';
import { setupWarnings } from './platform.js';
import { withUserKeys, ownKeyNames } from './user-keys.js';
import { withUserBlocks } from './blocked-sites.js';
import { shareJobs, withSharedPrefs } from './shared-links.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const CACHE_MINUTES = Number(process.env.CACHE_MINUTES || 30);
const CACHE_MAX_ENTRIES = Number(process.env.CACHE_MAX_ENTRIES || 200); // search results per source and stack
const RATE_LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN || 20);
const AUTH_USER = process.env.AUTH_USER || '';
const AUTH_PASS = process.env.AUTH_PASS || '';
// Which big job sites' links each source can return (used by the UI to explain missing keys).
const LINKS_TO = {
  serpapi: ['ziprecruiter', 'indeed', 'jobright', 'linkedin', 'glassdoor', 'lensa'],
  websearch: ['linkedin', 'indeed', 'ziprecruiter', 'dice', 'builtin', 'wellfound'],
};
const SEARCH_WAIT_SECONDS = Number(process.env.SEARCH_WAIT_SECONDS || 12);
// Wider searches send many more API requests: wait longer before answering.
const WIDE_WAIT_SECONDS = Number(process.env.WIDE_WAIT_SECONDS || 45);

const PUBLIC_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');

// ------------------------------------------------------------ cache (TTL, in memory)
class TtlCache {
  constructor(ttlMs) { this.ttl = ttlMs; this.map = new Map(); }
  get(k) {
    const e = this.map.get(k);
    if (!e) return undefined;
    if (Date.now() > e.exp) { this.map.delete(k); return undefined; }
    return e.v;
  }
  set(k, v) {
    const now = Date.now();
    this.map.delete(k); // newest last, so the oldest go first below
    this.map.set(k, { v, exp: now + this.ttl });
    // expired results are dropped as new ones come in (they used to stay until the same search ran again)
    if (now - (this.swept || 0) > 60_000) {
      this.swept = now;
      for (const [key, e] of this.map) if (now > e.exp) this.map.delete(key);
    }
    while (this.map.size > CACHE_MAX_ENTRIES) this.map.delete(this.map.keys().next().value);
  }
}
const cache = new TtlCache(CACHE_MINUTES * 60_000);

// Identical searches running at the same time share one fetch.
const inflight = new Map();

// ------------------------------------------------------------ rate limit (per IP, searches only)
const hits = new Map();
function rateLimited(key, limit = RATE_LIMIT_PER_MIN) {
  const now = Date.now();
  const arr = (hits.get(key) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(key, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > limit;
}

/** What the desktop fox's token may do: read its bots' status, mark news read, start a run. */
export function foxAllowed(method, pathname) {
  return (method === 'GET' && (pathname === '/api/bots' || pathname === '/api/bots/status' || pathname === '/api/bots/stream'))
    || (method === 'POST' && (pathname === '/api/bots/seen' || /^\/api\/bots\/[\w-]{8,64}\/run$/.test(pathname)));
}

/** The logged-in user (approved accounts only), from the session cookie or a Bearer API token. */
function currentUser(req) {
  const auth = req.headers.authorization || '';
  let user = null;
  if (auth.startsWith('Bearer ')) user = userFromToken(auth.slice(7).trim());
  else user = readSession(parseCookies(req.headers.cookie)[COOKIE]);
  return user && user.status === 'approved' ? user : null;
}

/**
 * Cross-site request protection for cookie-authenticated writes: the body must be JSON (a
 * cross-site form can't send that without CORS) and a present Origin must be this host.
 */
function sameOriginWrite(req) {
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  if ((req.headers.authorization || '').startsWith('Bearer ')) return true;
  const type = String(req.headers['content-type'] || '');
  if (req.method !== 'DELETE' && !type.startsWith('application/json')) return false;
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return new URL(origin).host === host;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------ helpers
function send(res, status, body, headers = {}) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
}

function authorized(req) {
  if (!AUTH_USER) return true;
  const h = req.headers.authorization || '';
  if (!h.startsWith('Basic ')) return false;
  const got = Buffer.from(Buffer.from(h.slice(6), 'base64').toString());
  const want = Buffer.from(`${AUTH_USER}:${AUTH_PASS}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

async function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const file = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!file.startsWith(PUBLIC_DIR)) return send(res, 403, 'Forbidden');
  try {
    const data = await readFile(file);
    // no-cache: the browser checks for a newer page / script each time (after an update, no stale dashboard.js)
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  } catch {
    send(res, 404, 'Not found');
  }
}

function readBody(req, max = 10_000) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (c) => {
      body += c;
      if (body.length > max) { reject(new UserError('Request body too large.')); req.destroy(); }
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function siteView(s) {
  const { id, ats, token, company, url, addedBy, addedAt, enabled, jobs, total, lastChecked, lastOk, lastError, failures } = s;
  return { id, ats, token, company, url, addedBy, addedAt, enabled, jobs, total, lastChecked, lastOk, lastError, failures };
}

async function sitesRoute(req, res, url) {
  const store = getStore();
  if (req.method === 'GET' || req.method === 'HEAD') {
    const sites = store.list().map(siteView).sort((a, b) => (b.jobs || 0) - (a.jobs || 0));
    const on = sites.filter((s) => s.enabled);
    return send(res, 200, {
      total: sites.length,
      enabled: on.length,
      techJobs: on.reduce((a, s) => a + (s.jobs || 0), 0),
      byAts: sites.reduce((m, s) => ({ ...m, [s.ats]: (m[s.ats] || 0) + 1 }), {}),
      sites,
    });
  }
  if (req.method === 'POST') {
    let input;
    try { input = JSON.parse((await readBody(req)) || '{}'); } catch (e) {
      if (e instanceof UserError) throw e;
      throw new UserError('Send JSON like {"url": "https://jobs.lever.co/acme"}.');
    }
    if (input.url) {
      const ref = parseSiteRef(input.url);
      if (!ref) throw new UserError('Not a Greenhouse, Lever, Ashby, Workable, SmartRecruiters or Recruitee link.');
      let r;
      try { r = await checkBoard({ id: siteId(ref.ats, ref.token), ...ref }); } catch (e) {
        throw new UserError(`That board did not answer (${e.message}).`);
      }
      if (!r.total) throw new UserError('That board has no open jobs right now.');
      const { site, added } = store.add({ ...ref, company: r.company, addedBy: 'user' });
      store.record(site.id, { count: r.jobs.length, total: r.total, company: r.company });
      return send(res, added ? 201 : 200, { added: added ? [siteView(site)] : [], existing: added ? [] : [siteView(site)] });
    }
    if (input.company) {
      const name = String(input.company).trim().slice(0, 80);
      const added = await guessCompany(name, { force: true });
      if (!added.length) throw new UserError(`No Greenhouse, Lever, Ashby or Workable board found for "${name}". Paste its careers link instead.`);
      return send(res, 201, { added: added.map(siteView), existing: [] });
    }
    throw new UserError('Send {"url": "..."} or {"company": "..."}.');
  }
  if (req.method === 'DELETE') {
    const ref = parseSiteRef(url.searchParams.get('id') || '');
    if (!ref || !store.remove(siteId(ref.ats, ref.token))) return send(res, 404, { error: 'No such site.' });
    return send(res, 200, { removed: siteId(ref.ats, ref.token) });
  }
  return send(res, 405, 'Method not allowed');
}

async function search(opts, user = null) {
  // (a customer's own API keys are not in the JSON: searches with different keys don't share a run)
  const key = `${JSON.stringify(opts)}|${ownKeyNames(opts)}`;
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      try {
        const waitMs = (opts.wide ? Math.max(WIDE_WAIT_SECONDS, SEARCH_WAIT_SECONDS) : SEARCH_WAIT_SECONDS) * 1000;
        const { jobs: raw, status } = await fetchAllDetailed(opts, cache, { waitMs });
        const all = filterJobs(raw, opts);
        try { shareJobs(all, user); } catch (e) { console.warn(`[shared] ${e.message}`); } // JobLink Shared: paid finds for everyone
        const jobs = all.map(({ description, ...j }) => j); // keep responses small
        return { count: jobs.length, fetched: raw.length, status, jobs };
      } finally {
        inflight.delete(key);
      }
    })());
  }
  return inflight.get(key);
}

// ------------------------------------------------------------ routes
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (url.pathname === '/api/health') return send(res, 200, { ok: true, storage: storageMode() });
  if (url.pathname === '/api/cron') return cronRoute(req, res);

  if (!authorized(req)) {
    return send(res, 401, 'Authentication required', { 'WWW-Authenticate': 'Basic realm="job-collector"' });
  }
  if (!url.pathname.startsWith('/api/')) return serveStatic(res, url.pathname);
  if (url.pathname === '/api/regions') return send(res, 200, REGIONS);

  if (!sameOriginWrite(req)) return send(res, 403, { error: 'Cross-site request refused.' });
  // the desktop fox's token opens the bot routes only (auth.js createFoxToken)
  const user = isFoxToken(req.headers.authorization) && !foxAllowed(req.method, url.pathname) ? null : currentUser(req);
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  const ctx = { user, ip, secure, cache, rateLimited };
  if (await handleApi(req, res, url, ctx)) return;

  // Job search and the site DB: approved accounts only.
  if (!user) return send(res, 401, { error: 'Please log in.' });
  const who = `user:${user.id}`;

  if (url.pathname === '/api/sites') {
    if (req.method !== 'GET' && user.role !== 'admin') return send(res, 403, { error: 'Only the administrator can change the site list.' });
    if (req.method !== 'GET' && rateLimited(who)) return send(res, 429, { error: 'Too many requests — wait a minute.' });
    try {
      return await sitesRoute(req, res, url);
    } catch (e) {
      if (e instanceof UserError) return send(res, 400, { error: e.message });
      throw e;
    }
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  if (url.pathname === '/api/sources') {
    return send(res, 200, Object.values(ALL_SOURCES).map((s) => ({
      name: s.name,
      remoteOnly: REMOTE_ONLY.has(s.name),
      enabled: s.needsKey ? s.enabled(withUserKeys({}, user)) : true,
      ...(s.userKey && { userKey: true }),
      ...(s.keyHint && { keyHint: s.keyHint }),
      ...(LINKS_TO[s.name] && { linksTo: LINKS_TO[s.name] }),
      ...(s.wideOnly && { wideOnly: true }),
      ...(s.name === 'boards' && { sites: getStore().enabled().length }),
    })));
  }

  if (url.pathname === '/api/search' || url.pathname === '/api/search.csv') {
    if (rateLimited(who)) return send(res, 429, { error: 'Too many searches — wait a minute.' });
    let opts;
    try {
      // the customer's own keys, and the job sites they blocked (Settings)
      opts = withSharedPrefs(withUserBlocks(withUserKeys(buildOptions(Object.fromEntries(url.searchParams)), user), user), user);
    } catch (e) {
      if (e instanceof UserError) return send(res, 400, { error: e.message });
      throw e;
    }
    let result = await search(opts, user);
    // jobs this person applied to before (any profile): marked, hidden by the page unless asked; never in the CSV
    if (user) {
      const keys = appliedKeys(user.id);
      let n = 0;
      const jobs = result.jobs.map((j) => (appliedBefore(j, keys) ? (n++, { ...j, appliedBefore: true }) : j));
      result = { ...result, jobs, appliedBefore: n }; // a copy: the search result is shared by everyone asking the same
      if (url.pathname.endsWith('.csv')) result.jobs = jobs.filter((j) => !j.appliedBefore);
    }
    if (url.pathname.endsWith('.csv')) {
      const name = `jobs-${(opts.titles.length ? opts.titles : opts.stack).join('-').replace(/[^a-z0-9-]/gi, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
      return send(res, 200, jobsToCsv(result.jobs), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
      });
    }
    return send(res, 200, { filters: opts, ...result });
  }

  return send(res, 404, { error: 'Unknown endpoint' });
}

// ------------------------------------------------------------ cron (hosts without an always-on server)
// Vercel Cron sends "Authorization: Bearer $CRON_SECRET". Each call runs the due autopilot profiles that
// fit in CRON_SECONDS (default 50; keep it under the function's maxDuration), then due Gmail imports.
// Profiles that didn't fit stay due for the next call.
async function cronRoute(req, res) {
  const want = process.env.CRON_SECRET || '';
  if (!want) return send(res, 404, { error: 'Set CRON_SECRET to use /api/cron.' });
  const got = Buffer.from(req.headers.authorization || '');
  const exp = Buffer.from(`Bearer ${want}`);
  if (got.length !== exp.length || !timingSafeEqual(got, exp)) return send(res, 401, { error: 'Wrong cron secret.' });
  const start = Date.now();
  const budget = Math.max(Number(process.env.CRON_SECONDS) || 50, 15) * 1000;
  const waitMs = Math.min(25_000, budget - 10_000); // one profile's search
  // start a profile only while there's time left to finish it
  const profiles = await tick({ cache, waitMs, deadline: start + budget - waitMs - 5000 });
  const gmail = await gmailPass({ deadline: start + budget - 15_000 });
  const cleanup = { ...cleanOrphans(), unsaved: savedToNew() }; // data left by deleted profiles; old "Saved" jobs -> New
  return send(res, 200, { ok: true, profiles, gmail, cleanup, stillDue: dueProfiles().length, ms: Date.now() - start });
}

/**
 * Every request goes through here (the http server below, and api/index.js on Vercel).
 * With Redis it first loads what other requests changed, and saves this request's changes before the
 * response is sent.
 */
let adminChecked = false;
export async function handleRequest(req, res) {
  try {
    if (redisConfigured()) {
      const { secret } = await syncDb();
      useSharedSecret(secret);
      const end = res.end.bind(res);
      res.end = (...args) => {
        persistDb().catch((e) => console.error(`Could not save to Redis: ${e.message}`)).finally(() => end(...args));
        return res;
      };
    }
    if (!adminChecked) {
      adminChecked = true;
      const admin = ensureAdmin(); // from ADMIN_EMAIL / ADMIN_PASSWORD, once the data is loaded
      if (admin) console.log(`Admin account: ${admin.email}`);
      savedToNew(); // jobs left in the removed "Saved" stage
    }
    await handle(req, res);
  } catch (e) {
    const storage = /^Redis/.test(e.message);
    // "Redis HTTP 400: ERR max ... limit exceeded" in the logs, and the reason in the message (no secrets in it)
    console.error(storage ? `Storage error: ${e.message}` : e);
    if (!res.headersSent) send(res, 500, { error: storage ? `Storage is not reachable right now (${e.message.replace(/^Redis:?\s*/, 'Upstash ')}).` : 'Server error' });
  }
}

export function createServer() {
  if (!redisConfigured()) { adminChecked = true; const admin = ensureAdmin(); if (admin) console.log(`Admin account: ${admin.email}`); savedToNew(); }
  return http.createServer((req, res) => { handleRequest(req, res); });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createServer().listen(PORT, HOST, () => {
    console.log(`job-collector running at http://localhost:${PORT}`);
    if (AUTH_USER) console.log('Basic auth is ON');
    const store = getStore();
    console.log(`Job-site DB: ${store.enabled().length} company boards (${store.file})`);
    if (process.env.WARM_BOARDS !== '0') {
      // First searches then find company boards and the stack-independent boards ready.
      warmBoards();
      const opts = buildOptions({ stack: 'warmup' });
      opts.sources = Object.values(ALL_SOURCES)
        .filter((s) => !s.byKeyword && !s.noCache && (!s.needsKey || s.enabled()))
        .map((s) => s.name);
      fetchAllDetailed(opts, cache).catch(() => {});
    }
    if (process.env.AUTOPILOT !== '0') {
      startAutopilot({ cache });
      console.log('Autopilot is on: profiles with autopilot enabled are searched on their schedule.');
      startGmailSync();
    }
    console.log(`Storage: ${storageMode()}`);
    for (const w of setupWarnings()) console.warn(`Setup: ${w}`);
    if (googleConfigured()) console.log(`Google sign-in and Gmail import: on (redirect URI ${process.env.PUBLIC_URL ? `${process.env.PUBLIC_URL.replace(/\/+$/, '')}/api/auth/google/callback` : 'http(s)://<this host>/api/auth/google/callback'})`);
  });
}
