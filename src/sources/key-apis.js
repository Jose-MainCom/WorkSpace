// Job-search APIs that need a key, each with an official, documented API (no scraping, no resold LinkedIn /
// Indeed / Glassdoor data). Customers can add their own key in Settings → Gmail & account (user-keys.js); the
// server's key comes from .env. Formats from each service's docs (researched 2026-12-20); NOT yet tested against
// the live APIs (no keys here). Mocked in dev/mock-fetch.js.
//
//   fantastic  Active Jobs DB by Fantastic.jobs: company career sites and hiring systems (Workday, Greenhouse,
//              Lever… 76 ATSs), refreshed hourly. Billed per job returned, so one small request per search.
//   jooble     Jooble: jobs from many US sites; the jooble.org key covers the US only, 100 requests a day.
//   apify      Apify: runs the LinkedIn / Indeed job actors the user chose through Apify's official API (their data
//              is scraped by Apify, paid from the Apify account's credit; see below).

import { getJson, sleep } from './http.js';
import { detectWorkType, parseSalary, toNum, decodeEntities, relativeDate, boardJobKey, logoOf } from '../normalize.js';
import { apiKey, isOwnKey, usage } from './keys.js';
import { searchTerms } from '../titles.js';

const iso = (d) => {
  if (d == null || d === '') return null;
  const t = new Date(d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};
const remoteOnly = (o) => o.workTypes?.length === 1 && o.workTypes[0] === 'remote';
const plain = (html) => decodeEntities(String(html || '').replace(/<br\s*\/?>|<\/p>|<\/li>/gi, '\n').replace(/<[^>]+>/g, ' '))
  .replace(/[ \t]+/g, ' ').replace(/\n\s*\n\s*/g, '\n\n').trim();
const yearly = (v, mult) => (toNum(v) == null ? null : Math.round(toNum(v) * mult));
const COUNTRY_NAME = {
  us: 'United States', ca: 'Canada', gb: 'United Kingdom', ie: 'Ireland', de: 'Germany', fr: 'France', nl: 'Netherlands',
  es: 'Spain', pt: 'Portugal', pl: 'Poland', se: 'Sweden', ch: 'Switzerland', in: 'India', sg: 'Singapore',
  au: 'Australia', nz: 'New Zealand', br: 'Brazil', mx: 'Mexico',
};

// ---------------------------------------------------------------- Active Jobs DB (Fantastic.jobs)
// GET https://data.fantastic.jobs/v1/active-ats?time_frame=24h|7d&title=…&location="United States"&limit=…
// Authorization: Bearer <key>. Answers a JSON array. Each job returned costs a "jobs" credit (the free trial has 500),
// so a search sends ONE request for all its skills, limited to FANTASTIC_JOBS_LIMIT jobs (default 50; deep 100).
const FJ_ARRANGEMENT = { 'remote solely': 'remote', 'remote ok': 'remote', hybrid: 'hybrid', 'on-site': 'onsite' };
const FJ_UNIT = { HOUR: 2080, DAY: 260, WEEK: 52, MONTH: 12, YEAR: 1 };
const fjTerm = (t) => (/^[\w-]+$/.test(t) ? t : `"${String(t).replace(/"/g, '')}"`);
export const fantastic = {
  name: 'fantastic',
  byKeyword: true,
  needsKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'FANTASTIC_JOBS_API_KEY')),
  keyHint: 'FANTASTIC_JOBS_API_KEY (fantastic.jobs)',
  cacheKey: (o) => `${o.days && o.days <= 1 ? '24h' : '7d'}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}`,
  async fetch(opts) {
    const { country = 'us', days } = opts;
    const stack = searchTerms(opts);
    const limit = Math.min(Math.max(Number(process.env.FANTASTIC_JOBS_LIMIT) || (opts.deep ? 100 : 50), 1), 1000);
    const qs = new URLSearchParams({
      time_frame: days && days <= 1 ? '24h' : '7d',
      title: stack.slice(0, 8).map(fjTerm).join(' OR '),
      limit: String(limit),
      description_format: 'text',
    });
    if (COUNTRY_NAME[country]) qs.set('location', `"${COUNTRY_NAME[country]}"`);
    if (remoteOnly(opts)) qs.set('ai_work_arrangement', 'Remote OK,Remote Solely');
    const data = await getJson(`https://data.fantastic.jobs/v1/active-ats?${qs}`, {
      headers: { Authorization: `Bearer ${apiKey(opts, 'FANTASTIC_JOBS_API_KEY')}` },
      timeoutMs: 30000,
      ...usage(opts, 'FANTASTIC_JOBS_API_KEY'),
    });
    const items = Array.isArray(data) ? data : data.jobs || data.data || [];
    return isOwnKey(opts, 'FANTASTIC_JOBS_API_KEY') ? { items, note: 'your key' } : items;
  },
  map(j) {
    const location = (j.locations_normalized || j.locations_derived || [])[0] || (j.location_type === 'TELECOMMUTE' ? 'Remote' : '');
    const arrangement = FJ_ARRANGEMENT[String(j.ai_work_arrangement || '').toLowerCase()];
    const mult = FJ_UNIT[String(j.ai_salary_unit_text || 'YEAR').toUpperCase()] ?? 1;
    const single = yearly(j.ai_salary_value, mult);
    return {
      source: 'fantastic',
      id: `fantastic:${j.id}`,
      title: j.title,
      company: j.organization,
      url: j.url,
      location,
      workType: arrangement || detectWorkType({
        title: j.title, location, description: j.description_text,
        hint: j.location_type === 'TELECOMMUTE' ? 'remote' : undefined,
      }),
      tags: [...(Array.isArray(j.ai_key_skills) ? j.ai_key_skills.slice(0, 12) : []), ...(j.ai_employment_type || [])].filter(Boolean),
      salaryMin: yearly(j.ai_salary_min_value, mult) ?? single,
      salaryMax: yearly(j.ai_salary_max_value, mult) ?? single,
      salaryText: '',
      postedAt: iso(j.date_posted),
      description: j.description_text || '',
    };
  },
};

