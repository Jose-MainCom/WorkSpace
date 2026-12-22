// Google web search through a search API: job pages on LinkedIn, Indeed, ZipRecruiter, Dice, Built In
// and Wellfound, and company career boards (Greenhouse, Lever, Ashby, Workable) that Google has indexed.
//
// We never open those sites (their terms forbid scraping): we only list the links, titles and snippets
// the search API returns, and parse title / company / location from them. Company-board links also
// feed the job-site DB (discoverFromJobs), so later searches read those boards' full job lists for free.
//
// Every query costs one API credit, so this source runs only in wider and deep searches: a profile's
// "Search now" (deep), "Wider" / "Deep" on the search page, or autopilot runs of profiles that opt in.
//
// Wider: one query per site group (all skills OR'ed together), WEB_SEARCH_PAGES pages (default 2).
// Deep:  the same with WEB_SEARCH_DEEP_PAGES pages (default 3), then one query per skill on each job site
//        on its own (ZipRecruiter first, in the preferred-platform order), so each site's own top results for
//        every skill come back, not just the ten best for all of them together. Capped at WEB_SEARCH_MAX_QUERIES
//        queries (default 40; 15 with SerpApi, whose free plan is small). A query stops paging when a page
//        comes back short or brings no job link we didn't already have.
//
// Providers (the first one with a key is used; WEB_SEARCH_PROVIDER picks one). A customer's own key
// (Settings → Gmail & account, src/user-keys.js) comes before the server's keys for their searches.
//   brave   BRAVE_API_KEY    api.search.brave.com — about $5 of free credit a month (~1,000 queries)
//   serpapi SERPAPI_KEY      serpapi.com engine=google — shares the 250/month free plan with Google Jobs
//   apify   APIFY_TOKEN      Apify's Google Search Results Scraper actor (apify~google-search-scraper, through Apify's
//                            official API; 2026-12-22 user request "more LinkedIn job posts with the Apify API"): every
//                            planned query in ONE run (one per page count), billed per results page (from $1.80 per
//                            1,000 pages, Apify credit). LinkedIn queries read WEB_SEARCH_LINKEDIN_PAGES pages (5).
//                            Only Google's result titles/links/snippets. OFF unless APIFY_WEB_SEARCH=on (2026-12-22:
//                            the user runs only the two LinkedIn actors on Apify, key-apis.js); APIFY_SEARCH_MAX_PAGES
//                            (150) caps the pages of one search.
// Google's own Custom Search JSON API is closed to new users and shuts down on 2027-01-01.

import { getJson, sleep } from './http.js';
import { detectWorkType, parseSalary, relativeDate, decodeEntities } from '../normalize.js';
import { KEYS, apiKey, isOwnKey, usage } from './keys.js';
import { excludeWordsQuery, blockedSites, sitePatternBlocked } from '../blocked-sites.js';

// Site groups: one query each (per page). WEB_SEARCH_SITES picks which, e.g. "linkedin,indeed".
export const SITE_GROUPS = {
  linkedin: ['linkedin.com/jobs/view'],
  indeed: ['indeed.com/viewjob'],
  ziprecruiter: ['ziprecruiter.com/c', 'ziprecruiter.com/jobs'],
  boards: ['boards.greenhouse.io', 'job-boards.greenhouse.io', 'jobs.lever.co', 'jobs.ashbyhq.com', 'apply.workable.com'],
  more: ['dice.com/job-detail', 'builtin.com/job', 'wellfound.com/jobs'],
};

