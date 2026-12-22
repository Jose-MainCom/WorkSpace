// Tiny "database" for accounts, profiles and matches. No dependencies.
//
// Files (default): one JSON file per collection in DATA_DIR (default ./data); writes are debounced and atomic.
// Fine for a few hundred customers on one server.
//
// Redis (when KV_REST_API_URL / UPSTASH_REDIS_REST_URL is set, e.g. on Vercel, whose disk doesn't last):
// one Redis hash per collection (field = item id) plus a revision counter. Each request first calls
// syncDb() (reloads a collection only when its revision moved), works in memory as usual, and
// persistDb() writes just the items it changed before the response goes out (see server.js).
// Upstash takes at most 10 MB a request (answers included): collections are read in pages (HSCAN), writes are sent
// in pieces, and items over 1 KB are stored deflated ("z1:" + base64; plain JSON is still read), about half the size.
//
// Only what changed (2026-12-22: 4 GB of Redis traffic, mostly whole-queue reloads): every write is one atomic script
// (WRITE_SCRIPT) that also notes the ids it changed in a sorted set `<name>:log` (score = the revision). An instance a
// few revisions behind fetches just those ids (ZRANGEBYSCORE + HMGET) instead of the whole hash. `<name>:logrev` = the
// last revision the log covers, `<name>:logfrom` = the log is complete after this revision. A full reload is still
// used when the instance is new, behind the log's start, or a write wasn't logged (an older deployment, a failed
// script): the log never decides alone.

import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { redis, redisConfigured, redisKey } from './redis.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = () => process.env.DATA_DIR || path.join(ROOT, 'data');

const PACKED = 'z1:';
const PACK_FROM = 1024; // smaller items stay plain JSON
const PAGE_ITEMS = 100; // items a read page: ~3 MB at most (the largest queued jobs are ~30 KB)
const MAX_BYTES = 4_000_000; // a write request, well under Upstash's 10 MB
const LOG_KEEP = 20_000; // revisions the change log covers (older entries pruned; instances further behind reload all)
const MAX_STEP_IDS = 1500; // more changed ids than this: a full reload instead
/** An item as stored in Redis: JSON, deflated when it is big. */
export function packValue(item) {
  const json = JSON.stringify(item);
  return json.length < PACK_FROM ? json : PACKED + deflateRawSync(json).toString('base64');
}
/** Back from packValue (plain JSON from before packing too). */
export function unpackValue(raw) {
  const s = String(raw);
  return JSON.parse(s.startsWith(PACKED) ? inflateRawSync(Buffer.from(s.slice(PACKED.length), 'base64')).toString('utf8') : s);
}
const bytes = (cmd) => cmd.reduce((n, x) => n + Buffer.byteLength(String(x)) + 3, 2);
/** Commands in as many pipelines as needed to keep each request under MAX_BYTES; the answers in order. */
async function redisInPieces(commands) {
  const out = [];
  let batch = [];
  let size = 0;
  for (const c of commands) {
    const b = bytes(c);
    if (batch.length && size + b > MAX_BYTES) { out.push(...await redis(batch)); batch = []; size = 0; }
    batch.push(c);
    size += b;
  }
  if (batch.length) out.push(...await redis(batch));
  return out;
}
/** A whole hash, a page at a time ([field, value, field, value, …] like HGETALL). */
async function readHash(key) {
  const flat = [];
  let cursor = '0';
  do {
    const [[next, part]] = await redis([['HSCAN', key, cursor, 'COUNT', String(PAGE_ITEMS)]]);
    flat.push(...(part || []));
    cursor = String(next);
  } while (cursor !== '0');
  return flat;
}

export class Collection {
  constructor(file, { remote = null } = {}) {
    this.file = file;
    this.remote = remote; // collection name in Redis, or null for a file
    this.timer = null;
    this.items = new Map();
    this.rev = null; // Redis revision loaded
    this.dirty = new Set(); // ids changed since the last persist (Redis)
    this.plain = new Map(); // id -> big items Redis still holds as plain JSON (packed later: packOldItems)
    if (remote) return;
    try {
      for (const it of JSON.parse(readFileSync(file, 'utf8')).items || []) this.items.set(it.id, it);
    } catch { /* new collection */ }
  }

