// Job-search APIs that need a key, each with an official, documented API (no scraping, no resold LinkedIn /
// Indeed / Glassdoor data). Customers can add their own key in Settings → Gmail & account (user-keys.js); the
// server's key comes from .env. Formats from each service's docs (researched 2026-12-20); NOT yet tested against
// the live APIs (no keys here). Mocked in dev/mock-fetch.js.
//
//   fantastic  Active Jobs DB by Fantastic.jobs: company career sites and hiring systems (Workday, Greenhouse,
//              Lever… 76 ATSs), refreshed hourly. Billed per job returned, so one small request per search.
//   usajobs    USAJOBS: the US government's official job feed (federal jobs). Key + the email it was issued to.
//   jooble     Jooble: jobs from many US sites; the jooble.org key covers the US only, 100 requests a day.
//   findwork   Findwork.dev: software developer jobs (remote and on-site).
//   apify      Apify: runs a job-data actor through Apify's official API (default: Fantastic.jobs' Career Site Job
//              Listing actor = the same career-site / ATS jobs as Active Jobs DB, paid from the Apify account's credit).

import { getJson, sleep } from './http.js';
import { detectWorkType, parseSalary, toNum, decodeEntities } from '../normalize.js';
import { apiKey, isOwnKey, usage, KEYS } from './keys.js';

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
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'FANTASTIC_JOBS_API_KEY')),
  keyHint: 'FANTASTIC_JOBS_API_KEY (fantastic.jobs)',
  cacheKey: (o) => `${o.days && o.days <= 1 ? '24h' : '7d'}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}`,
  async fetch(opts) {
    const { stack, country = 'us', days } = opts;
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

// ---------------------------------------------------------------- USAJOBS (official US federal jobs)
// GET https://data.usajobs.gov/api/search?Keyword=…&ResultsPerPage=…&Page=…  Headers: Host, User-Agent = the email the
// key was issued to, Authorization-Key. US jobs only.
const USA_RATE = { PA: 1, PH: 2080, PD: 260, PW: 52, BW: 26, PM: 12, SM: 24 };
/** The key and its email: the customer's pair, else the server's, else null. */
export function usajobsCreds(opts) {
  const own = opts?.[KEYS];
  if (own?.USAJOBS_API_KEY && own?.USAJOBS_EMAIL) return { key: own.USAJOBS_API_KEY, email: own.USAJOBS_EMAIL, own: true };
  const { USAJOBS_API_KEY: key, USAJOBS_EMAIL: email } = process.env;
  return key && email ? { key, email, own: false } : null;
}
export const usajobsHeaders = ({ key, email }) => ({ Host: 'data.usajobs.gov', 'User-Agent': email, 'Authorization-Key': key });
export const usajobs = {
  name: 'usajobs',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(usajobsCreds(opts)),
  keyHint: 'USAJOBS_API_KEY + USAJOBS_EMAIL (developer.usajobs.gov)',
  cacheKey: (o) => `${o.days || ''}|${remoteOnly(o) ? 'remote' : ''}`,
  async fetch(opts) {
    const { stack, country = 'us', days, maxPages = 2 } = opts;
    if (country !== 'us') return { items: [], note: 'USAJOBS lists US government jobs only' };
    const creds = usajobsCreds(opts);
    const out = [];
    for (const term of stack.slice(0, 6)) {
      for (let page = 1; page <= Math.min(maxPages, 3); page++) {
        const qs = new URLSearchParams({ Keyword: term, ResultsPerPage: '100', Page: String(page) });
        if (days) qs.set('DatePosted', String(Math.min(days, 60)));
        if (remoteOnly(opts)) qs.set('RemoteIndicator', 'True');
        const data = await getJson(`https://data.usajobs.gov/api/search?${qs}`, {
          headers: usajobsHeaders(creds), timeoutMs: 30000, ...usage(opts, 'USAJOBS_API_KEY'),
        });
        const items = data.SearchResult?.SearchResultItems || [];
        out.push(...items);
        if (items.length < 100 || page >= Number(data.SearchResult?.UserArea?.NumberOfPages || 1)) break;
        await sleep(300);
      }
    }
    return creds.own ? { items: out, note: 'your key' } : out;
  },
  map(item) {
    const d = item.MatchedObjectDescriptor || {};
    const pay = (d.PositionRemuneration || [])[0] || {};
    const mult = USA_RATE[pay.RateIntervalCode] ?? 1;
    const details = d.UserArea?.Details || {};
    const location = d.PositionLocationDisplay || (d.PositionLocation || []).map((l) => l.LocationName).filter(Boolean).join('; ');
    const description = [details.JobSummary, d.QualificationSummary].filter(Boolean).join('\n\n');
    const remote = details.RemoteIndicator === true || /\bremote\b/i.test(location);
    return {
      source: 'usajobs',
      id: `usajobs:${d.PositionID || item.MatchedObjectId}`,
      title: d.PositionTitle,
      company: [d.OrganizationName, d.DepartmentName && d.DepartmentName !== d.OrganizationName ? d.DepartmentName : ''].filter(Boolean).join(' · '),
      url: d.PositionURI || (d.ApplyURI || [])[0],
      location,
      countries: ['us'],
      workType: detectWorkType({ title: d.PositionTitle, location, description, hint: remote ? 'remote' : undefined }),
      tags: [...(d.JobCategory || []).map((c) => c.Name), ...(d.PositionSchedule || []).map((s) => s.Name)].filter(Boolean),
      salaryMin: yearly(pay.MinimumRange, mult),
      salaryMax: yearly(pay.MaximumRange, mult),
      salaryText: '',
      postedAt: iso(d.PublicationStartDate),
      description,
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
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'JOOBLE_API_KEY')),
  keyHint: 'JOOBLE_API_KEY (jooble.org/api/about)',
  cacheKey: (o) => (remoteOnly(o) ? 'remote' : ''),
  async fetch(opts) {
    const { stack, country = 'us', maxPages = 2 } = opts;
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

// ---------------------------------------------------------------- Findwork.dev (developer jobs)
// GET https://findwork.dev/api/jobs/?search=…&sort_by=date[&remote=true]  Authorization: Token <key>
// -> { count, next, results: [...] } (next = the next page's URL).
export const findwork = {
  name: 'findwork',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'FINDWORK_API_KEY')),
  keyHint: 'FINDWORK_API_KEY (findwork.dev/developers)',
  cacheKey: (o) => (remoteOnly(o) ? 'remote' : ''),
  async fetch(opts) {
    const { stack, maxPages = 2 } = opts;
    const key = apiKey(opts, 'FINDWORK_API_KEY');
    const out = [];
    for (const term of stack.slice(0, 6)) {
      const qs = new URLSearchParams({ search: term, sort_by: 'date' });
      if (remoteOnly(opts)) qs.set('remote', 'true');
      let next = `https://findwork.dev/api/jobs/?${qs}`;
      for (let page = 1; next && page <= Math.min(maxPages, 3); page++) {
        // only follow `next` links on findwork.dev itself (the key goes with them)
        if (!/^https:\/\/findwork\.dev\/api\//.test(next)) break;
        const data = await getJson(next, { headers: { Authorization: `Token ${key}` }, timeoutMs: 30000, ...usage(opts, 'FINDWORK_API_KEY') });
        out.push(...(data.results || []));
        next = data.next;
        if (next) await sleep(300);
      }
    }
    return isOwnKey(opts, 'FINDWORK_API_KEY') ? { items: out, note: 'your key' } : out;
  },
  map(j) {
    const description = plain(j.text);
    const location = j.location || (j.remote ? 'Remote' : '');
    return {
      source: 'findwork',
      id: `findwork:${j.id}`,
      title: j.role,
      company: j.company_name,
      url: j.url,
      location,
      workType: detectWorkType({ title: j.role, location, description, hint: j.remote ? 'remote' : undefined }),
      tags: [...(Array.isArray(j.keywords) ? j.keywords : []), j.employment_type].filter(Boolean),
      salaryMin: null,
      salaryMax: null,
      salaryText: '',
      postedAt: iso(j.date_posted),
      description,
    };
  },
};

// ---------------------------------------------------------------- Apify (actors run through Apify's API)
// POST https://api.apify.com/v2/acts/<user~actor>/run-sync-get-dataset-items?timeout=…&maxItems=…
// Authorization: Bearer <token>; the JSON body is the actor's input; answers the run's dataset items (a JSON array).
// The sync endpoint waits at most 300 s (then 408). Default actor fantastic-jobs~career-site-job-listing-api:
// company career sites and ATSs (Greenhouse, Lever, Workday, Ashby…) with the Active Jobs DB fields (so
// fantastic.map reads them), paid per job (about $4 per 1,000 from the Apify account's credit; the free plan has
// $5 a month). So ONE run per search, all skills in `titleSearch`, at most APIFY_JOBS_LIMIT jobs (default 50; deep
// 100; the actor's minimum is 10). APIFY_ACTOR may name another actor with that output format. Actors that scrape
// job boards (LinkedIn, Indeed, Glassdoor, ZipRecruiter, Dice…) are refused: their terms forbid scraping, and
// this service only uses official data.
export const APIFY_DEFAULT_ACTOR = 'fantastic-jobs~career-site-job-listing-api';
const SCRAPED_BOARDS = /linked-?in|indeed|glassdoor|zip-?recruiter|\bdice\b|lensa|monster|careerbuilder|simplyhired|jobgether|wellfound|angel-?list|upwork|jobright|google-?jobs/i;
/** The actor to run ('user~name' or an actor ID) as { actor }, or { error } when it can't be used. */
export function apifyActor(name = process.env.APIFY_ACTOR) {
  const a = String(name || '').trim().replace('/', '~') || APIFY_DEFAULT_ACTOR;
  if (!/^[\w.-]{1,63}~[\w.-]{1,63}$|^[A-Za-z0-9]{17}$/.test(a)) return { error: `APIFY_ACTOR "${a.slice(0, 80)}" is not an actor name (user~actor)` };
  if (SCRAPED_BOARDS.test(a)) return { error: `the Apify actor ${a} scrapes a job board that forbids it; use ${APIFY_DEFAULT_ACTOR}` };
  return { actor: a };
}
const apTerm = (t) => String(t).replace(/["'():*&|!<>]/g, ' ').replace(/\s+/g, ' ').trim();
export const apify = {
  name: 'apify',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'APIFY_TOKEN')),
  keyHint: 'APIFY_TOKEN (console.apify.com → Settings → API & Integrations)',
  cacheKey: (o) => `${apifyActor().actor || ''}|${o.days && o.days <= 1 ? '24h' : '7d'}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}`,
  async fetch(opts) {
    const { stack, country = 'us', days } = opts;
    const { actor, error } = apifyActor();
    if (error) throw new Error(error);
    const limit = Math.min(Math.max(Number(process.env.APIFY_JOBS_LIMIT) || (opts.deep ? 100 : 50), 10), 1000);
    const input = {
      timeRange: days && days <= 1 ? '24h' : '7d',
      limit,
      titleSearch: [...new Set(stack.slice(0, 8).map(apTerm).filter(Boolean))],
      descriptionType: 'text',
    };
    if (COUNTRY_NAME[country]) input.locationSearch = [COUNTRY_NAME[country]];
    if (remoteOnly(opts)) input.aiWorkArrangementFilter = ['Remote OK', 'Remote Solely'];
    const qs = new URLSearchParams({ timeout: '120', maxItems: String(limit), clean: 'true' });
    const data = await getJson(`https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?${qs}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey(opts, 'APIFY_TOKEN')}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      timeoutMs: 130000, // the run stops after 120 s (a slow run must not hold the whole search)
      retries: 0, // a retried run is billed again
      ...usage(opts, 'APIFY_TOKEN'),
    });
    const items = (Array.isArray(data) ? data : data.items || data.data?.items || []).filter((j) => j && j.url && j.title);
    const note = [isOwnKey(opts, 'APIFY_TOKEN') ? 'your token' : '', actor !== APIFY_DEFAULT_ACTOR ? actor : ''].filter(Boolean).join(' · ');
    return note ? { items, note } : items;
  },
  map(j) {
    const job = fantastic.map(j);
    return { ...job, source: 'apify', id: `apify:${j.id ?? j.url}`, title: decodeEntities(String(j.title || '')).trim(), company: j.organization || j.company || '' };
  },
};

export const KEY_APIS = { fantastic, usajobs, jooble, findwork, apify };
