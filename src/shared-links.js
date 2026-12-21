// JobLink Shared: jobs found through the paid job-search APIs (JSearch, SerpApi, Google web search, Adzuna…) go into
// one pool every member's searches can use, so the same job isn't paid for twice. Only the job's public listing is
// kept (title, company, link, place, pay, posting date, a 400-character snippet): never who found it, their profiles,
// statuses, letters or descriptions. Members choose in Settings → JobLink Shared whether they share, whether their
// searches use the pool, and whether scheduled runs skip the paid APIs when the pool already gave enough new jobs.

import { getDb } from './store.js';
import { normalizeUrl } from './normalize.js';

const env = (k, d) => (Number(process.env[k]) > 0 ? Number(process.env[k]) : d);
export const SHARED_DAYS = () => env('SHARED_LINK_DAYS', 14);
export const SHARED_MAX = () => env('SHARED_LINK_MAX', 2000);
// the sources that cost API credits (test/shared-links.test.js keeps this equal to the adapters' `needsKey`)
export const PAID_SOURCES = new Set(['adzuna', 'jsearch', 'serpapi', 'ziprecruiter', 'websearch', 'fantastic', 'usajobs', 'jooble', 'findwork', 'apify']);
const FIELDS = ['title', 'company', 'url', 'companyUrl', 'location', 'workType', 'salaryMin', 'salaryMax', 'currency', 'salaryText',
  'postedAt', 'platform', 'countries'];
const titleKey = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');

/** A member's choices (all on unless they turned them off). */
export function sharedPrefs(user) {
  const s = user?.shared || {};
  return { share: s.share !== false, use: s.use !== false, saveCredits: s.saveCredits !== false, seenAt: s.seenAt || '' };
}

function listing(j) {
  const out = {};
  for (const k of FIELDS) if (j[k] != null && j[k] !== '') out[k] = j[k];
  out.tags = (j.tags || []).slice(0, 12);
  return out;
}

/**
 * Put the paid-API jobs of a search into the pool (when the member shares). A job already there is marked seen again
 * (at most once an hour, to keep writes down). Returns how many were new to the pool.
 */
export function shareJobs(jobs, user) {
  if (!jobs?.length || !sharedPrefs(user).share) return 0;
  const { shared } = getDb();
  const index = new Map();
  for (const s of shared.all()) { index.set(s.urlKey, s); index.set(s.titleKey, s); }
  const now = new Date().toISOString();
  let added = 0;
  for (const j of jobs) {
    if (!PAID_SOURCES.has(j.source) || !j.title || !/^https?:\/\//i.test(String(j.url || ''))) continue;
    const urlKey = normalizeUrl(j.url);
    const tk = titleKey(j);
    const old = index.get(urlKey) || index.get(tk);
    if (old) {
      if (Date.now() - Date.parse(old.lastSeenAt) > 3600_000) {
        const upd = shared.update(old.id, {
          lastSeenAt: now, seen: (old.seen || 1) + 1,
          ...(j.companyUrl && !old.job.companyUrl && { job: { ...old.job, companyUrl: j.companyUrl } }),
        });
        index.set(urlKey, upd); index.set(tk, upd);
      }
      continue;
    }
    const item = shared.insert({
      urlKey, titleKey: tk, source: j.source, job: listing(j), snippet: String(j.description || '').replace(/\s+/g, ' ').trim().slice(0, 400),
      seen: 1, lastSeenAt: now,
    });
    index.set(urlKey, item); index.set(tk, item);
    added++;
  }
  if (added) pruneShared();
  return added;
}

/** Drop links not seen for SHARED_DAYS, then the oldest past SHARED_MAX. */
export function pruneShared(now = Date.now()) {
  const { shared } = getDb();
  const cutoff = now - SHARED_DAYS() * 86400_000;
  let n = shared.removeWhere((s) => Date.parse(s.lastSeenAt || s.createdAt) < cutoff);
  const extra = shared.all().length - SHARED_MAX();
  if (extra > 0) {
    const drop = new Set(shared.all().sort((a, b) => (a.lastSeenAt || '').localeCompare(b.lastSeenAt || '')).slice(0, extra).map((s) => s.id));
    n += shared.removeWhere((s) => drop.has(s.id));
  }
  return n;
}

/** The pool, newest first. */
export function sharedLinks() {
  return getDb().shared.all().sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
}

/** A pool entry as a search result (source 'shared'; `via` = the API that found it). */
export function sharedAsJob(s) {
  return { ...s.job, tags: s.job.tags || [], source: 'shared', via: s.source, id: `shared:${s.id}`, description: s.snippet || '' };
}

/** The `shared` search source: free, every member's paid finds (off when the member said so). */
export const sharedSource = {
  name: 'shared',
  noCache: true, // read straight from the pool
  async fetch(opts) {
    if (opts.noShared) return { items: [], note: 'off (Settings → JobLink Shared)' };
    return { items: sharedLinks().map(sharedAsJob) };
  },
  map: (j) => j,
};

/** Search options with the member's pool choice: their searches leave the pool out when they said so. */
export function withSharedPrefs(opts, user) {
  return sharedPrefs(user).use ? opts : { ...opts, noShared: true };
}
