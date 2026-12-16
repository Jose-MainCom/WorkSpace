// The job-site database: company job boards (Greenhouse, Lever, Ashby, Workable,
// SmartRecruiters, Recruitee) whose public JSON APIs are checked on every search.
//
// Two JSON files, no dependencies:
//   data/sites.seed.json  starter list shipped with the code (read only)
//   data/sites.json       the live DB (env SITES_DB): sites found while searching, added by
//                         hand, removed, plus per-site stats. Created on first write.
// The seed is merged under the DB, so new seed entries show up after an update, and a site
// removed in the DB stays removed.

import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_FAILURES = 3; // consecutive "board not found" answers (HTTP 4xx) before a site is switched off

export const ATS_NAMES = ['greenhouse', 'lever', 'ashby', 'workable', 'smartrecruiters', 'recruitee'];

/** Public page of a board, for people. */
export function boardUrl(ats, token) {
  return {
    greenhouse: `https://job-boards.greenhouse.io/${token}`,
    lever: `https://jobs.lever.co/${token}`,
    ashby: `https://jobs.ashbyhq.com/${token}`,
    workable: `https://apply.workable.com/${token}/`,
    smartrecruiters: `https://careers.smartrecruiters.com/${token}`,
    recruitee: `https://${token}.recruitee.com/`,
  }[ats];
}

const TOKEN_RE = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$/;
const RESERVED = new Set(['embed', 'j', 'api', 'v0', 'v1', 'jobs', 'job', 'oauth', 'login', 'static', 'assets', 'www', 'careers', 'apply', 'widget', 'posting-api', 'job-board', 'search']);
const validToken = (t) => TOKEN_RE.test(t || '') && !RESERVED.has(String(t).toLowerCase());

/**
 * Recognize a job-board link and return { ats, token }, or null.
 * Works for job pages, board pages and API URLs, e.g.
 *   https://boards.greenhouse.io/acme/jobs/123  -> greenhouse:acme
 *   https://jobs.lever.co/acme/abc-uuid          -> lever:acme
 *   https://acme.recruitee.com/o/some-role       -> recruitee:acme
 */
export function parseBoardUrl(u) {
  let url;
  try { url = new URL(String(u).trim()); } catch { return null; }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase();
  const seg = url.pathname.split('/').filter(Boolean);
  const pick = (ats, token) => (validToken(token) ? { ats, token } : null);

  if (/^(boards|job-boards)\.greenhouse\.io$/.test(host)) {
    if (url.searchParams.get('for')) return pick('greenhouse', url.searchParams.get('for'));
    return pick('greenhouse', seg[0]);
  }
  if (host === 'boards-api.greenhouse.io' && seg[0] === 'v1' && seg[1] === 'boards') return pick('greenhouse', seg[2]);
  if (host === 'jobs.lever.co') return pick('lever', seg[0]);
  if (host === 'api.lever.co' && seg[0] === 'v0' && seg[1] === 'postings') return pick('lever', seg[2]);
  if (host === 'jobs.ashbyhq.com') return pick('ashby', seg[0]);
  if (host === 'api.ashbyhq.com' && seg[0] === 'posting-api' && seg[1] === 'job-board') return pick('ashby', seg[2]);
  if (host === 'apply.workable.com') {
    if (seg[0] === 'api' && seg[3] === 'accounts') return pick('workable', seg[4]);
    return pick('workable', seg[0]);
  }
  if (/^[a-z0-9-]+\.workable\.com$/.test(host) && !/^(www|apply|jobs)\./.test(host)) return pick('workable', host.split('.')[0]);
  if (/^(jobs|careers)\.smartrecruiters\.com$/.test(host)) return pick('smartrecruiters', seg[0]);
  if (host === 'api.smartrecruiters.com' && seg[1] === 'companies') return pick('smartrecruiters', seg[2]);
  if (/^[a-z0-9-]+\.recruitee\.com$/.test(host) && !/^(www|api|app)\./.test(host)) return pick('recruitee', host.split('.')[0]);
  return null;
}

/** "greenhouse:acme", a board URL, or { ats, token } -> { ats, token } (or null). */
export function parseSiteRef(ref) {
  if (ref && typeof ref === 'object') {
    return ATS_NAMES.includes(ref.ats) && validToken(ref.token) ? { ats: ref.ats, token: ref.token } : null;
  }
  const s = String(ref || '').trim();
  const m = s.match(/^([a-z]+):([^/\s]+)$/);
  if (m && ATS_NAMES.includes(m[1])) return validToken(m[2]) ? { ats: m[1], token: m[2] } : null;
  return parseBoardUrl(s);
}

