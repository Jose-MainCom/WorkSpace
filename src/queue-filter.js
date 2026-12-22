// Search, filter and sort a profile's apply queue (Review & apply). Used by both the queue list and its CSV
// export, so "Export CSV" downloads exactly the jobs on screen.
//
// Params (all optional, from the query string):
//   q        words that must all appear in the title, company, location, site, skills, snippet or note;
//            "-word" leaves out jobs that have it; "quoted phrases" stay together
//   platform job sites, comma-separated (indeed,ziprecruiter): the site of the job's link
//   work     work types, comma-separated (remote,hybrid,onsite)
//   minFit   resume fit at least this many % (jobs without a fit are left out when > 0)
//   salary   "listed" = salary shown; a number = pays at least that much a year (top of the range)
//   since    found in the last N days
//   posted   posted in the last N days (the job's own date; jobs without one are left out)
//   sort     best (the search's order: newest run first, best first within it) | found | posted | fit | salary | company

export const SORTS = ['best', 'found', 'posted', 'fit', 'salary', 'company'];

const siteOf = (m) => m.job?.platform || m.job?.source || '';
const skillsOf = (m) => m.job?.matchedSkills || m.job?.matched || [];
const list = (v) => String(v || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
const time = (iso) => Date.parse(iso || '') || 0;
const topPay = (j) => j.salaryMax ?? j.salaryMin ?? null;

/** "react -senior \"new york\"" -> { want: ['react', 'new york'], not: ['senior'] } */
export function parseQuery(q) {
  const want = [];
  const not = [];
  for (const [, neg, phrase, word] of String(q || '').toLowerCase().matchAll(/(-?)(?:"([^"]+)"|(\S+))/g)) {
    const t = (phrase ?? word).trim();
    if (!t || (t === '-' && !phrase)) continue;
    (neg ? not : want).push(t);
  }
  return { want, not };
}

const haystack = (m) => {
  const j = m.job || {};
  return [j.title, j.company, j.location, siteOf(m), j.workType, ...skillsOf(m), ...(j.tags || []), j.snippet, m.note]
    .filter(Boolean).join(' \n ').toLowerCase();
};

/** The queue items that pass the filters (order kept). */
export function filterMatches(items, params = {}, now = Date.now()) {
  const { want, not } = parseQuery(params.q);
  const sites = list(params.platform);
  const work = list(params.work);
  const minFit = Number(params.minFit) || 0;
  const salary = String(params.salary || '');
  const minPay = salary && salary !== 'listed' ? Number(salary) || 0 : 0;
  const days = Number(params.since) || 0;
  const cutoff = days > 0 ? now - days * 86400000 : 0;
  const postedDays = Number(params.posted) || 0;
  const postedCutoff = postedDays > 0 ? now - postedDays * 86400000 : 0;

  return items.filter((m) => {
    const j = m.job || {};
    if (sites.length && !sites.includes(siteOf(m).toLowerCase())) return false;
    if (work.length && !work.includes(String(j.workType || '').toLowerCase())) return false;
    if (minFit > 0 && !(j.fit >= minFit)) return false;
    if (salary === 'listed' && j.salaryMin == null && j.salaryMax == null) return false;
    if (minPay && !(topPay(j) >= minPay)) return false;
    if (cutoff && time(m.createdAt) < cutoff) return false;
    if (postedCutoff && !(time(j.postedAt) >= postedCutoff)) return false;
    if (want.length || not.length) {
      const h = haystack(m);
      if (!want.every((w) => h.includes(w)) || not.some((w) => h.includes(w))) return false;
    }
    return true;
  });
}

/** Sorted copy. "best" = the search's own order: newest run first, then its best-first rank. */
export function sortMatches(items, sort = 'best') {
  const best = (a, b) => (b.runAt || b.createdAt || '').localeCompare(a.runAt || a.createdAt || '') || (a.rank ?? 0) - (b.rank ?? 0);
  const by = {
    best,
    found: (a, b) => time(b.createdAt) - time(a.createdAt) || best(a, b),
    posted: (a, b) => time(b.job?.postedAt) - time(a.job?.postedAt) || best(a, b),
    fit: (a, b) => (b.job?.fit ?? -1) - (a.job?.fit ?? -1) || best(a, b),
    salary: (a, b) => (topPay(b.job || {}) ?? -1) - (topPay(a.job || {}) ?? -1) || best(a, b),
    company: (a, b) => String(a.job?.company || '~').localeCompare(String(b.job?.company || '~'), 'en', { sensitivity: 'base' }) || best(a, b),
  }[SORTS.includes(sort) ? sort : 'best'];
  return [...items].sort(by);
}

/** What the filter menus offer, counted over the whole stage: { platform: {indeed: 4}, workType: {...}, withFit, withSalary }. */
export function facets(items) {
  const out = { platform: {}, workType: {}, withFit: 0, withSalary: 0 };
  for (const m of items) {
    const site = siteOf(m);
    if (site) out.platform[site] = (out.platform[site] || 0) + 1;
    const w = m.job?.workType;
    if (w) out.workType[w] = (out.workType[w] || 0) + 1;
    if (m.job?.fit != null) out.withFit++;
    if (m.job?.salaryMin != null || m.job?.salaryMax != null) out.withSalary++;
  }
  return out;
}

/** Are any filters set (besides the sort)? */
export const hasFilters = (p = {}) => ['q', 'platform', 'work', 'minFit', 'salary', 'since', 'posted'].some((k) => String(p[k] ?? '').trim() !== '');