  all() { return [...this.items.values()]; }
  get(id) { return this.items.get(id); }
  find(fn) { return this.all().find(fn); }
  filter(fn) { return this.all().filter(fn); }

  insert(obj) {
    const now = new Date().toISOString();
    const item = { id: randomUUID(), createdAt: now, updatedAt: now, ...obj };
    this.items.set(item.id, item);
    this.save(item.id);
    return item;
  }

  update(id, patch) {
    const old = this.items.get(id);
    if (!old) return null;
    const item = { ...old, ...patch, id, updatedAt: new Date().toISOString() };
    this.items.set(id, item);
    this.save(id);
    return item;
  }

  remove(id) {
    const ok = this.items.delete(id);
    if (ok) this.save(id);
    return ok;
  }

  removeWhere(fn) {
    let n = 0;
    for (const [id, it] of this.items) {
      if (fn(it)) { this.items.delete(id); if (this.remote) this.dirty.add(id); n++; }
    }
    if (n) this.save();
    return n;
  }

  save(id) {
    if (this.remote) { if (id) this.dirty.add(id); return; } // written by persistDb()
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 500);
    this.timer.unref?.();
  }

  flush() {
    if (this.remote) return;
    clearTimeout(this.timer);
    this.timer = null;
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ items: this.all() }), { mode: 0o600 });
      renameSync(tmp, this.file);
      chmodSync(this.file, 0o600); // personal data: owner-only
    } catch (e) {
      console.error(`Could not save ${this.file}: ${e.message}`);
    }
  }

  // ------------------------------------------------------------ Redis
  get hashKey() { return redisKey(this.remote); }
  get revKey() { return redisKey(`${this.remote}:rev`); }

  /** Replace the items with Redis' (HGETALL answer: [id, json, id, json, …]). */
  loadFrom(flat, rev) {
    this.items.clear();
    this.plain.clear();
    for (let i = 0; i + 1 < (flat || []).length; i += 2) {
      const raw = String(flat[i + 1]);
      try { this.items.set(flat[i], unpackValue(raw)); } catch { continue; /* skip a broken record */ }
      if (raw.length >= PACK_FROM && !raw.startsWith(PACKED)) this.plain.set(flat[i], raw);
    }
    this.rev = rev;
    this.dirty.clear();
  }

  get logKey() { return redisKey(`${this.remote}:log`); }
  get logRevKey() { return redisKey(`${this.remote}:logrev`); }
  get logFromKey() { return redisKey(`${this.remote}:logfrom`); }

  /** This collection's changes in pieces of ≤ MAX_BYTES / 2: [{ sets: [[id, value]], dels: [id] }], [] when none. */
  writePieces() {
    if (!this.dirty.size) return [];
    const pieces = [{ sets: [], dels: [] }];
    let size = 0;
    for (const id of this.dirty) {
      const it = this.items.get(id);
      this.plain.delete(id);
      if (!it) { pieces[0].dels.push(id); continue; }
      const v = packValue(it);
      const b = Buffer.byteLength(v) + id.length + 6;
      if (pieces.at(-1).sets.length && size + b > MAX_BYTES / 2) { pieces.push({ sets: [], dels: [] }); size = 0; }
      pieces.at(-1).sets.push([id, v]);
      size += b;
    }
    return pieces;
  }

  /** One piece written and logged atomically (answer: the new revision). */
  logged({ sets, dels }) {
    return ['EVAL', WRITE_SCRIPT, '5', this.hashKey, this.revKey, this.logKey, this.logRevKey, this.logFromKey,
      String(sets.length), String(LOG_KEEP), ...sets.flat(), ...dels];
  }

  /** The same changes without the log (when the script can't run): readers then reload the whole collection. */
  unlogged(pieces) {
    const sets = pieces.filter((p) => p.sets.length).map((p) => ['HSET', this.hashKey, ...p.sets.flat()]);
    const dels = pieces.flatMap((p) => p.dels);
    return [...sets, ...(dels.length ? [['HDEL', this.hashKey, ...dels]] : []), ['INCR', this.revKey]];
  }

  /** Items another instance changed (ids from the log), fetched and put in place. */
  applyChanged(ids, values) {
    ids.forEach((id, i) => {
      const raw = values[i];
      this.plain.delete(id);
      if (raw == null) { this.items.delete(id); return; } // deleted
      try { this.items.set(id, unpackValue(raw)); } catch { return; }
      if (String(raw).length >= PACK_FROM && !String(raw).startsWith(PACKED)) this.plain.set(id, String(raw));
    });
  }
}

