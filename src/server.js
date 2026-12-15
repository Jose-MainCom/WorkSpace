#!/usr/bin/env node
// Web service: serves the UI from ./public and a JSON API. No dependencies.
//
//   GET /api/search?stack=react,node&work=remote,hybrid&salaryMin=90k&salaryMax=&strict=0&days=14&exclude=senior&match=any
//   GET /api/search.csv?...same params...     -> CSV download
//   GET /api/sources                          -> which sources are available
//   GET /api/health

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';
import { fetchAllDetailed, filterJobs } from './collect.js';
import { jobsToCsv } from './output.js';
import { buildOptions, UserError } from './options.js';
import { ALL_SOURCES, REMOTE_ONLY } from './sources/index.js';

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const CACHE_MINUTES = Number(process.env.CACHE_MINUTES || 30);
const RATE_LIMIT_PER_MIN = Number(process.env.RATE_LIMIT_PER_MIN || 20);
const AUTH_USER = process.env.AUTH_USER || '';
const AUTH_PASS = process.env.AUTH_PASS || '';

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
    this.map.set(k, { v, exp: Date.now() + this.ttl });
    if (this.map.size > 500) this.map.delete(this.map.keys().next().value);
  }
}
const cache = new TtlCache(CACHE_MINUTES * 60_000);

// Identical searches running at the same time share one fetch.
const inflight = new Map();

// ------------------------------------------------------------ rate limit (per IP, searches only)
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 60_000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 5000) hits.clear();
  return arr.length > RATE_LIMIT_PER_MIN;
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
    send(res, 200, data, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
  } catch {
    send(res, 404, 'Not found');
  }
}

async function search(opts) {
  const key = JSON.stringify(opts);
  if (!inflight.has(key)) {
    inflight.set(key, (async () => {
      try {
        const { jobs: raw, status } = await fetchAllDetailed(opts, cache);
        const jobs = filterJobs(raw, opts).map(({ description, ...j }) => j); // keep responses small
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

  if (url.pathname === '/api/health') return send(res, 200, { ok: true });

  if (!authorized(req)) {
    return send(res, 401, 'Authentication required', { 'WWW-Authenticate': 'Basic realm="job-collector"' });
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');

  if (url.pathname === '/api/sources') {
    return send(res, 200, Object.values(ALL_SOURCES).map((s) => ({
      name: s.name,
      remoteOnly: REMOTE_ONLY.has(s.name),
      enabled: s.needsKey ? s.enabled() : true,
    })));
  }

  if (url.pathname === '/api/search' || url.pathname === '/api/search.csv') {
    if (rateLimited(ip)) return send(res, 429, { error: 'Too many searches — wait a minute.' });
    let opts;
    try {
      opts = buildOptions(Object.fromEntries(url.searchParams));
    } catch (e) {
      if (e instanceof UserError) return send(res, 400, { error: e.message });
      throw e;
    }
    const result = await search(opts);
    if (url.pathname.endsWith('.csv')) {
      const name = `jobs-${opts.stack.join('-').replace(/[^a-z0-9-]/gi, '')}-${new Date().toISOString().slice(0, 10)}.csv`;
      return send(res, 200, jobsToCsv(result.jobs), {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`,
      });
    }
    return send(res, 200, { filters: opts, ...result });
  }

  if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'Unknown endpoint' });
  return serveStatic(res, url.pathname);
}

export function createServer() {
  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      console.error(e);
      if (!res.headersSent) send(res, 500, { error: 'Server error' });
    });
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  createServer().listen(PORT, HOST, () => {
    console.log(`job-collector running at http://localhost:${PORT}`);
    if (AUTH_USER) console.log('Basic auth is ON');
  });
}