/** Find every job-board link inside a piece of text (job descriptions, apply links). */
export function boardsInText(text) {
  const out = [];
  const re = /https?:\/\/[a-z0-9.-]*(?:greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com)[^\s"'<>)]*/gi;
  for (const m of String(text || '').matchAll(re)) {
    const b = parseBoardUrl(m[0]);
    if (b) out.push(b);
  }
  return out;
}

export const siteId = (ats, token) => `${ats}:${String(token).toLowerCase()}`;

function readJson(file) {
  if (!file) return null;
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

export class SiteStore {
  constructor({ file, seedFile }) {
    this.file = file;
    this.seedFile = seedFile;
    this.timer = null;
    this.load();
  }

  load() {
    const seed = readJson(this.seedFile)?.sites || [];
    const db = readJson(this.file) || {};
    this.sites = new Map();
    for (const s of [...seed, ...(db.sites || [])]) {
      const ref = parseSiteRef(s);
      if (!ref) continue;
      const id = siteId(ref.ats, ref.token);
      this.sites.set(id, { ...this.sites.get(id), ...s, id, ...ref });
    }
    for (const s of this.sites.values()) {
      s.url ||= boardUrl(s.ats, s.token);
      s.enabled ??= true;
    }
    this.tried = new Set(db.tried || []); // company slugs already guessed
  }

  /** Visible sites (not removed). */
  list() {
    return [...this.sites.values()].filter((s) => !s.removed);
  }

  enabled() {
    return this.list().filter((s) => s.enabled);
  }

  get(id) {
    return this.sites.get(id);
  }

  has(ats, token) {
    return this.sites.has(siteId(ats, token));
  }

  /** Add a site; a removed or switched-off site is brought back. Returns { site, added }. */
  add({ ats, token, company = '', addedBy = 'user' }) {
    const id = siteId(ats, token);
    const old = this.sites.get(id);
    if (old && !old.removed && old.enabled) return { site: old, added: false };
    if (old && addedBy === 'discovered') return { site: old, added: false }; // never undo a removal automatically
    const site = {
      ...old, id, ats, token, company: company || old?.company || '', url: boardUrl(ats, token),
      addedBy: old?.addedBy || addedBy, addedAt: old?.addedAt || new Date().toISOString(),
      enabled: true, removed: false, failures: 0,
    };
    this.sites.set(id, site);
    this.save();
    return { site, added: !old || old.removed };
  }

  remove(id) {
    const s = this.sites.get(id);
    if (!s || s.removed) return false;
    s.removed = true;
    s.enabled = false;
    this.save();
    return true;
  }

  /**
   * Store the result of a check: { count, total, company } or { error, status }.
   * Only HTTP 4xx answers (board gone/renamed) count toward switching a site off;
   * timeouts and server errors are just noted.
   */
  record(id, { count, total, company, error, status }) {
    const s = this.sites.get(id);
    if (!s) return;
    s.lastChecked = new Date().toISOString();
    if (error) {
      s.lastError = String(error).slice(0, 200);
      if (status >= 400 && status < 500) {
        s.failures = (s.failures || 0) + 1;
        if (s.failures >= MAX_FAILURES) s.enabled = false;
      }
    } else {
      s.jobs = count;
      s.total = total;
      s.lastOk = s.lastChecked;
      s.lastError = '';
      s.failures = 0;
      if (company && !s.company) s.company = company;
    }
    this.save();
  }

  wasTried(key) { return this.tried.has(key); }

  markTried(key) {
    this.tried.add(key);
    if (this.tried.size > 20000) this.tried = new Set([...this.tried].slice(-15000));
    this.save();
  }

  /** Debounced write; the file is replaced atomically. */
  save() {
    if (!this.file || this.timer) return;
    this.timer = setTimeout(() => this.flush(), 1000);
    this.timer.unref?.();
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    if (!this.file) return;
    const sites = [...this.sites.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map(({ url, ...s }) => s);
    try {
      mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify({ updatedAt: new Date().toISOString(), sites, tried: [...this.tried] }, null, 1));
      renameSync(tmp, this.file);
    } catch (e) {
      console.error(`Could not save site DB ${this.file}: ${e.message}`);
    }
  }
}

let store = null;
/** The shared store; paths come from env SITES_DB / SITES_SEED (read on first use). */
export function getStore() {
  if (!store) {
    store = new SiteStore({
      file: process.env.SITES_DB || path.join(ROOT, 'data', 'sites.json'),
      seedFile: process.env.SITES_SEED || path.join(ROOT, 'data', 'sites.seed.json'),
    });
    process.on('exit', () => store?.timer && store.flush());
  }
  return store;
}

/** For tests: forget the shared store so the next getStore() re-reads env. */
export function resetStore() {
  if (store?.timer) store.flush();
  store = null;
}