// ---------------------------------------------------------------- Jooble
// POST https://jooble.org/api/<key>  { keywords, location, page, ResultOnPage } -> { totalCount, jobs: [...] }.
// A jooble.org key covers US jobs (other countries have their own Jooble sites and keys); free: 100 requests a day,
// so at most two pages per skill. The key sits in the URL path: kept out of error messages (`hide`).
export const jooble = {
  name: 'jooble',
  byKeyword: true,
  needsKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'JOOBLE_API_KEY')),
  keyHint: 'JOOBLE_API_KEY (jooble.org/api/about)',
  cacheKey: (o) => (remoteOnly(o) ? 'remote' : ''),
  async fetch(opts) {
    const { country = 'us', maxPages = 2 } = opts;
    const stack = searchTerms(opts);
    if (country !== 'us') return { items: [], note: 'your Jooble key (from jooble.org) covers US jobs' };
    const key = apiKey(opts, 'JOOBLE_API_KEY');
    const out = [];
    for (const term of stack.slice(0, 6)) {
      for (let page = 1; page <= Math.min(maxPages, 2); page++) {
        const data = await getJson(`https://jooble.org/api/${encodeURIComponent(key)}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ keywords: `${term}${remoteOnly(opts) ? ' remote' : ''}`, location: 'United States', page, ResultOnPage: 50 }),
          timeoutMs: 30000,
          hide: key,
          ...usage(opts, 'JOOBLE_API_KEY'),
        });
        const jobs = data.jobs || [];
        out.push(...jobs);
        if (jobs.length < 50) break;
        await sleep(300);
      }
    }
    return isOwnKey(opts, 'JOOBLE_API_KEY') ? { items: out, note: 'your key' } : out;
  },
  map(j) {
    const description = plain(j.snippet);
    const location = j.location || '';
    return {
      source: 'jooble',
      id: `jooble:${j.id}`,
      title: plain(j.title),
      company: j.company || '',
      url: j.link,
      location,
      workType: detectWorkType({ title: j.title, location, description }),
      tags: [j.type].filter(Boolean),
      ...(() => { const s = parseSalary(j.salary || ''); return { salaryMin: s.min, salaryMax: s.max }; })(),
      salaryText: j.salary || '',
      postedAt: iso(j.updated),
      description,
    };
  },
};

// ---------------------------------------------------------------- Apify (actors run through Apify's API)
// POST https://api.apify.com/v2/acts/<user~actor>/run-sync-get-dataset-items?timeout=…&maxItems=…
// Authorization: Bearer <token>; the JSON body is the actor's input; answers the run's dataset items (a JSON array).
// Job-board actors chosen by the user (2026-12-22: "I only use LinkedIn Jobs Scraper | Remove Duplicate Jobs | Pay Per
// Result and fantastic-jobs/advanced-linkedin-job-search-api", then "use worldunboxer/rapid-linkedin-scraper,
// johnvc/linkedin-job-search-scraper, borderline/indeed-scraper", then valig, curious_coder and bebity's LinkedIn jobs
// scrapers "and make them not duplicated"; the Career Site Job Listing actor is no longer used). The same job from
// several actors is ONE job: LinkedIn links are rewritten to /jobs/view/<id> and `mergeCopies` keeps the most complete
// copy, filling in another copy's apply link, description, salary or date.
// Their data comes from LinkedIn / Indeed through Apify; this service itself still never opens LinkedIn or Indeed pages,
// and the extension never submits there. Only these actors are allowed: every other actor that scrapes a job board
// stays refused. APIFY_ACTORS picks them (keys or names, default all), one run each per search (johnvc: its search,
// then one job-details run for the employer's apply links), at most APIFY_JOBS_LIMIT jobs each (default 50; deep 100).
// Each job keeps its LinkedIn / Indeed link as `url` and, when the listing sends applicants to the employer's own site,
// that link as `companyUrl` + `applyFrom: 'linkedin' | 'indeed'` (company-link.js shows "LinkedIn → company link");
// Easy Apply / Indeed Apply jobs have none. Formats from the actors' pages; NOT tested live.
// label / price (US dollars per 1,000 jobs, from the actors' pages) / apply (what it says about the employer's apply
// link: yes = gives it, page = looked up from the LinkedIn job page, search = searched for afterwards (company board,
// Codex AI), no = none) are shown in the "Search now" picker. glassdoor (valig~glassdoor-jobs-scraper, 2026-12-22 user
// request, ~$0.40 / 1,000): keywords, location, daysOld, remoteWorkType, sortBy date_desc, limit; out id, url
// (/job-listing/j?jl=<id>), seoUrl, title, employer {name}, location {name}, pay {currency, period, min, max},
// description (HTML), ageInDays, easyApply. Its search takes one keyword phrase: one run per term (≤ 3), limit shared.
export const APIFY_JOB_ACTORS = {
  fantastic: { id: 'fantastic-jobs~advanced-linkedin-job-search-api', site: 'linkedin', label: 'Advanced LinkedIn Job Search API (fantastic-jobs)', price: 1.5, apply: 'yes' },
  scraper: { id: 'cheap_scraper~linkedin-job-scraper', site: 'linkedin', label: 'LinkedIn Jobs Scraper · Remove Duplicate Jobs (cheap_scraper)', price: 0.7, apply: 'yes' },
  rapid: { id: 'worldunboxer~rapid-linkedin-scraper', site: 'linkedin', label: 'Rapid LinkedIn Scraper (worldunboxer)', price: 0.35, apply: 'page' }, // $0.10 + $0.25 with the description
  johnvc: { id: 'johnvc~linkedin-job-search-scraper', site: 'linkedin', label: 'LinkedIn Job Search Scraper (johnvc)', price: 0.02, apply: 'yes' }, // listings + their job pages
  valig: { id: 'valig~linkedin-jobs-scraper', site: 'linkedin', label: 'LinkedIn Jobs Scraper (valig)', price: 0.4, apply: 'page' },
  curious: { id: 'curious_coder~linkedin-jobs-scraper', site: 'linkedin', label: 'LinkedIn Jobs Scraper (curious_coder, most used)', price: 1, apply: 'yes' },
  bebity: { id: 'bebity~linkedin-jobs-scraper', site: 'linkedin', label: 'LinkedIn Jobs Scraper (bebity)', price: 1, apply: 'yes' },
  indeed: { id: 'borderline~indeed-scraper', site: 'indeed', label: 'Indeed Jobs Scraper (borderline)', price: 5, apply: 'yes' },
  // no apply link in its output: company-link.js looks for the job on the company's board, then asks the Codex AI
  glassdoor: { id: 'valig~glassdoor-jobs-scraper', site: 'glassdoor', label: 'Glassdoor Jobs Scraper (valig, most used)', price: 0.4, apply: 'search' },
};
/** Where an actor's jobs come from, by name ("Search now" groups them: LinkedIn / outside LinkedIn). */
export const APIFY_SITE_NAME = { linkedin: 'LinkedIn', indeed: 'Indeed', glassdoor: 'Glassdoor' };
/** The actor that reads LinkedIn job pages one by one (job mode: the employer's apply link), used by company-link.js. */
export const APIFY_DETAILS_ACTOR = APIFY_JOB_ACTORS.johnvc.id;
const ALLOWED = new Set(Object.values(APIFY_JOB_ACTORS).map((a) => a.id));
const KEY_OF = Object.fromEntries(Object.entries(APIFY_JOB_ACTORS).map(([k, v]) => [v.id, k]));
const SCRAPED_BOARDS = /linked-?in|indeed|glassdoor|zip-?recruiter|\bdice\b|lensa|monster|careerbuilder|simplyhired|jobgether|wellfound|angel-?list|upwork|jobright|google-?jobs/i;
/** One actor ('user~name' or an actor ID) as { actor }, or { error }: job-board scrapers other than the allowed ones are refused. */
export function apifyActor(name) {
  const a = String(name || '').trim().replace('/', '~');
  if (!/^[\w.-]{1,63}~[\w.-]{1,63}$|^[A-Za-z0-9]{17}$/.test(a)) return { error: `Apify actor "${a.slice(0, 80)}" is not an actor name (user~actor)` };
  if (SCRAPED_BOARDS.test(a) && !ALLOWED.has(a)) return { error: `the Apify actor ${a} scrapes a job board and isn't one of the actors allowed here (${[...ALLOWED].join(', ')})` };
  return { actor: a };
}
/**
 * The job actors a search runs: APIFY_ACTORS (keys fantastic, scraper, rapid, johnvc, indeed, valig, curious, bebity, glassdoor or
 * the actor names; default all) = what the server offers; `picked` (the keys ticked in "Search now", saved on the
 * profile; null = all offered) narrows it down. { actors } (may be empty: none picked) or { error }.
 */
export function apifyActors(value = process.env.APIFY_ACTORS, picked = null) {
  const r = offeredActors(value);
  if (r.error || !Array.isArray(picked)) return r;
  const want = new Set(picked.map((k) => APIFY_JOB_ACTORS[k]?.id || String(k).replace('/', '~')));
  return { actors: r.actors.filter((a) => want.has(a)) };
}
/** The actors the server offers, for the picker: [{ key, id, site, label, price, apply }]. */
export function apifyActorList(value = process.env.APIFY_ACTORS) {
  const { actors = [] } = offeredActors(value);
  return actors.map((id) => ({ key: KEY_OF[id], ...APIFY_JOB_ACTORS[KEY_OF[id]] }));
}
/** Keep only known actor keys (a picker's answer). */
export const cleanActorKeys = (list) => (Array.isArray(list) ? [...new Set(list.map(String).filter((k) => APIFY_JOB_ACTORS[k]))] : null);
function offeredActors(value) {
  const want = String(value || Object.keys(APIFY_JOB_ACTORS).join(',')).split(',').map((x) => x.trim()).filter(Boolean);
  const out = [];
  for (const w of want) {
    const name = APIFY_JOB_ACTORS[w.toLowerCase()]?.id || w.replace('/', '~');
    if (!ALLOWED.has(name)) return { error: `APIFY_ACTORS: "${w.slice(0, 80)}" is not allowed (use ${Object.keys(APIFY_JOB_ACTORS).join(', ')} or their actor names)` };
    if (!out.includes(name)) out.push(name);
  }
  return out.length ? { actors: out } : { error: 'APIFY_ACTORS names no actor' };
}

const apTerm = (t) => String(t).replace(/["'():*&|!<>]/g, ' ').replace(/\s+/g, ' ').trim();
/** One search box query for several terms: react OR "node js" (LinkedIn's and Indeed's search take OR). */
const orQuery = (terms) => terms.slice(0, 6).map((t) => (/\s/.test(t) ? `"${t}"` : t)).join(' OR ');
const hostIs = (u, re) => re.test((() => { try { return new URL(u).hostname; } catch { return ''; } })());
const onLinkedIn = (u) => hostIs(u, /(^|\.)linkedin\.com$/i);
const onIndeed = (u) => hostIs(u, /(^|\.)indeed\.(com|[a-z]{2}|co\.[a-z]{2})$/i);
const onGlassdoor = (u) => hostIs(u, /(^|\.)glassdoor\.[a-z.]+$/i);
/** The employer's own apply link: https, not LinkedIn, Indeed or Glassdoor. */
export const ownApply = (u) => (typeof u === 'string' && /^https:\/\//i.test(u.trim()) && !onLinkedIn(u) && !onIndeed(u) && !onGlassdoor(u) ? u.trim() : '');
const SCRAPER_WORK = { remote: 'remote', hybrid: 'hybrid', 'on-site': 'onsite', onsite: 'onsite' };
const INDEED_COUNTRY = { gb: 'uk' };
const textOf = (v) => (v && typeof v === 'object' ? v.text || plain(v.html || '') : plain(v || ''));
const PER_YEAR = { year: 1, yearly: 1, annual: 1, month: 12, monthly: 12, week: 52, weekly: 52, day: 260, daily: 260, hour: 2080, hourly: 2080 };

function apifyInput(actor, opts, limit) {
  const { country = 'us', days } = opts;
  const terms = [...new Set(searchTerms(opts).slice(0, 8).map(apTerm).filter(Boolean))];
  const place = COUNTRY_NAME[country];
  const remote = remoteOnly(opts);
  switch (KEY_OF[actor]) {
    case 'fantastic': {
      const input = { timeRange: days && days <= 1 ? '24h' : '7d', limit, titleSearch: terms, descriptionType: 'text' };
      if (place) input.locationSearch = [place];
      if (remote) input.aiWorkArrangementFilter = ['Remote OK', 'Remote Solely'];
      return input;
    }
    case 'rapid':
      return {
        jobs_titles: terms, location: place || 'Worldwide', jobs_entries: limit, include_job_details: true,
        posted_within: days && days <= 1 ? 'Past 24 hours' : days && days <= 7 ? 'Past Week' : 'Past Month',
      };
    case 'johnvc':
      return {
        search_mode: 'search', keywords: orQuery(terms), ...(place && { location: place }), maxItems: limit,
        datePosted: days && days <= 1 ? 'past24h' : days && days <= 7 ? 'pastWeek' : 'pastMonth',
      };
    case 'indeed':
      return {
        query: orQuery(terms), country: INDEED_COUNTRY[country] || country, maxRows: limit, sort: 'date',
        fromDays: !days ? '14' : days <= 1 ? '1' : days <= 3 ? '3' : days <= 7 ? '7' : '14',
        enableUniqueJobs: true, includeSimilarJobs: false, ...(remote && { remote: 'remote' }),
      };
    case 'valig':
      return {
        keywords: orQuery(terms), ...(place && { location: place }), limit,
        datePosted: !days ? 'r2592000' : days <= 1 ? 'r86400' : days <= 7 ? 'r604800' : 'r2592000',
        ...(remote && { urlParam: [{ key: 'f_WT', value: '2' }] }), // LinkedIn's "Remote" filter
      };
    case 'curious': {
      // a LinkedIn jobs search address (the actor reads its filters; the service itself never opens it)
      const q = new URLSearchParams({ keywords: orQuery(terms), ...(place && { location: place }), f_TPR: !days ? 'r2592000' : days <= 1 ? 'r86400' : days <= 7 ? 'r604800' : 'r2592000', ...(remote && { f_WT: '2' }) });
      return { urls: [`https://www.linkedin.com/jobs/search/?${q}`], limitPerSource: limit, scrapeCompany: false };
    }
    case 'glassdoor':
      // one phrase per run (see glassdoorTerms); this is the first term's input
      return glassdoorInput(terms[0] || 'software engineer', place, days, remote, limit);
    case 'bebity':
      return {
        titles: terms, ...(place && { locations: [place] }), rows: Math.max(10, Math.ceil(limit / Math.max(terms.length, 1))),
        publishedAt: !days ? 'r2592000' : days <= 1 ? 'r86400' : days <= 7 ? 'r604800' : 'r2592000',
        companyProfile: false, enrichCompany: false, ...(remote && { workTypes: ['2'] }),
      };
    default: { // scraper
      const input = {
        keyword: terms, maxItems: limit, saveOnlyUniqueItems: true,
        publishedAt: !days ? 'r2592000' : days <= 1 ? 'r86400' : days <= 7 ? 'r604800' : 'r2592000',
      };
      if (place) input.locations = [place];
      if (remote) input.workType = ['remote'];
      return input;
    }
  }
}

function glassdoorInput(term, place, days, remote, limit) {
  return {
    keywords: term, location: place || 'United States', daysOld: Math.min(Math.max(Math.round(days || 30), 1), 30),
    sortBy: 'date_desc', limit, ...(remote && { remoteWorkType: true }),
  };
}
/** Glassdoor's search box takes one phrase: the first 3 terms, one run each, the job limit shared between them. */
function glassdoorRuns(opts, limit) {
  const terms = [...new Set(searchTerms(opts).slice(0, 8).map(apTerm).filter(Boolean))].slice(0, 3);
  const each = Math.max(10, Math.ceil(limit / Math.max(terms.length, 1)));
  return (terms.length ? terms : ['software engineer'])
    .map((t) => ({ input: glassdoorInput(t, COUNTRY_NAME[opts.country || 'us'], opts.days, remoteOnly(opts), each), limit: each }));
}

/** Run one actor and answer its dataset items. */
export function runActor(actor, input, opts, { limit = 50, seconds } = {}) {
  const wait = seconds || (process.env.VERCEL ? 45 : 120);
  const qs = new URLSearchParams({ timeout: String(wait), maxItems: String(limit), clean: 'true' });
  return getJson(`https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?${qs}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey(opts, 'APIFY_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    timeoutMs: (wait + 10) * 1000, // the run stops at its timeout (a slow run must not hold the whole search)
    retries: 0, // a retried run is billed again
    ...usage(opts, 'APIFY_TOKEN'),
  }).then((data) => (Array.isArray(data) ? data : data?.items || []));
}

const liJobUrl = (id) => (id ? `https://www.linkedin.com/jobs/view/${id}` : '');
/** A LinkedIn job's id from its id field or any form of its link. */
const liIdOf = (...vals) => {
  for (const v of vals) {
    const id = String(v ?? '').match(/^(\d{6,})$/)?.[1] || boardJobKey(String(v ?? '')).replace(/^li:/, '');
    if (/^\d{6,}$/.test(id)) return id;
  }
  return '';
};
/** One canonical link per LinkedIn job: /jobs/view/<id> (no slug, no tracking). */
const canonicalLi = (url, ...ids) => liJobUrl(liIdOf(...ids, url)) || (onLinkedIn(url) ? String(url).replace(/[?#].*$/, '') : '');
const WORKPLACE = (v) => {
  const t = [].concat(v || []).map((x) => String(x?.name || x?.type || x).toLowerCase()).join(' ');
  return /remote|:2\b/.test(t) ? 'remote' : /hybrid|:3\b/.test(t) ? 'hybrid' : /on-?site|:1\b/.test(t) ? 'onsite' : '';
};

/** How complete a copy is: an outside apply link, then a description, salary and date. */
const fullness = (j) => (j.companyUrl ? 8 : 0) + (String(j.description || '').length > 200 ? 4 : 0) + (j.salaryMin != null || j.salaryMax != null ? 2 : 0) + (j.postedAt ? 1 : 0);
/**
 * The same job from several actors -> one job: the most complete copy, with what it lacks filled in from the others
 * (apply link + its kind, description, salary, date, work type when the kept one only guessed it). Returns { jobs, merged }.
 */
export function mergeCopies(jobs) {
  const byKey = new Map();
  const out = [];
  let merged = 0;
  for (const j of jobs) {
    const k = boardJobKey(j.url) || j.id;
    const cur = byKey.get(k);
    if (!cur) { byKey.set(k, j); out.push(j); continue; }
    merged++;
    const [keep, other] = fullness(j) > fullness(cur) ? [j, cur] : [cur, j];
    const fill = {
      ...(!keep.companyUrl && other.companyUrl && { companyUrl: other.companyUrl, applyFrom: other.applyFrom, applyType: other.applyType }),
      ...(!keep.applyType && other.applyType && { applyType: other.applyType }),
      ...(String(other.description || '').length > String(keep.description || '').length && { description: other.description }),
      ...(keep.salaryMin == null && keep.salaryMax == null && (other.salaryMin != null || other.salaryMax != null) && { salaryMin: other.salaryMin, salaryMax: other.salaryMax, salaryText: other.salaryText }),
      ...(!keep.postedAt && other.postedAt && { postedAt: other.postedAt }),
      ...(!keep.company && other.company && { company: other.company }),
      ...(!keep.logo && other.logo && { logo: other.logo }),
      ...(!keep.location && other.location && { location: other.location }),
      viaAlso: [...new Set([...(keep.viaAlso || []), other.via, ...(other.viaAlso || [])])].filter((v) => v && v !== keep.via),
    };
    const kept = { ...keep, ...fill };
    byKey.set(k, kept);
    out[out.indexOf(cur)] = kept;
  }
  return { jobs: out, merged };
}
/**
 * johnvc's job mode: the LinkedIn job pages of these jobs (ids or URLs) -> Map(jobId -> { apply, easy, description,
 * applyType }). `apply` = the employer's own apply link ('' for Easy Apply / none shown).
 */
export async function linkedInDetails(urls, opts, { seconds } = {}) {
  const out = new Map();
  const list = [...new Set(urls.map((u) => String(u).match(/(\d{6,})/)?.[1]).filter(Boolean))].slice(0, 100);
  if (!list.length) return out;
  const rows = await runActor(APIFY_DETAILS_ACTOR, { search_mode: 'job', jobUrls: list.map(liJobUrl), maxItems: list.length }, opts, { limit: list.length, seconds });
  for (const r of rows) {
    if (r?.resultType && r.resultType !== 'job') continue;
    const id = String(r.jobId || r.jobUrl || r.url || '').match(/(\d{6,})/)?.[1];
    if (!id) continue;
    const type = String(r.applyType || '').toLowerCase();
    out.set(id, {
      apply: type === 'linkedin' ? '' : ownApply(r.externalApplyUrl) || ownApply(r.applyUrl),
      easy: type === 'linkedin', applyType: type === 'linkedin' ? 'EASY_APPLY' : type === 'external' ? 'EXTERNAL' : undefined,
      description: textOf(r.description ?? r.descriptionText ?? r.descriptionHtml),
      row: r,
    });
  }
  return out;
}

export const apify = {
  name: 'apify',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'APIFY_TOKEN')),
  keyHint: 'APIFY_TOKEN (console.apify.com → Settings → API & Integrations)',
  // "Search now" picker: no actor ticked -> the source isn't asked at all
  skipFor: (o) => (Array.isArray(o.apifyActors) && !(apifyActors(undefined, o.apifyActors).actors || []).length ? 'no Apify actor picked for this search' : ''),
  cacheKey: (o) => `${(apifyActors(undefined, o.apifyActors).actors || []).join('+')}|${o.days && o.days <= 1 ? '24h' : o.days && o.days <= 7 ? '7d' : '30d'}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}|${o.country || 'us'}`,
  async fetch(opts) {
    const { actors, error } = apifyActors(undefined, opts.apifyActors);
    if (error) throw new Error(error);
    const limit = Math.min(Math.max(Number(process.env.APIFY_JOBS_LIMIT) || (opts.deep ? 100 : 50), 10), 1000);
    const run = async (actor) => {
      const key = KEY_OF[actor];
      let items;
      if (key === 'glassdoor') {
        // one run per term (in parallel): a failed term doesn't lose the others
        const parts = await Promise.allSettled(glassdoorRuns(opts, limit).map((r) => runActor(actor, r.input, opts, { limit: r.limit })));
        if (parts.every((p) => p.status === 'rejected')) throw parts[0].reason;
        items = parts.flatMap((p) => (p.status === 'fulfilled' ? p.value : []));
      } else items = await runActor(actor, apifyInput(actor, opts, limit), opts, { limit });
      if (key === 'johnvc') {
        // its search answers listings only (no description, no apply link): read their job pages in one more run
        // (about $0.01 per 1,000); without it the listings stay as they are
        items = items.filter((j) => !j.resultType || j.resultType === 'jobListing' || j.resultType === 'job');
        if (!process.env.VERCEL && !/^(off|0|false|no)$/i.test(process.env.APIFY_JOB_DETAILS || '')) {
          const details = await linkedInDetails(items.map((j) => j.jobId || j.jobUrl).filter(Boolean), opts).catch(() => null);
          if (details) items = items.map((j) => ({ ...j, _details: details.get(String(j.jobId || j.jobUrl || '').match(/(\d{6,})/)?.[1]) || null }));
        }
      }
      return items.map((j) => ({ ...j, _actor: key }));
    };
    const runs = await Promise.allSettled(actors.map(run));
    const items = [];
    const parts = [];
    const errors = [];
    runs.forEach((r, i) => {
      const k = KEY_OF[actors[i]];
      if (r.status === 'rejected') { errors.push(`${k}: ${r.reason?.message || r.reason}`); return; }
      items.push(...r.value);
      parts.push(`${k} ${r.value.length}`);
    });
    if (!items.length && errors.length) throw new Error(errors.join('; '));
    // the same job from several actors -> one (mapped here, so the copies can be compared; map() passes them through)
    const mapped = [];
    for (const j of items) {
      try { const job = apifyMap(j); const logo = !job.logo && logoOf(j); mapped.push(logo ? { ...job, logo } : job); } catch { /* an item without title or link */ }
    }
    const { jobs, merged } = mergeCopies(mapped);
    const sites = [...new Set(actors.map((a) => APIFY_JOB_ACTORS[KEY_OF[a]].site))].map((s) => APIFY_SITE_NAME[s] || s).join(' + ');
    const note = [`${sites} via Apify (${parts.join(', ')})`, merged ? `${merged} duplicate${merged === 1 ? '' : 's'} merged → ${jobs.length} jobs` : '',
      isOwnKey(opts, 'APIFY_TOKEN') ? 'your token' : '', errors.length ? `failed: ${errors.join('; ')}` : '']
      .filter(Boolean).join(' · ');
    return { items: jobs.map((job) => ({ _job: job })), note };
  },
  map: (j) => (j?._job ? j._job : apifyMap(j)),
};

/** One actor's item -> a job (`_actor` says which actor's fields it has). */
function apifyMap(j) {
  const withApply = (job, apply, from, type) => ({
    ...job, ...(apply && { companyUrl: apply, applyFrom: from }), ...(type && { applyType: type }),
  });
  if (j._actor === 'scraper') {
    const url = canonicalLi(j.jobUrl, j.jobId);
    if (!url || !(j.jobTitle || j.title)) throw new Error('no link');
    const description = plain(j.jobDescription || j.descriptionText || '');
    const location = j.location || '';
    const salaryText = Array.isArray(j.salaryInfo) ? j.salaryInfo.filter(Boolean).join(' - ') : String(j.salaryInfo || '');
    const pay = parseSalary(salaryText);
    const work = SCRAPER_WORK[String(Array.isArray(j.workType) ? j.workType[0] : j.workType || '').toLowerCase()];
    const apply = String(j.applyType || '').toUpperCase() === 'EASY_APPLY' ? '' : ownApply(j.applyUrl);
    return withApply({
      source: 'apify', via: 'linkedin-scraper', id: `apify:li:${liIdOf(j.jobId, url) || url}`,
      title: decodeEntities(String(j.jobTitle || j.title)).trim(), company: j.companyName || '', url, location,
      workType: work || detectWorkType({ title: j.jobTitle, location, description }),
      tags: [j.contractType, j.experienceLevel].filter((x) => typeof x === 'string' && x),
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText,
      postedAt: iso(j.publishedAt) || relativeDate(j.postedTime),
      description,
    }, apply, 'linkedin', j.applyType && String(j.applyType).toUpperCase());
  }
  if (j._actor === 'rapid') {
    // worldunboxer Rapid LinkedIn Scraper: no apply link in its output (company-link.js reads the job page
    // through johnvc's job mode for those that aren't Easy Apply)
    const url = canonicalLi(j.job_url, j.job_id);
    if (!url || !j.job_title) throw new Error('no link');
    const description = plain(j.job_description || j.job_description_raw_html || '');
    const location = j.location || '';
    const salaryText = String(j.salary_range || '');
    const pay = parseSalary(salaryText);
    return withApply({
      source: 'apify', via: 'linkedin-rapid', id: `apify:li:${liIdOf(j.job_id, url) || url}`,
      title: decodeEntities(String(j.job_title)).trim(), company: j.company_name || '', url, location,
      workType: detectWorkType({ title: j.job_title, location, description }),
      tags: [j.employment_type, j.seniority_level].filter((x) => typeof x === 'string' && x),
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText,
      postedAt: iso(j.posted_date) || relativeDate(j.time_posted),
      description,
    }, '', 'linkedin', j.easy_apply === true ? 'EASY_APPLY' : undefined);
  }
  if (j._actor === 'johnvc') {
    // johnvc LinkedIn Job Search: a listing (+ its job page from the details run, when it ran)
    const d = j._details || (j.resultType === 'job' ? { apply: '', description: textOf(j.description ?? j.descriptionText ?? j.descriptionHtml), row: j } : null);
    const r = d?.row || {};
    const url = canonicalLi(j.jobUrl, j.jobId);
    const title = j.jobTitle || j.title || r.jobTitle || r.title;
    if (!url || !title) throw new Error('no link');
    const description = d?.description || '';
    const location = j.location || r.location || '';
    const salaryText = typeof r.salary === 'string' ? r.salary : String(r.salaryText || r.salaryRange || '');
    const pay = parseSalary(salaryText);
    const type = String(r.applyType || j.applyType || '').toLowerCase();
    const apply = d ? d.apply || (type === 'linkedin' ? '' : ownApply(r.externalApplyUrl)) : ownApply(j.externalApplyUrl);
    return withApply({
      source: 'apify', via: 'linkedin-search', id: `apify:li:${liIdOf(j.jobId, url) || url}`,
      title: decodeEntities(String(title)).trim(), company: j.companyName || r.companyName || '', url, location,
      workType: detectWorkType({ title, location, description }),
      tags: [r.employmentType, r.seniorityLevel].filter((x) => typeof x === 'string' && x),
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText,
      postedAt: iso(j.postedDate) || relativeDate(j.postedText),
      description,
    }, apply, 'linkedin', type === 'linkedin' ? 'EASY_APPLY' : type === 'external' ? 'EXTERNAL' : undefined);
  }
  if (j._actor === 'indeed') {
    // borderline Indeed scraper: jobUrl = the Indeed listing; applyUrl = the employer's site when it has one;
    // isEasyApply = Indeed Apply (applies on Indeed: no outside link)
    const url = onIndeed(j.jobUrl) ? j.jobUrl : j.jobKey ? `https://www.indeed.com/viewjob?jk=${encodeURIComponent(j.jobKey)}` : '';
    const title = j.displayTitle || j.title;
    if (!url || !title) throw new Error('no link');
    const loc = j.location && typeof j.location === 'object' ? j.location : { formattedAddressShort: j.location };
    const location = loc.formattedAddressShort || [loc.city, loc.admin1Code].filter(Boolean).join(', ') || loc.country || '';
    const description = plain(j.descriptionText || j.descriptionHtml || '');
    const s = j.salary && typeof j.salary === 'object' ? j.salary : {};
    const mult = PER_YEAR[String(s.salaryType || '').toLowerCase()] || null;
    const pay = mult ? { min: yearly(s.salaryMin, mult), max: yearly(s.salaryMax, mult) } : parseSalary(s.salaryText || '');
    const ws = [].concat(j.workingSystem || [], j.jobType || []).map((x) => String(x).toLowerCase());
    const work = j.isRemote === true || ws.includes('remote') ? 'remote' : ws.includes('hybrid') ? 'hybrid' : ws.some((x) => /on-?site/.test(x)) ? 'onsite' : '';
    const apply = j.isEasyApply === true ? '' : ownApply(j.applyUrl);
    return withApply({
      source: 'apify', via: 'indeed-scraper', id: `apify:in:${j.jobKey || url}`,
      title: decodeEntities(String(title)).trim(), company: j.companyName || j.sourceEmployerName || '', url, location,
      workType: work || detectWorkType({ title, location, description }),
      tags: (Array.isArray(j.jobType) ? j.jobType : []).filter((x) => typeof x === 'string' && !/remote|hybrid/i.test(x)),
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText: s.salaryText || '',
      postedAt: iso(j.datePublished) || relativeDate(j.age),
      description,
    }, apply, 'indeed', j.isEasyApply === true ? 'INDEED_APPLY' : apply ? 'EXTERNAL' : undefined);
  }
  if (j._actor === 'glassdoor') {
    // valig Glassdoor Jobs Scraper: url = the Glassdoor listing (no apply link: company-link.js looks it up);
    // easyApply = applies on Glassdoor
    const jl = String(j.id ?? '').match(/^\d{6,}$/)?.[0] || boardJobKey(j.url || j.seoUrl || '').replace(/^gd:/, '');
    const url = /^\d{6,}$/.test(jl) ? `https://www.glassdoor.com/job-listing/j?jl=${jl}` : onGlassdoor(j.url) ? j.url : '';
    if (!url || !j.title) throw new Error('no link');
    const description = plain(j.description || '');
    const location = typeof j.location === 'string' ? j.location : j.location?.name || '';
    const p = j.pay && typeof j.pay === 'object' ? j.pay : {};
    const mult = PER_YEAR[String(p.period || '').toLowerCase()] || null;
    const usd = !p.currency || /usd/i.test(p.currency);
    const pay = mult && usd ? { min: yearly(p.min, mult), max: yearly(p.max, mult) } : {};
    const salaryText = p.min != null || p.max != null ? `${[p.min, p.max].filter((x) => x != null).join('-')} ${p.currency || ''}/${String(p.period || '').toLowerCase()}`.replace(/ \/$/, '').trim() : '';
    const age = toNum(j.ageInDays);
    return {
      source: 'apify', via: 'glassdoor-scraper', id: `apify:gd:${jl || url}`, url,
      title: decodeEntities(String(j.title)).trim(), company: decodeEntities(String(j.employer?.name || j.company || '')).trim(), location,
      workType: /remote/i.test(location) ? 'remote' : detectWorkType({ title: j.title, location, description }),
      tags: [],
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText,
      postedAt: age != null && age >= 0 ? new Date(Date.now() - age * 86400000).toISOString() : null,
      description,
      ...(j.easyApply === true && { applyType: 'EASY_APPLY' }),
    };
  }
  if (j._actor === 'valig' || j._actor === 'curious' || j._actor === 'bebity') {
    // valig: id, url, title, companyName, location, description, salary, applyType, postedDate / postedTimeAgo
    // (no apply link shown on its page: read applyUrl if it comes); curious_coder: id, link, descriptionText,
    // salaryInfo [], postedAt, applyUrl ('' = none), applyMethod, workRemoteAllowed / workplaceTypes; bebity: id,
    // jobUrl, description, salaryMin / salaryMax / salaryPeriod, applyType EXTERNAL…, applyUrl, publishedAt, workType
    const url = canonicalLi(j.jobUrl || j.link || j.url, j.id, j.jobId);
    const title = j.title || j.jobTitle;
    if (!url || !title) throw new Error('no link');
    const description = plain(j.descriptionText || j.description || j.descriptionHtml || '');
    const location = typeof j.location === 'string' ? j.location : j.location?.name || j.location?.text || '';
    const mult = PER_YEAR[String(j.salaryPeriod || '').toLowerCase()] || null;
    const salaryText = Array.isArray(j.salaryInfo) ? j.salaryInfo.filter(Boolean).join(' - ') : typeof j.salary === 'string' ? j.salary : '';
    const pay = mult && (j.salaryMin != null || j.salaryMax != null) && (!j.salaryCurrency || /usd/i.test(j.salaryCurrency))
      ? { min: yearly(j.salaryMin, mult), max: yearly(j.salaryMax, mult) } : parseSalary(salaryText);
    const how = `${j.applyType || ''} ${typeof j.applyMethod === 'string' ? j.applyMethod : JSON.stringify(j.applyMethod || '')}`;
    const easy = /easy|onsite|simple/i.test(how) && !/external|offsite/i.test(how);
    const apply = easy ? '' : ownApply(j.applyUrl) || ownApply(j.applyLink) || ownApply(j.externalApplyUrl);
    const work = j.workRemoteAllowed === true ? 'remote' : WORKPLACE(j.workplaceTypes) || (j._actor === 'bebity' ? WORKPLACE(j.workType) : '');
    return withApply({
      source: 'apify', via: `linkedin-${j._actor}`, id: `apify:li:${liIdOf(j.id, j.jobId, url) || url}`,
      title: decodeEntities(String(title)).trim(), company: j.companyName || j.company || '', url, location,
      workType: work || detectWorkType({ title, location, description }),
      tags: [j.contractType || j.employmentType, j.experienceLevel || j.seniorityLevel].filter((x) => typeof x === 'string' && x),
      salaryMin: pay.min ?? null, salaryMax: pay.max ?? null, salaryText: salaryText || (j.salaryMin != null ? `${j.salaryMin}-${j.salaryMax ?? ''} ${j.salaryCurrency || ''}/${j.salaryPeriod || ''}`.trim() : ''),
      postedAt: iso(j.postedDate || j.publishedAt || j.postedAt) || relativeDate(j.postedTimeAgo || j.postedTime || j.postedAtRelative),
      description,
    }, apply, 'linkedin', easy ? 'EASY_APPLY' : apply ? 'EXTERNAL' : undefined);
  }
  // fantastic-jobs Advanced LinkedIn Job Search API: Active Jobs DB fields (fantastic.map) + LinkedIn's
  const job = fantastic.map(j);
  const liUrl = canonicalLi(onLinkedIn(j.url) ? j.url : '', j.linkedin_id) || j.url;
  const apply = j.direct_apply ? '' : ownApply(j.external_apply_url) || ownApply(j.url);
  return {
    ...job, source: 'apify', via: 'linkedin-api', id: `apify:li:${liIdOf(j.linkedin_id, liUrl) || j.id || liUrl}`, url: liUrl,
    title: decodeEntities(String(j.title || '')).trim(), company: j.organization || j.company || '',
    ...(apply && { companyUrl: apply, applyFrom: 'linkedin' }),
    applyType: j.direct_apply ? 'EASY_APPLY' : apply ? 'EXTERNAL' : undefined,
  };
}

export const KEY_APIS = { fantastic, jooble, apify };