// KEYS: hash, rev, log, logrev, logfrom. ARGV: number of sets, LOG_KEEP, id1, value1, …, then the ids to delete.
// Redis runs a script whole, so a revision and its log entries always appear together. When the last revision before
// this one wasn't logged (first use, an older deployment's write), the log only counts from here (logfrom).
export const WRITE_SCRIPT = `local rev = redis.call('INCR', KEYS[2])
local last = tonumber(redis.call('GET', KEYS[4]) or '-1')
if last ~= rev - 1 then redis.call('SET', KEYS[5], rev - 1) end
local n = tonumber(ARGV[1])
for i = 3, 2 + 2 * n, 2 do
  redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 1])
  redis.call('ZADD', KEYS[3], rev, ARGV[i])
end
for i = 3 + 2 * n, #ARGV do
  redis.call('HDEL', KEYS[1], ARGV[i])
  redis.call('ZADD', KEYS[3], rev, ARGV[i])
end
redis.call('SET', KEYS[4], rev)
local keep = tonumber(ARGV[2])
local from = tonumber(redis.call('GET', KEYS[5]) or '0')
if rev - keep > from then
  redis.call('ZREMRANGEBYSCORE', KEYS[3], '-inf', rev - keep)
  redis.call('SET', KEYS[5], rev - keep)
end
return rev`;

const NAMES = ['users', 'profiles', 'matches', 'shared', 'shares'];
let db = null;
/** { users, profiles, matches } — opened on first use, from DATA_DIR (or Redis, see syncDb). */
export function getDb() {
  if (!db) {
    const dir = dataDir();
    const remote = redisConfigured();
    db = Object.fromEntries(NAMES.map((n) => [n, new Collection(path.join(dir, `${n}.json`), { remote: remote ? n : null })]));
    if (!remote) process.on('exit', () => flushDb());
  }
  return db;
}

/** "redis", "files", or "temporary" (files on a host that deletes them, such as Vercel). */
export function storageMode() {
  if (redisConfigured()) return 'redis';
  return process.env.VERCEL ? 'temporary' : 'files';
}

/**
 * Redis: bring the collections up to date (only those another request or instance changed).
 * Also returns the shared session secret, made on first use. No-op with files.
 */
export async function syncDb() {
  if (!redisConfigured()) return {};
  const d = getDb();
  const cols = NAMES.map((n) => d[n]);
  const fresh = randomUUID() + randomUUID();
  // three commands whatever the number of collections: the secret, then every revision and log mark in one MGET
  const [secretSet, secret, meta] = await redis([
    ['SET', redisKey('session-secret'), fresh, 'NX'],
    ['GET', redisKey('session-secret')],
    ['MGET', ...cols.flatMap((c) => [c.revKey, c.logRevKey, c.logFromKey])],
  ]);
  void secretSet;
  const full = [];
  const step = [];
  cols.forEach((c, i) => {
    const [rev = '0', logRev, logFrom] = [meta[3 * i] ?? '0', meta[3 * i + 1], meta[3 * i + 2]];
    if (c.rev === String(rev) || c.dirty.size) return; // current (or, never at a request's start, unsaved changes)
    const canStep = c.rev != null && logRev != null && logFrom != null && String(logRev) === String(rev)
      && Number(c.rev) >= Number(logFrom) && Number(c.rev) < Number(rev);
    (canStep ? step : full).push([c, String(rev)]);
  });
  if (step.length) {
    try {
      // ids changed after the revision this instance has (their latest revision as the score)
      const logs = await redis(step.map(([c]) => ['ZRANGEBYSCORE', c.logKey, `(${c.rev}`, '+inf', 'WITHSCORES']));
      for (const [k, [c, rev]] of step.entries()) {
        const flat = logs[k] || [];
        const ids = [];
        let top = Number(rev);
        for (let j = 0; j + 1 < flat.length; j += 2) { ids.push(String(flat[j])); top = Math.max(top, Number(flat[j + 1])); }
        if (ids.length > MAX_STEP_IDS) { full.push([c, rev]); continue; }
        for (let j = 0; j < ids.length; j += PAGE_ITEMS) {
          const part = ids.slice(j, j + PAGE_ITEMS);
          const [values] = await redis([['HMGET', c.hashKey, ...part]]);
          c.applyChanged(part, values || []);
        }
        c.rev = String(top); // every write up to `top` was complete when the log was read (scripts run whole)
      }
    } catch (e) {
      console.error(`Storage: reading the change log failed, loading everything (${e.message})`);
      for (const x of step) if (!full.includes(x)) full.push(x);
    }
  }
  if (full.length) {
    // the revision read before the scan: changes made during it are fetched again next time (from the log)
    const all = await Promise.all(full.map(([c]) => readHash(c.hashKey)));
    full.forEach(([c, rev], i) => c.loadFrom(all[i], rev));
  }
  await packOldItems(cols);
  return { secret };
}

