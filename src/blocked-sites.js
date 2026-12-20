// Job sites the service never collects from. Jobgether reposts other companies' jobs (on LinkedIn too, as the
// "company") and sends applicants through its own site, so its copies are dropped everywhere: search results,
// Gmail alerts, Google web results, and jobs already in the queue (hidden from New / Saved).
//
// BLOCKED_SITES (env, comma-separated domains) adds more; the defaults always apply.
// Each customer can block more sites for their own searches (Settings → Blocked job sites, `user.blockedSites`):
// their links are dropped (a job with no other link is dropped), sources and Google web-search groups on those sites
// aren't searched at all, and queued jobs from them are hidden from New / Saved.

const DEFAULT_BLOCKED = ['jobgether.com'];

// Job sites by name, so "LinkedIn" or "dice" can be typed as well as a domain.
export const KNOWN_SITES = {
  linkedin: 'linkedin.com', indeed: 'indeed.com', ziprecruiter: 'ziprecruiter.com', glassdoor: 'glassdoor.com',
  jobright: 'jobright.ai', lensa: 'lensa.com', dice: 'dice.com', himalayas: 'himalayas.app', remotive: 'remotive.com',
  remoteok: 'remoteok.com', arbeitnow: 'arbeitnow.com', jobicy: 'jobicy.com', themuse: 'themuse.com', adzuna: 'adzuna.com',
  builtin: 'builtin.com', wellfound: 'wellfound.com', simplyhired: 'simplyhired.com', monster: 'monster.com',
  careerbuilder: 'careerbuilder.com', talent: 'talent.com', jooble: 'jooble.org', jobgether: 'jobgether.com',
  usajobs: 'usajobs.gov', findwork: 'findwork.dev',
};
// The site each job source reads (skipped when it is blocked). JSearch / SerpApi / web search gather many sites:
// those run, and only the blocked sites' links are dropped.
export const SOURCE_SITES = {
  remotive: 'remotive.com', remoteok: 'remoteok.com', arbeitnow: 'arbeitnow.com', himalayas: 'himalayas.app',
  jobicy: 'jobicy.com', themuse: 'themuse.com', adzuna: 'adzuna.com', ziprecruiter: 'ziprecruiter.com',
  usajobs: 'usajobs.gov', jooble: 'jooble.org', findwork: 'findwork.dev',
};
export const MAX_BLOCKED = 50;

/** "LinkedIn", "https://www.dice.com/jobs/x", "jobright.ai" -> the site's domain ('' when it isn't one). */
export function siteDomain(input) {
  const s = String(input || '').trim().toLowerCase();
  const name = s.replace(/[^a-z0-9]/g, '');
  if (KNOWN_SITES[name] && !s.includes('.')) return KNOWN_SITES[name];
  const d = s.replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').replace(/[/?#:].*$/, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/.test(d) ? d : '';
}

/** A customer's list as typed (a string with commas / new lines, or an array) -> { sites: [domain], bad: [text] }. */
export function cleanBlockedSites(input) {
  const items = (Array.isArray(input) ? input : String(input || '').split(/[\n,;]+/)).map((x) => String(x).trim()).filter(Boolean);
  const sites = [];
  const bad = [];
  for (const x of items) {
    const d = siteDomain(x);
    if (!d) bad.push(x.slice(0, 60)); else if (!sites.includes(d)) sites.push(d);
  }
  return { sites: sites.slice(0, MAX_BLOCKED), bad };
}

const fromEnv = (env) => String(env.BLOCKED_SITES || '').split(',').map(siteDomain).filter(Boolean);
/** Blocked for everyone (the defaults + BLOCKED_SITES): their reposts are recognized by name too. */
const everyone = (env = process.env) => [...new Set([...DEFAULT_BLOCKED, ...fromEnv(env)])];

/** The sites blocked for a search: everyone's, plus `extra` (a customer's own list). */
export function blockedSites(env = process.env, extra = []) {
  return [...new Set([...everyone(env), ...(Array.isArray(extra) ? extra : []).map(siteDomain).filter(Boolean)])];
}

/** Search options with the customer's own blocked sites added (`blockSites`). */
export function withUserBlocks(opts, user) {
  const own = Array.isArray(user?.blockedSites) ? user.blockedSites : [];
  if (!own.length) return opts;
  return { ...opts, blockSites: [...new Set([...(opts.blockSites || []), ...own])] };
}

/** "indeed.com/viewjob" or "jobs.lever.co" (a site: pattern) on a blocked site? */
export function sitePatternBlocked(pattern, list) {
  const host = String(pattern).toLowerCase().replace(/\/.*$/, '');
  return list.some((d) => host === d || host.endsWith(`.${d}`));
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

/**
 * Is this job posted by a blocked site (as the company, the source / publisher, or "posted by Jobgether")? Only for
 * the sites blocked for everyone (reposters); a customer's own list goes by links, and by a company named exactly
 * like the site.
 */
function postedByBlocked(job, list) {
  const company = squash(job.company);
  const all = everyone();
  const own = list.filter((d) => !all.includes(d)).map(nameOf).filter((n) => n.length >= 4);
  if (own.some((n) => company === n || company === `${n}com`)) return true;
  const names = list.filter((d) => all.includes(d)).map(nameOf).filter((n) => n.length >= 4);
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
    // another link of the job, else the company's own posting (found later for a queued job)
    url = (Array.isArray(links) ? links[0]?.url : '') || (job.companyUrl && !isBlockedUrl(job.companyUrl, list) ? job.companyUrl : '');
    if (!url) return null;
  }
  return url === job.url && links === job.links ? job : { ...job, url, ...(links !== undefined && { links }) };
}

/** A job (or a queued match's job) that comes from a blocked site. */
export const isBlockedJob = (job, list = blockedSites()) => withoutBlocked(job, list) === null
  || isBlockedUrl(job?.companyUrl, list);

/** A queued match hidden from New / Saved: its job is from a blocked site. */
export const hiddenMatch = (m, list = blockedSites()) => ['new', 'saved'].includes(m.status)
  && isBlockedJob({ ...m.job, description: m.description || '' }, list);

/** " -jobgether" for Google queries on LinkedIn, where Jobgether posts as the company ("Jobgether hiring …"). */
export const excludeWordsQuery = (list = blockedSites()) => list.map((d) => ` -${nameOf(d)}`).join('');

/** "Jobgether" for JSearch's exclude_job_publishers. */
export const blockedPublishers = (list = blockedSites()) => list.map((d) => nameOf(d).replace(/^./, (c) => c.toUpperCase())).join(',');
