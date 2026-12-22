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
import { detectWorkType, parseSalary, toNum, decodeEntities, relativeDate } from '../normalize.js';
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
// johnvc/linkedin-job-search-scraper, borderline/indeed-scraper"; the Career Site Job Listing actor is no longer used).
// Their data comes from LinkedIn / Indeed through Apify; this service itself still never opens LinkedIn or Indeed pages,
// and the extension never submits there. Only these actors are allowed: every other actor that scrapes a job board
// stays refused. APIFY_ACTORS picks them (keys or names, default all), one run each per search (johnvc: its search,
// then one job-details run for the employer's apply links), at most APIFY_JOBS_LIMIT jobs each (default 50; deep 100).
// Each job keeps its LinkedIn / Indeed link as `url` and, when the listing sends applicants to the employer's own site,
// that link as `companyUrl` + `applyFrom: 'linkedin' | 'indeed'` (company-link.js shows "LinkedIn → company link");
// Easy Apply / Indeed Apply jobs have none. Formats from the actors' pages; NOT tested live.
export const APIFY_JOB_ACTORS = {
  fantastic: { id: 'fantastic-jobs~advanced-linkedin-job-search-api', site: 'linkedin' }, // $1.50 / 1,000 jobs
  scraper: { id: 'cheap_scraper~linkedin-job-scraper', site: 'linkedin' }, // "LinkedIn Jobs Scraper | Remove Duplicate Jobs | Pay Per Result", $0.70 / 1,000
  rapid: { id: 'worldunboxer~rapid-linkedin-scraper', site: 'linkedin' }, // $0.10 / 1,000 + $0.25 / 1,000 with the job details (description)
  johnvc: { id: 'johnvc~linkedin-job-search-scraper', site: 'linkedin' }, // $0.01 / 1,000 listings + $0.01 / 1,000 job pages
  indeed: { id: 'borderline~indeed-scraper', site: 'indeed' }, // "Indeed jobs scraper [PPR]", $5.00 / 1,000
};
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
/** The job actors a search runs: APIFY_ACTORS (keys fantastic, scraper, rapid, johnvc, indeed or the actor names; default all). */
export function apifyActors(value = process.env.APIFY_ACTORS) {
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
/** The employer's own apply link: https, not LinkedIn or Indeed. */
export const ownApply = (u) => (typeof u === 'string' && /^https:\/\//i.test(u.trim()) && !onLinkedIn(u) && !onIndeed(u) ? u.trim() : '');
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
  cacheKey: (o) => `${(apifyActors().actors || []).join('+')}|${o.days && o.days <= 1 ? '24h' : o.days && o.days <= 7 ? '7d' : '30d'}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}|${o.country || 'us'}`,
  async fetch(opts) {
    const { actors, error } = apifyActors();
    if (error) throw new Error(error);
    const limit = Math.min(Math.max(Number(process.env.APIFY_JOBS_LIMIT) || (opts.deep ? 100 : 50), 10), 1000);
    const run = async (actor) => {
      const key = KEY_OF[actor];
      let items = await runActor(actor, apifyInput(actor, opts, limit), opts, { limit });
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
    const sites = [...new Set(actors.map((a) => APIFY_JOB_ACTORS[KEY_OF[a]].site))].map((s) => (s === 'indeed' ? 'Indeed' : 'LinkedIn')).join(' + ');
    const note = [`${sites} via Apify (${parts.join(', ')})`, isOwnKey(opts, 'APIFY_TOKEN') ? 'your token' : '', errors.length ? `failed: ${errors.join('; ')}` : '']
      .filter(Boolean).join(' · ');
    return { items, note };
  },
  map(j) {
    const withApply = (job, apply, from, type) => ({
      ...job, ...(apply && { companyUrl: apply, applyFrom: from }), ...(type && { applyType: type }),
    });
    if (j._actor === 'scraper') {
      const url = j.jobUrl || liJobUrl(j.jobId);
      if (!url || !(j.jobTitle || j.title)) throw new Error('no link');
      const description = plain(j.jobDescription || j.descriptionText || '');
      const location = j.location || '';
      const salaryText = Array.isArray(j.salaryInfo) ? j.salaryInfo.filter(Boolean).join(' - ') : String(j.salaryInfo || '');
      const pay = parseSalary(salaryText);
      const work = SCRAPER_WORK[String(Array.isArray(j.workType) ? j.workType[0] : j.workType || '').toLowerCase()];
      const apply = String(j.applyType || '').toUpperCase() === 'EASY_APPLY' ? '' : ownApply(j.applyUrl);
      return withApply({
        source: 'apify', via: 'linkedin-scraper', id: `apify:li:${j.jobId || url}`,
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
      const url = onLinkedIn(j.job_url) ? j.job_url : liJobUrl(j.job_id);
      if (!url || !j.job_title) throw new Error('no link');
      const description = plain(j.job_description || j.job_description_raw_html || '');
      const location = j.location || '';
      const salaryText = String(j.salary_range || '');
      const pay = parseSalary(salaryText);
      return withApply({
        source: 'apify', via: 'linkedin-rapid', id: `apify:li:${j.job_id || url}`,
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
      const url = onLinkedIn(j.jobUrl) ? j.jobUrl.replace(/\?.*$/, '') : liJobUrl(j.jobId);
      const title = j.jobTitle || j.title || r.jobTitle || r.title;
      if (!url || !title) throw new Error('no link');
      const description = d?.description || '';
      const location = j.location || r.location || '';
      const salaryText = typeof r.salary === 'string' ? r.salary : String(r.salaryText || r.salaryRange || '');
      const pay = parseSalary(salaryText);
      const type = String(r.applyType || j.applyType || '').toLowerCase();
      const apply = d ? d.apply || (type === 'linkedin' ? '' : ownApply(r.externalApplyUrl)) : ownApply(j.externalApplyUrl);
      return withApply({
        source: 'apify', via: 'linkedin-search', id: `apify:li:${j.jobId || url}`,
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
    // fantastic-jobs Advanced LinkedIn Job Search API: Active Jobs DB fields (fantastic.map) + LinkedIn's
    const job = fantastic.map(j);
    const liUrl = onLinkedIn(j.url) ? j.url : j.linkedin_id ? liJobUrl(j.linkedin_id) : j.url;
    const apply = j.direct_apply ? '' : ownApply(j.external_apply_url) || ownApply(j.url);
    return {
      ...job, source: 'apify', via: 'linkedin-api', id: `apify:li:${j.linkedin_id || j.id || liUrl}`, url: liUrl,
      title: decodeEntities(String(j.title || '')).trim(), company: j.organization || j.company || '',
      ...(apply && { companyUrl: apply, applyFrom: 'linkedin' }),
      applyType: j.direct_apply ? 'EASY_APPLY' : apply ? 'EXTERNAL' : undefined,
    };
  },
};

export const KEY_APIS = { fantastic, jooble, apify };
