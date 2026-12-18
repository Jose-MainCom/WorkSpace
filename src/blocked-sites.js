// Job sites the service never collects from. Jobgether reposts other companies' jobs (on LinkedIn too, as the
// "company") and sends applicants through its own site, so its copies are dropped everywhere: search results,
// Gmail alerts, Google web results, and jobs already in the queue (hidden from New / Saved).
//
// BLOCKED_SITES (env, comma-separated domains) adds more; the defaults always apply.

const DEFAULT_BLOCKED = ['jobgether.com'];

export function blockedSites(env = process.env) {
  const extra = String(env.BLOCKED_SITES || '').split(',').map((s) => s.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, ''));
  return [...new Set([...DEFAULT_BLOCKED, ...extra.filter((d) => /^[a-z0-9.-]+\.[a-z]{2,}$/.test(d))])];
}

// "jobgether.com" -> "jobgether": how the site shows up as a company or publisher name
const nameOf = (domain) => domain.split('.').slice(-2, -1)[0] || domain;
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Is this link on a blocked site? */
export function isBlockedUrl(u, list = blockedSites()) {
  let host;
  try { host = new URL(u).hostname.toLowerCase(); } catch { return false; }
  return list.some((d) => host === d || host.endsWith(`.${d}`));
}

/** Is this job posted by a blocked site (as the company, the source / publisher, or "posted by Jobgether")? */
function postedByBlocked(job, list) {
  const names = list.map(nameOf).filter((n) => n.length >= 4);
  const company = squash(job.company);
  const by = [job.source, job.platform, job.publisher, job.via].map((x) => squash(x).replace(/^via/, ''));
  if (names.some((n) => company.startsWith(n) || by.includes(n))) return true;
  const text = `${job.description || ''} ${job.snippet || ''}`;
  return names.some((n) => new RegExp(`\\b(posted|shared|listed|published)\\s+(by|via|through|on)\\s+${n}\\b`, 'i').test(text)
    || new RegExp(`\\b${n}\\.com\\b`, 'i').test(text));
}

/**
 * The job without its links on blocked sites, or null when the job itself is from a blocked site (posted by it,
 * or with no link left elsewhere).
 */
export function withoutBlocked(job, list = blockedSites()) {
  if (!job || postedByBlocked(job, list)) return null;
  const names = list.map(nameOf);
  const links = Array.isArray(job.links)
    ? job.links.filter((l) => !isBlockedUrl(l?.url, list) && !names.includes(squash(l?.via).replace(/^via/, '')))
    : job.links;
  let { url } = job;
  if (isBlockedUrl(url, list)) {
    url = Array.isArray(links) ? links[0]?.url : '';
    if (!url) return null;
  }
  return url === job.url && links === job.links ? job : { ...job, url, ...(links !== undefined && { links }) };
}

/** A job (or a queued match's job) that comes from a blocked site. */
export const isBlockedJob = (job, list = blockedSites()) => withoutBlocked(job, list) === null
  || isBlockedUrl(job?.url, list) || isBlockedUrl(job?.companyUrl, list);

/** A queued match hidden from New / Saved: its job is from a blocked site. */
export const hiddenMatch = (m, list = blockedSites()) => ['new', 'saved'].includes(m.status)
  && isBlockedJob({ ...m.job, description: m.description || '' }, list);

/** " -jobgether" for Google queries on LinkedIn, where Jobgether posts as the company ("Jobgether hiring …"). */
export const excludeWordsQuery = (list = blockedSites()) => list.map((d) => ` -${nameOf(d)}`).join('');

/** "Jobgether" for JSearch's exclude_job_publishers. */
export const blockedPublishers = (list = blockedSites()) => list.map((d) => nameOf(d).replace(/^./, (c) => c.toUpperCase())).join(',');