const RECENCY = (days) => (!days ? 'm' : days <= 1 ? 'd' : days <= 7 ? 'w' : days <= 31 ? 'm' : 'y');
// Google lists a job page a day or two after it is posted (LinkedIn's especially): a 24-hour search for "past 24
// hours" found almost nothing (2026-12-22). Web searches look back WEB_SEARCH_LAG_DAYS (2) days more than the search's
// window; filterJobs still drops jobs whose snippet dates them ("3 days ago") older than the window.
const lagDays = () => Math.min(Math.max(Number(process.env.WEB_SEARCH_LAG_DAYS ?? 2) || 0, 0), 14);
/** The search engines' date window for a search's `days`: { n (days, 0 = a month), letter (d|w|m|y), qdr ('d3', 'm'…), brave }. */
export function googleWindow(days, now = Date.now()) {
  const n = days ? Math.round(days) + lagDays() : 0;
  const ymd = (t) => new Date(t).toISOString().slice(0, 10);
  return {
    n,
    letter: RECENCY(n),
    qdr: n && n <= 60 ? `d${n}` : RECENCY(n),
    brave: n ? `${ymd(now - n * 86400_000)}to${ymd(now)}` : BRAVE_FRESHNESS.m,
  };
}
const BRAVE_FRESHNESS = { d: 'pd', w: 'pw', m: 'pm', y: 'py' };

const PROVIDERS = {
  brave: {
    key: 'BRAVE_API_KEY',
    async search(q, { country, page, recency, key, http }) {
      const qs = new URLSearchParams({
        q, count: '20', offset: String(page), search_lang: 'en', freshness: recency.brave,
        country: country ? country.toUpperCase() : 'ALL',
      });
      const d = await getJson(`https://api.search.brave.com/res/v1/web/search?${qs}`, {
        headers: { 'X-Subscription-Token': key },
        timeoutMs: 20000,
        ...http,
      });
      return (d.web?.results || []).map((r) => ({
        title: r.title, link: r.url, snippet: String(r.description || '').replace(/<[^>]+>/g, ''), date: r.age || r.page_age,
      }));
    },
  },
  serpapi: {
    key: 'SERPAPI_KEY',
    async search(q, { country, page, recency, key, http }) {
      const qs = new URLSearchParams({
        engine: 'google', q, hl: 'en', num: '10', start: String(page * 10), tbs: `qdr:${recency.qdr}`, api_key: key,
      });
      if (country) qs.set('gl', country);
      const d = await getJson(`https://serpapi.com/search.json?${qs}`, { timeoutMs: 30000, ...http });
      return (d.organic_results || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, date: r.date }));
    },
  },
  apify: { key: 'APIFY_TOKEN', batch: true }, // apifySearch below: all queries in one actor run
};

export const APIFY_SEARCH_ACTOR = 'apify~google-search-scraper';
const ORDER = ['brave', 'serpapi', 'apify'];
// Apify's Google search actor only when asked for (APIFY_WEB_SEARCH=on): the user runs only the two LinkedIn actors
// on Apify (2026-12-22), which bring LinkedIn jobs directly (key-apis.js)
const usable = (p) => p !== 'apify' || /^(on|1|true|yes)$/i.test(String(process.env.APIFY_WEB_SEARCH || ''));

/** The search API a search uses: the customer's own key first, else the server's (WEB_SEARCH_PROVIDER, or the first with a key). */
export function webProvider(opts) {
  const own = ORDER.find((p) => usable(p) && opts?.[KEYS]?.[PROVIDERS[p].key]);
  if (own) return own;
  const want = String(process.env.WEB_SEARCH_PROVIDER || '').toLowerCase();
  if (want && PROVIDERS[want] && usable(want) && process.env[PROVIDERS[want].key]) return want;
  return ORDER.find((p) => usable(p) && process.env[PROVIDERS[p].key]) || null;
}

const normQ = (q) => String(q || '').toLowerCase().replace(/\s+/g, ' ').trim();
/**
 * Apify's Google Search Results Scraper: the planned queries in one run per page count (input `queries` = one per line,
 * `maxPagesPerQuery`, `quickDateRange` qdr value; output = one record per results page: searchQuery.term +
 * organicResults [{title, url, description}]). Returns { results: [{ title, link, snippet, group }], pages, errors }.
 */