// Replaces an item's plain JSON with its packed form only when Redis still holds that exact JSON (another instance
// may have changed it since): the content stays the same, so the revision doesn't move and nobody reloads.
export const PACK_SCRIPT = "local n = 0 for i = 1, #ARGV, 3 do if redis.call('HGET', KEYS[1], ARGV[i]) == ARGV[i + 1] then redis.call('HSET', KEYS[1], ARGV[i], ARGV[i + 2]) n = n + 1 end end return n";
/** Items stored before packing: packed one piece (≤ MAX_BYTES) a request until none are left. Never fails a request. */
async function packOldItems(cols) {
  const c = cols.find((x) => x.plain.size);
  if (!c) return;
  const args = [];
  let size = 0;
  for (const [id, raw] of c.plain) {
    const packed = PACKED + deflateRawSync(raw).toString('base64');
    const b = Buffer.byteLength(raw) + packed.length + id.length + 9;
    if (args.length && size + b > MAX_BYTES) break;
    args.push(id, raw, packed);
    size += b;
    c.plain.delete(id);
  }
  try {
    await redis([['EVAL', PACK_SCRIPT, '1', c.hashKey, ...args]]);
  } catch (e) {
    c.plain.clear(); // e.g. scripts not allowed: the items stay plain, which still works
    console.error(`Could not pack stored items: ${e.message}`);
  }
}

/** Redis: write what changed since the last sync. No-op with files (they save themselves). */
export async function persistDb() {
  if (!redisConfigured() || !db) return;
  const cols = NAMES.map((n) => db[n]).filter((c) => c.dirty.size);
  if (!cols.length) return;
  const pieces = cols.map((c) => c.writePieces());
  if (!scriptsOff) {
    const cmds = cols.flatMap((c, k) => pieces[k].map((p) => c.logged(p)));
    try {
      const revs = (await redisInPieces(cmds)).map(Number);
      let i = 0;
      cols.forEach((c, k) => {
        const mine = revs.slice(i, i += pieces[k].length);
        // only our writes since we loaded: we're current; otherwise the next sync fetches what changed (from the log)
        if (c.rev != null && mine.every((r, j) => r === Number(c.rev) + 1 + j)) c.rev = String(mine.at(-1));
        c.dirty.clear();
      });
      return;
    } catch (e) {
      if (!/^Redis: /.test(e.message)) throw e; // Redis unreachable: the request fails as before
      // the script was refused: write without the log (idempotent: same values again), readers reload in full
      scriptsOff = true;
      console.error(`Storage: change log not written, plain writes from now on (${e.message})`);
    }
  }
  const cmds = cols.map((c, k) => c.unlogged(pieces[k]));
  const out = await redisInPieces(cmds.flat());
  let i = 0;
  cols.forEach((c, k) => {
    i += cmds[k].length;
    const rev = String(out[i - 1]); // INCR answer
    c.rev = c.rev != null && Number(rev) === Number(c.rev) + 1 ? rev : null;
    c.dirty.clear();
  });
}
let scriptsOff = false; // set when Redis refused WRITE_SCRIPT (this instance writes without the log)

export function flushDb() {
  if (!db) return;
  for (const c of Object.values(db)) if (c.timer) c.flush();
}

/** For tests: forget the open DB so the next getDb() re-reads DATA_DIR (or Redis). */
export function resetDb() {
  flushDb();
  db = null;
}
