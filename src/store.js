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

  /** Commands that write this collection's changes, or [] when nothing changed. */
  writeCommands() {
    if (!this.dirty.size) return [];
    const sets = [];
    const del = [];
    let size = 0;
    for (const id of this.dirty) {
      const it = this.items.get(id);
      this.plain.delete(id);
      if (!it) { del.push(id); continue; }
      const v = packValue(it);
      const b = Buffer.byteLength(v) + id.length + 6;
      // several HSETs when the changes are big (each one goes in its own request if need be)
      if (!sets.length || size + b > MAX_BYTES / 2) { sets.push(['HSET', this.hashKey]); size = 0; }
      sets.at(-1).push(id, v);
      size += b;
    }
    return [
      ...sets,
      ...(del.length ? [['HDEL', this.hashKey, ...del]] : []),
      ['INCR', this.revKey],
    ];
  }
}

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
  const [secretSet, secret, ...revs] = await redis([
    ['SET', redisKey('session-secret'), fresh, 'NX'],
    ['GET', redisKey('session-secret')],
    ...cols.map((c) => ['GET', c.revKey]),
  ]);
  void secretSet;
  const stale = cols.map((c, i) => [c, revs[i] ?? '0']).filter(([c, rev]) => c.rev !== rev);
  if (stale.length) {
    const all = await Promise.all(stale.map(([c]) => readHash(c.hashKey)));
    stale.forEach(([c, rev], i) => {
      // keep this request's own unsaved changes (there are none at the start of a request)
      if (!c.dirty.size) c.loadFrom(all[i], rev);
    });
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
  const cmds = cols.map((c) => c.writeCommands());
  const out = await redisInPieces(cmds.flat());
  let i = 0;
  cols.forEach((c, k) => {
    i += cmds[k].length;
    const rev = String(out[i - 1]); // INCR answer
    // Our write is the only change since we loaded: we're current. Otherwise reload next time.
    c.rev = c.rev != null && Number(rev) === Number(c.rev) + 1 ? rev : null;
    c.dirty.clear();
  });
}

export function flushDb() {
  if (!db) return;
  for (const c of Object.values(db)) if (c.timer) c.flush();
}

/** For tests: forget the open DB so the next getDb() re-reads DATA_DIR (or Redis). */
export function resetDb() {
  flushDb();
  db = null;
}