export async function apifySearch(tasks, { country, recency, key, http, maxPages }) {
  const { apifyActor } = await import('./key-apis.js'); // loaded late: a static import makes a module cycle
  const { actor, error } = apifyActor(process.env.APIFY_SEARCH_ACTOR || APIFY_SEARCH_ACTOR);
  if (error) throw new Error(error);
  const take = [];
  let pages = 0;
  for (const t of tasks) {
    if (pages + t.pages > maxPages) continue;
    pages += t.pages;
    take.push(t);
  }
  const groupOf = new Map(take.map((t) => [normQ(t.sent), t.group]));
  const byPages = new Map();
  for (const t of take) byPages.set(t.pages, [...(byPages.get(t.pages) || []), t]);
  // on Vercel a function ends after 60 s: a longer run would be billed and its answer lost
  const secs = process.env.VERCEL ? 45 : 150;
  const qs = new URLSearchParams({ timeout: String(secs), clean: 'true' });
  const runs = await Promise.allSettled([...byPages].map(([n, list]) => {
    const input = { queries: list.map((t) => t.sent).join('\n'), maxPagesPerQuery: n, languageCode: 'en', mobileResults: false, quickDateRange: /\d/.test(recency.qdr) ? recency.qdr : `${recency.qdr}1` };
    if (country) input.countryCode = country.toLowerCase();
    return getJson(`https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?${qs}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      timeoutMs: (secs + 10) * 1000,
      retries: 0, // a rerun is billed again
      ...http,
    });
  }));
  const results = [];
  const errors = [];
  for (const r of runs) {
    if (r.status === 'rejected') { errors.push(r.reason?.message || String(r.reason)); continue; }
    const recs = Array.isArray(r.value) ? r.value : r.value?.items || [];
    for (const rec of recs) {
      const group = groupOf.get(normQ(rec?.searchQuery?.term)) || '';
      for (const o of rec?.organicResults || []) {
        if (o?.url) results.push({ title: o.title || '', link: o.url, snippet: o.description || '', date: o.date, group });
      }
    }
  }
  return { results, pages, queries: take.length, skipped: tasks.length - take.length, errors, actor, records: runs.reduce((n, r) => n + (r.status === 'fulfilled' && Array.isArray(r.value) ? r.value.length : 0), 0) };
}

// "Go", "C", "R", "Next" alone match far too much: search for "go developer" instead.
const VAGUE = new Set(['go', 'c', 'r', 'next', 'rest', 'swift', 'express', 'spring', 'rails', 'ai']);
// Google drops punctuation, so ".net" would search for the word "net" (network, net pay…). These skills
// are searched as the phrases job titles use; Google does keep "C#" and "C++" as words.
const PHRASES = {
  '.net': ['.NET developer', '.NET engineer', 'ASP.NET', 'dotnet'],
  dotnet: ['.NET developer', '.NET engineer', 'ASP.NET', 'dotnet'],
  'asp.net': ['ASP.NET'],
  '.net core': ['.NET Core', 'ASP.NET Core'],
  'c#': ['C# developer', 'C# engineer'],
  csharp: ['C# developer', 'C# engineer'],
  'c++': ['C++ developer', 'C++ engineer'],
  'f#': ['F# developer'],
  'vb.net': ['VB.NET'],
};
/** The quoted phrases one skill is searched with. */
export function termPhrases(t) {
  const s = String(t).trim().replace(/"/g, '');
  const k = s.toLowerCase();
  if (PHRASES[k]) return PHRASES[k].map((x) => `"${x}"`);
  return [VAGUE.has(k) || s.length <= 2 ? `"${s} developer"` : `"${s}"`];
}
// job titles are searched as written, each as one phrase (at most 8: Google reads about 32 words)
const titlePhrases = (opts) => [...new Set(opts.titles.map((t) => `"${t.replace(/"/g, '').trim()}"`))].slice(0, 8);
const orList = (phrases) => (phrases.length > 1 ? `(${phrases.join(' OR ')})` : phrases[0]);
const term = (t) => orList(termPhrases(t));

/** A group's sites, without the ones blocked for this search. */
const sitesOf = (group, opts = {}) => {
  const list = opts.blockSites?.length ? blockedSites(process.env, opts.blockSites) : [];
  return SITE_GROUPS[group].filter((site) => !sitePatternBlocked(site, list));
};
/** The groups searched (WEB_SEARCH_SITES), minus those whose every site is blocked (Settings → Blocked job sites). */
const siteGroups = (opts = {}) => String(process.env.WEB_SEARCH_SITES || Object.keys(SITE_GROUPS).join(','))
  .split(',').map((g) => g.trim()).filter((g) => SITE_GROUPS[g] && sitesOf(g, opts).length);
const remoteWord = (opts) => (opts.workTypes?.length === 1 && opts.workTypes[0] === 'remote' ? ' remote' : '');
const siteExpr = (sites) => (sites.length > 1 ? `(${sites.map((x) => `site:${x}`).join(' OR ')})` : `site:${sites[0]}`);

/** The queries a wider search sends: one per site group (all skills OR'ed), each read for a few pages. */
export function buildQueries(opts) {
  // up to 4 skills, and at most 8 phrases in all (Google reads about 32 words of a query)
  const what = orList(opts.titles?.length ? titlePhrases(opts) : [...new Set(opts.stack.slice(0, 4).flatMap(termPhrases))].slice(0, 8));
  return siteGroups(opts).map((group) => ({ group, q: `${siteExpr(sitesOf(group, opts))} ${what}${remoteWord(opts)}` }));
}

// Job sites searched one by one in a deep search, best first; the user's preferred platforms go first.
const DEEP_SITES = ['ziprecruiter', 'indeed', 'linkedin'];

/**
 * Every query a search sends, in the order they run (a budget cuts from the end): [{ group, q, pages }].
 * Wider: buildQueries. Deep: those (more pages), then one query per skill × job site, round-robin over the
 * skills so a budget cut still leaves every skill searched on the most wanted sites.
 */
export function planQueries(opts, { deep = Boolean(opts.deep), pages = 2, deepPages = 3 } = {}) {
  const base = buildQueries(opts).map((x) => ({ ...x, pages: deep ? deepPages : pages }));
  if (!deep) return base;
  const groups = siteGroups(opts);
  const order = [...new Set([...(opts.platforms || []).filter((p) => DEEP_SITES.includes(p)), ...DEEP_SITES])]
    .filter((g) => groups.includes(g));
  const terms = opts.titles?.length ? titlePhrases(opts).slice(0, 6) : [...new Set(opts.stack.slice(0, 6).map(term))];
  const extra = [];
  // 1) each skill on each preferred job site, each of that site's link types on its own (ZipRecruiter has two)
  for (const t of terms) {
    for (const g of order) for (const site of sitesOf(g, opts)) extra.push({ group: g, q: `site:${site} ${t}${remoteWord(opts)}`, pages: 2 });
  }
  // 2) each skill on the company boards and the other job sites (only when there are several skills:
  //    with one skill the wider queries above already asked exactly this)
  if (terms.length > 1) {
    for (const t of terms) {
      for (const g of groups.filter((x) => !DEEP_SITES.includes(x))) extra.push({ group: g, q: `${siteExpr(sitesOf(g, opts))} ${t}${remoteWord(opts)}`, pages: 2 });
    }
  }
  const seen = new Set(base.map((x) => x.q));
  return [...base, ...extra.filter((x) => !seen.has(x.q) && seen.add(x.q))];
}

/** How many queries one search may send. */
export function queryBudget(opts, provider = webProvider(opts)) {
  const set = Number(process.env.WEB_SEARCH_MAX_QUERIES);
  const dflt = opts.deep ? (provider === 'serpapi' ? 15 : 40) : 25;
  return Math.min(Math.max(Number.isFinite(set) && set > 0 ? set : dflt, 1), 200);
}

// ---------------------------------------------------------------- results -> jobs

const words = (slug) => decodeURIComponent(slug).replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s) => s.replace(/\b[a-z]/g, (c) => c.toUpperCase());

/** Is this link one job's page (not a search page or a company page)? Returns the site, or null. */
export function jobPageSite(link) {
  let u;
  try { u = new URL(link); } catch { return null; }
  const h = u.hostname.replace(/^www\./, '').toLowerCase();
  const p = u.pathname;
  if (h.endsWith('linkedin.com') && /^\/jobs\/view\/[^/]+/.test(p)) return 'linkedin';
  if (h.endsWith('indeed.com') && /^\/(viewjob|rc\/clk)/.test(p) && u.searchParams.get('jk')) return 'indeed';
  if (h.endsWith('ziprecruiter.com') && (/^\/c\/[^/]+\/Job\/[^/]+/.test(p) || /^\/(ojob|jobs)\/[^/]+\/[^/]+/.test(p))) return 'ziprecruiter';
  if (/(^|\.)greenhouse\.io$/.test(h) && /^\/[^/]+\/jobs\/\d+/.test(p)) return 'greenhouse';
  if (h === 'jobs.lever.co' && /^\/[^/]+\/[0-9a-f-]{20,}/i.test(p)) return 'lever';
  if (h === 'jobs.ashbyhq.com' && /^\/[^/]+\/[0-9a-f-]{20,}/i.test(p)) return 'ashby';
  if (h === 'apply.workable.com' && /^\/[^/]+\/j\/[A-Z0-9]+/i.test(p)) return 'workable';
  if (h.endsWith('dice.com') && /^\/job-detail\/./.test(p)) return 'dice';
  if (h.endsWith('builtin.com') && /^\/job\/[^/]+\/\d+/.test(p)) return 'builtin';
  if (h.endsWith('wellfound.com') && /^\/jobs\/\d+/.test(p)) return 'wellfound';
  return null;
}

/** The job's link without tracking parameters (Indeed keeps only jk; LinkedIn only the path). */
export function cleanJobUrl(link) {
  const u = new URL(link);
  if (u.hostname.endsWith('indeed.com')) return `https://www.indeed.com/viewjob?jk=${encodeURIComponent(u.searchParams.get('jk'))}`;
  if (u.hostname.endsWith('linkedin.com')) return `https://www.linkedin.com${u.pathname.replace(/\/$/, '')}`;
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|gh_src|source|ref|trk|refId|trackingId)/i.test(k)) u.searchParams.delete(k);
  u.hash = '';
  return u.toString();
}

