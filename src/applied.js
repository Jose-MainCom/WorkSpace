// Jobs already applied to stay out of later searches (2026-12-22 user request: "Don't search job links that you've
// already applied before"). A job counts as applied before when the same person has, in ANY of their profiles (or in
// a profile deleted since: `user.appliedKeys`), a job with the status applied / interview / offer / rejected (or an
// `appliedAt`) that shares one of its keys: a link (the job's own, its company-site copy, any apply link), the exact
// title + company, or the role at that company (`roleKey`: the title's words in any order, "(Remote)"-style notes and
// "Inc."/"LLC" dropped). Searches (Find jobs, "Search now", schedules, Gmail alerts) leave those out.
import { normalizeUrl, boardJobKey } from './normalize.js';
import { titleWords } from './titles.js';
import { getDb } from './store.js';

export const APPLIED_STATUSES = new Set(['applied', 'interview', 'offer', 'rejected']);
export const MAX_APPLIED_KEYS = 6000; // kept on the user for jobs of deleted profiles (newest last)
export const wasApplied = (m) => APPLIED_STATUSES.has(m?.status) || Boolean(m?.appliedAt);

const COMPANY_TAIL = /\b(inc|llc|l\.l\.c|ltd|corp|corporation|co|company|gmbh|plc|limited|group|holdings|technologies)\b\.?/gi;
const NOTE_WORDS = new Set(['remote', 'hybrid', 'onsite', 'site', 'us', 'usa', 'united', 'states', 'anywhere', 'contract', 'fulltime', 'full', 'time']);

/** "Senior React Developer (Remote)" at "Acme, Inc." -> "r:acme|engineer react senior" ('' without a company). */
export function roleKey(job = {}) {
  const company = String(job.company || '').toLowerCase().replace(COMPANY_TAIL, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  if (!company) return '';
  const words = [...new Set(titleWords(String(job.title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')).filter((w) => !NOTE_WORDS.has(w)))].sort();
  return words.length ? `r:${company}|${words.join(' ')}` : '';
}
const titleKey = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');

/** Every key a job is known by. */
export function jobKeys(job = {}) {
  const keys = new Set();
  for (const u of [job.url, job.companyUrl, ...(Array.isArray(job.links) ? job.links : []).map((l) => (typeof l === 'string' ? l : l?.url))]) {
    if (u && /^https?:\/\//i.test(u)) {
      keys.add(normalizeUrl(u));
      const id = boardJobKey(u); // the same LinkedIn / Indeed job under another link
      if (id) keys.add(id);
    }
  }
  if (job.title && job.company) keys.add(titleKey(job));
  const role = roleKey(job);
  if (role) keys.add(role);
  return [...keys];
}

/** The keys of every job this person applied to (all profiles, and deleted ones). */
export function appliedKeys(userId) {
  const { matches, users } = getDb();
  const keys = new Set(users.get(userId)?.appliedKeys || []);
  for (const m of matches.filter((x) => x.userId === userId && wasApplied(x))) {
    for (const k of jobKeys(m.job)) keys.add(k);
    if (m.urlKey) keys.add(m.urlKey);
  }
  return keys;
}

export const appliedBefore = (job, keys) => keys.size > 0 && jobKeys(job).some((k) => keys.has(k));

/**
 * Before applied jobs are removed (a profile deleted, an orphan clean-up): their keys kept on their owners so the jobs
 * still stay out of searches. Writes each owner once.
 */
export function rememberApplied(removed) {
  const { users } = getDb();
  const byUser = new Map();
  for (const m of removed) {
    if (!wasApplied(m) || !m.userId) continue;
    const list = byUser.get(m.userId) || [];
    list.push(...jobKeys(m.job));
    byUser.set(m.userId, list);
  }
  for (const [id, keys] of byUser) {
    const u = users.get(id);
    if (!u) continue;
    const fresh = new Set(keys);
    const kept = [...(u.appliedKeys || []).filter((k) => !fresh.has(k)), ...fresh];
    users.update(id, { appliedKeys: kept.slice(-MAX_APPLIED_KEYS) });
  }
}
