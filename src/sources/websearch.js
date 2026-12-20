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
//   serper  SERPER_API_KEY   google.serper.dev — 2,500 free queries, then about $1 per 1,000
//   brave   BRAVE_API_KEY    api.search.brave.com — about $5 of free credit a month (~1,000 queries)
//   serpapi SERPAPI_KEY      serpapi.com engine=google — shares the 250/month free plan with Google Jobs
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
const BRAVE_FRESHNESS = { d: 'pd', w: 'pw', m: 'pm', y: 'py' };

const PROVIDERS = {
  serper: {
    key: 'SERPER_API_KEY',
    async search(q, { country, page, recency, key, http }) {
      const body = { q, hl: 'en', num: 10, page: page + 1, tbs: `qdr:${recency}` };
      if (country) body.gl = country;
      const d = await getJson('https://google.serper.dev/search', {
        method: 'POST',
        headers: { 'X-API-KEY': key, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        timeoutMs: 20000,
        ...http,
      });
      return (d.organic || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, date: r.date }));
    },
  },
  brave: {
    key: 'BRAVE_API_KEY',
    async search(q, { country, page, recency, key, http }) {
      const qs = new URLSearchParams({
        q, count: '20', offset: String(page), search_lang: 'en', freshness: BRAVE_FRESHNESS[recency],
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
        engine: 'google', q, hl: 'en', num: '10', start: String(page * 10), tbs: `qdr:${recency}`, api_key: key,
      });
      if (country) qs.set('gl', country);
      const d = await getJson(`https://serpapi.com/search.json?${qs}`, { timeoutMs: 30000, ...http });
      return (d.organic_results || []).map((r) => ({ title: r.title, link: r.link, snippet: r.snippet, date: r.date }));
    },
  },
};

/** The search API a search uses: the customer's own key first, else the server's (WEB_SEARCH_PROVIDER, or the first with a key). */
export function webProvider(opts) {
  const own = ['serper', 'brave', 'serpapi'].find((p) => opts?.[KEYS]?.[PROVIDERS[p].key]);
  if (own) return own;
  const want = String(process.env.WEB_SEARCH_PROVIDER || '').toLowerCase();
  if (want && PROVIDERS[want] && process.env[PROVIDERS[want].key]) return want;
  return ['serper', 'brave', 'serpapi'].find((p) => process.env[PROVIDERS[p].key]) || null;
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
  const what = orList([...new Set(opts.stack.slice(0, 4).flatMap(termPhrases))].slice(0, 8));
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
  const terms = [...new Set(opts.stack.slice(0, 6).map(term))];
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
  userKey: true, // customers can add their own Serper / Brave / SerpApi key in Settings
  enabled: (opts) => Boolean(webProvider(opts)),
  keyHint: 'SERPER_API_KEY, BRAVE_API_KEY or SERPAPI_KEY',
  cacheKey: (o) => `${o.deep ? 'deep' : 'wide'}|${o.days || ''}|${o.workTypes?.join(',') || ''}|${(o.platforms || []).join(',')}`
    + `|${process.env.WEB_SEARCH_SITES || ''}|${process.env.WEB_SEARCH_MAX_QUERIES || ''}|${[...(o.blockSites || [])].sort().join(',')}`,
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
    const recency = RECENCY(opts.days);
    const country = opts.country || '';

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
          res = await api.search(group === 'linkedin' ? q + excludeWordsQuery() : q, { country, page, recency, key, http });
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