const SITE_SUFFIX = /\s*(?:[|\-–—·]\s*)?(?:LinkedIn|Indeed(?:\.com)?|ZipRecruiter|Dice(?:\.com)?|Built ?In(?: [A-Z][A-Za-z ]+)?|Wellfound(?: \(formerly AngelList Talent\))?|Greenhouse|Lever|Ashby|Workable)\s*$/i;

const looksLikePlace = (s) => /^[A-Z][\w .'-]*, ?[A-Z]{2}\b|^(remote|hybrid|on-?site|anywhere|united states|usa)\b/i.test(s || '');

/** title / company / location from a search result's title and link. */
export function parseResult({ title = '', link = '', snippet = '' }) {
  const site = jobPageSite(link);
  if (!site) return null;
  const u = new URL(link);
  const seg = u.pathname.split('/').filter(Boolean);
  let t = decodeEntities(title).replace(/\s*\.\.\.$|…$/, '').trim();
  for (let i = 0; i < 2; i++) t = t.replace(SITE_SUFFIX, '').trim();
  let job = '';
  let company = '';
  let location = '';
  let m;

  if ((m = t.match(/^(.+?) hiring (.+?)(?: (?:in|at) (.+))?$/i))) [, company, job, location = ''] = m; // LinkedIn, ZipRecruiter
  else if ((m = t.match(/^(.+?) Job in (.+?) at (.+)$/))) [, job, location, company] = m; // ZipRecruiter
  else if ((m = t.match(/^Job Application for (.+?) at (.+)$/i))) [, job, company] = m; // Greenhouse
  else if (site === 'lever' && (m = t.match(/^(.+?) [-–] (.+)$/))) [, company, job] = m; // Lever: "Company - Title"
  else if ((m = t.match(/^(.+?) @ (.+)$/))) [, job, company] = m; // Ashby
  else if ((m = t.match(/^(.+?) at (.+?)(?: [•·] (.+))?$/))) [, job, company, location = ''] = m; // Wellfound
  else {
    const parts = t.split(/ [-–|] /).map((s) => s.trim()).filter(Boolean);
    [job = t, company = '', location = ''] = parts; // Indeed, Dice, Built In, Workable: "Title - Company - Place"
    if (looksLikePlace(company) && !location) [company, location] = ['', company]; // "Title - Austin, TX"
  }

  // The link often says it better than the title.
  if (site === 'ziprecruiter' && seg[0] === 'c' && seg[2] === 'Job') {
    company ||= words(seg[1]);
    job = job || words(seg[3]);
    const loc = seg[4]?.match(/^-in-(.+)$/);
    if (loc) location ||= words(loc[1]).replace(/,(?=\S)/g, ', ');
  }
  if (site === 'linkedin' && !company) {
    const slug = seg[2]?.replace(/-\d+$/, '') || '';
    const at = slug.lastIndexOf('-at-');
    if (at > 0) company = titleCase(words(slug.slice(at + 4)));
  }
  if (['greenhouse', 'lever', 'ashby', 'workable'].includes(site) && !company) company = titleCase(words(seg[0]));

  if (!location) {
    // "... in Austin, TX" / "Location: Remote" in the snippet
    location = snippet.match(/\b(?:Location|Based in)\s*:?\s*([A-Z][\w .'-]+(?:, ?[A-Z]{2,}[\w ]*)?)/)?.[1]
      || snippet.match(/^(?:Fully )?(Remote|Hybrid|On-?site)(?: \(([^)]{2,30})\))?(?=[\s.,;:-]|$)/i)?.[0].replace(/^Fully /i, '') // "Remote (US). ..."
      || '';
  }
  job = job.replace(/\s+/g, ' ').trim();
  if (!job || job.length > 140) return null;
  return { site, title: job, company: company.trim(), location: location.trim(), url: cleanJobUrl(link) };
}

export const websearch = {
  name: 'websearch',
  byKeyword: true,
  needsKey: true,
  wideOnly: true,
  enabled: (opts) => Boolean(webProvider(opts)),
  keyHint: 'BRAVE_API_KEY, SERPAPI_KEY or APIFY_TOKEN',
  cacheKey: (o) => `${o.deep ? 'deep' : 'wide'}|${o.days || ''}|${o.workTypes?.join(',') || ''}|${(o.platforms || []).join(',')}`
    + `|${process.env.WEB_SEARCH_SITES || ''}|${process.env.WEB_SEARCH_MAX_QUERIES || ''}|${[...(o.blockSites || [])].sort().join(',')}|${webProvider(o) || ''}`,
  async fetch(opts) {
    const provider = webProvider(opts);
    const api = PROVIDERS[provider];
    const key = apiKey(opts, api.key);
    const own = isOwnKey(opts, api.key);
    const http = usage(opts, api.key);
    const clampPages = (v, d) => Math.min(Math.max(Number(v) || d, 1), 5);
    const tasks = planQueries(opts, {
      pages: clampPages(process.env.WEB_SEARCH_PAGES, 2),
      deepPages: clampPages(process.env.WEB_SEARCH_DEEP_PAGES, 3),
    });
    const budget = queryBudget(opts, provider);
    const recency = googleWindow(opts.days);
    const country = opts.country || '';
    const sent = (t) => (t.group === 'linkedin' ? t.q + excludeWordsQuery() : t.q);

    if (api.batch) {
      // Apify: everything in one run; LinkedIn's queries read deeper (results pages are cheap there)
      const liPages = clampPages(process.env.WEB_SEARCH_LINKEDIN_PAGES, 5);
      const maxPages = Math.min(Math.max(Number(process.env.APIFY_SEARCH_MAX_PAGES) || 150, 1), 500);
      const plan = tasks.slice(0, budget).map((t) => ({ ...t, sent: sent(t), pages: t.group === 'linkedin' ? Math.max(t.pages, liPages) : t.pages }));
      const r = await apifySearch(plan, { country, recency, key, http, maxPages });
      const items = [];
      const seen = new Set();
      for (const x of r.results) {
        if (!jobPageSite(x.link)) continue;
        const k = cleanJobUrl(x.link);
        if (seen.has(k)) continue;
        seen.add(k);
        items.push({ ...x, group: x.group || jobPageSite(x.link) });
      }
      console.log(`[websearch] Apify ${r.actor}: ${r.queries} queries, ${r.pages} pages asked, ${r.records} pages back, ${r.results.length} results, `
        + `${items.length} job pages (${items.filter((x) => jobPageSite(x.link) === 'linkedin').length} LinkedIn), window ${recency.qdr}${r.errors.length ? `; errors: ${r.errors.join(' | ')}` : ''}`);
      if (!items.length && r.errors.length) throw new Error(r.errors[0]);
      const li = items.filter((x) => jobPageSite(x.link) === 'linkedin').length;
      const note = `${r.queries} Google ${r.queries === 1 ? 'query' : 'queries'} (${r.pages} result pages, last ${recency.n || 30} days) via Apify${own ? ' (your token)' : ''}${opts.deep ? ' (deep)' : ''}`
        + `: ${r.results.length} results, ${items.length} job pages, ${li} LinkedIn`
        + (tasks.length > r.queries ? `, ${tasks.length - r.queries} more skipped at the limit` : '')
        + (r.errors.length ? `; ${r.errors.length} run${r.errors.length === 1 ? '' : 's'} failed (${r.errors[0]})` : '');
      return { items, note };
    }

    const items = [];
    const seen = new Set();
    const errors = [];
    let queries = 0;
    let next = 0;
    // A few queries at a time, in plan order; a query's pages one after another. It stops paging when a
    // page comes back short or adds no job link we didn't have, and nothing new starts past the budget.
    const runQuery = async ({ group, q, pages }) => {
      for (let page = 0; page < pages && queries < budget; page++) {
        let res;
        queries++;
        try {
          res = await api.search(sent({ group, q }), { country, page, recency, key, http });
        } catch (e) {
          errors.push(`${group}: ${e.message}`);
          return;
        }
        let fresh = 0;
        for (const r of res) {
          if (!jobPageSite(r.link)) continue;
          const key = cleanJobUrl(r.link);
          if (seen.has(key)) continue;
          seen.add(key);
          fresh++;
          items.push({ ...r, group });
        }
        if (res.length < 8 || !fresh) return;
        await sleep(250);
      }
    };
    const worker = async () => {
      while (next < tasks.length && queries < budget) await runQuery(tasks[next++]);
    };
    await Promise.all(Array.from({ length: opts.deep ? 4 : 3 }, worker));

    if (!items.length && errors.length) throw new Error(errors[0]);
    const note = `${queries} Google ${queries === 1 ? 'query' : 'queries'} via ${provider}${own ? ' (your key)' : ''}${opts.deep ? ' (deep)' : ''}`
      + (next < tasks.length ? `, ${tasks.length - next} more skipped at the ${budget}-query limit` : '')
      + (errors.length ? `; ${errors.length} failed (${errors[0]})` : '');
    return { items, note };
  },
  map(r) {
    const p = parseResult(r);
    if (!p) throw new Error('not a job page'); // skipped by fetchAllDetailed
    const snippet = decodeEntities(r.snippet || '');
    // Only the money part of the snippet ("$120K - $150K a year"), not "5+ years" and the like.
    const money = snippet.match(/[$£€]\s?\d[\d,.]*\s*[kK]?(?:\s*(?:-|–|to)\s*[$£€]?\s?\d[\d,.]*\s*[kK]?)?(?:\s*(?:\/\s*|per |an? )(?:hour|hr|year|yr|month|mo)\b)?/);
    const pay = money ? parseSalary(money[0]) : { min: null, max: null };
    let postedAt = relativeDate(r.date);
    if (!postedAt && r.date && !Number.isNaN(Date.parse(r.date))) postedAt = new Date(Date.parse(r.date)).toISOString();
    return {
      source: 'websearch',
      id: `websearch:${p.url}`,
      title: p.title,
      company: p.company,
      url: p.url,
      location: p.location,
      workType: detectWorkType({ title: p.title, location: p.location, description: snippet }),
      tags: [],
      salaryMin: pay.min ?? null,
      salaryMax: pay.max ?? null,
      salaryText: '',
      postedAt,
      description: snippet,
    };
  },
};
