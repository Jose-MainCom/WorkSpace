// Tiny JSON-file "database" for accounts, profiles and matches. No dependencies.
// One file per collection in DATA_DIR (default ./data); writes are debounced and atomic.
// Fine for a few hundred customers; swap for SQLite if it grows past that.

import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const dataDir = () => process.env.DATA_DIR || path.join(ROOT, 'data');

export class Collection {
  constructor(file) {
    this.file = file;
    this.timer = null;
    this.items = new Map();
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
    this.save();
    return item;
  }

  update(id, patch) {
    const old = this.items.get(id);
    if (!old) return null;
    const item = { ...old, ...patch, id, updatedAt: new Date().toISOString() };
    this.items.set(id, item);
    this.save();
    return item;
  }

  remove(id) {
    const ok = this.items.delete(id);
    if (ok) this.save();
    return ok;
  }

  removeWhere(fn) {
    let n = 0;
    for (const [id, it] of this.items) if (fn(it)) { this.items.delete(id); n++; }
    if (n) this.save();
    return n;
  }

  save() {
    if (this.timer) return;
    this.timer = setTimeout(() => this.flush(), 500);
    this.timer.unref?.();
  }

  flush() {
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
}

let db = null;
/** { users, profiles, matches } — opened on first use, from DATA_DIR. */
export function getDb() {
  if (!db) {
    const dir = dataDir();
    db = {
      users: new Collection(path.join(dir, 'users.json')),
      profiles: new Collection(path.join(dir, 'profiles.json')),
      matches: new Collection(path.join(dir, 'matches.json')),
    };
    process.on('exit', () => flushDb());
  }
  return db;
}

export function flushDb() {
  if (!db) return;
  for (const c of Object.values(db)) if (c.timer) c.flush();
}

/** For tests: forget the open DB so the next getDb() re-reads DATA_DIR. */
export function resetDb() {
  flushDb();
  db = null;
}
