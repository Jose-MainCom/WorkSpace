// Each source exports: { name, byKeyword?, needsKey?, wideOnly?, enabled?(), keyHint?, cacheKey?(opts),
//                        fetch(opts) -> raw[], map(raw) -> Job }
// A Job is: { source, id, title, company, url, links?[{ url, via }], location, workType, tags[],
//             salaryMin, salaryMax, salaryText, currency, postedAt, description }
// `links` holds every apply link an aggregator knows for the same job (Indeed, ZipRecruiter,
// LinkedIn, company site…); filterJobs picks the one on the most preferred platform.
//
// All sources are public JSON APIs (no HTML scraping). Each one fails on its own
// without stopping the others.

import { getJson, sleep } from './http.js';
import { detectWorkType, parseSalary, relativeDate, toNum, countriesIn, countryCode, decodeEntities } from '../normalize.js';
import { boards } from './boards.js';
import { blockedPublishers } from '../blocked-sites.js';
import { websearch } from './websearch.js';
import { adzunaCreds, apiKey, usage } from './keys.js';
import { KEY_APIS } from './key-apis.js';
import { sharedSource as shared } from '../shared-links.js';

const iso = (d) => {
  if (d == null || d === '') return null;
  const n = typeof d === 'number' && d < 1e12 ? d * 1000 : d; // unix seconds -> ms
  const t = new Date(n);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};

function salaryFrom(minV, maxV, text) {
  let min = toNum(minV);
  let max = toNum(maxV);
  if (min == null && max == null && text) ({ min, max } = parseSalary(text));
  return { salaryMin: min, salaryMax: max };
}

// ---------------------------------------------------------------- Remotive
export const remotive = {
  name: 'remotive',
  byKeyword: true,
  async fetch({ stack }) {
    const out = [];
    for (const term of stack) {
      const data = await getJson(`https://remotive.com/api/remote-jobs?search=${encodeURIComponent(term)}`);
      out.push(...(data.jobs || []));
      await sleep(500);
    }
    return out;
  },
  map(j) {
    return {
      source: 'remotive',
      id: `remotive:${j.id}`,
      title: j.title,
      company: j.company_name,
      url: j.url,
      location: j.candidate_required_location || 'Remote',
      workType: detectWorkType({ title: j.title, location: j.candidate_required_location, hint: 'remote' }),
      tags: j.tags || [],
      ...salaryFrom(null, null, j.salary),
      salaryText: j.salary || '',
      postedAt: iso(j.publication_date),
      description: j.description || '',
    };
  },
};

// ---------------------------------------------------------------- RemoteOK
export const remoteok = {
  name: 'remoteok',
  async fetch() {
    const data = await getJson('https://remoteok.com/api');
    return Array.isArray(data) ? data.filter((x) => x && x.id) : []; // first item is a legal notice
  },
  map(j) {
    return {
      source: 'remoteok',
      id: `remoteok:${j.id}`,
      title: j.position || j.title,
      company: j.company,
      url: j.url || j.apply_url,
      location: j.location || 'Remote',
      workType: 'remote',
      tags: j.tags || [],
      ...salaryFrom(j.salary_min, j.salary_max),
      salaryText: '',
      postedAt: iso(j.date || j.epoch),
      description: j.description || '',
    };
  },
};

// ---------------------------------------------------------------- Arbeitnow (mostly Europe, mixed work types)
export const arbeitnow = {
  name: 'arbeitnow',
  async fetch({ maxPages = 3 }) {
    const out = [];
    for (let p = 1; p <= maxPages; p++) {
      const data = await getJson(`https://www.arbeitnow.com/api/job-board-api?page=${p}`);
      out.push(...(data.data || []));
      if (!data.links?.next) break;
      await sleep(500);
    }
    return out;
  },
  map(j) {
    return {
      source: 'arbeitnow',
      id: `arbeitnow:${j.slug}`,
      title: j.title,
      company: j.company_name,
      url: j.url,
      location: j.location || '',
      // Arbeitnow is a European board (mostly Germany): a location that names no country is in Germany,
      // so a "Berlin-Mitte" or "Remote" job doesn't show up in a United States search.
      countries: countriesIn(j.location).length ? countriesIn(j.location) : ['de'],
      workType: detectWorkType({
        title: j.title, location: j.location, description: j.description,
        hint: j.remote ? 'remote' : undefined,
      }),
      tags: [...(j.tags || []), ...(j.job_types || [])],
      salaryMin: null, salaryMax: null, salaryText: '',
      postedAt: iso(j.created_at),
      description: j.description || '',
    };
  },
};

// ---------------------------------------------------------------- Himalayas (remote)
// Its search API (q, country, page; 20 a page, best match first) finds jobs for any skill; the plain
// /jobs/api feed only has the newest few dozen of every kind.
export const himalayas = {
  name: 'himalayas',
  byKeyword: true,
  async fetch({ stack, country, maxPages = 3 }) {
    const out = [];
    for (const term of stack) {
      for (let page = 1; page <= maxPages; page++) {
        const qs = new URLSearchParams({ q: term, page: String(page) });
        if (country) qs.set('country', country.toUpperCase());
        const data = await getJson(`https://himalayas.app/jobs/api/search?${qs}`);
        const jobs = data.jobs || [];
        out.push(...jobs);
        if (jobs.length < 20 || page * 20 >= (data.totalCount ?? Infinity)) break;
        await sleep(400);
      }
    }
    return out;
  },
  map(j) {
    return {
      source: 'himalayas',
      id: `himalayas:${j.guid || j.applicationLink}`,
      title: j.title,
      company: j.companyName,
      url: j.applicationLink || j.guid,
      // "Remote (US, Canada)"; a long list of allowed countries is shortened, its countries kept for the filter
      location: himalayasPlace(j.locationRestrictions),
      ...((j.locationRestrictions || []).length && { countries: [...new Set(j.locationRestrictions.map(countryCode).filter(Boolean))] }),
      workType: 'remote',
      tags: [...(j.categories || []), ...(j.parentCategories || [])],
      ...salaryFrom(j.minSalary, j.maxSalary),
      currency: j.currency || '',
      salaryText: '',
      postedAt: iso(j.pubDate),
      description: j.description || j.excerpt || '',
    };
  },
};

function himalayasPlace(list = []) {
  if (!list.length) return 'Remote';
  if (list.length <= 3) return list.join(', ');
  const us = list.includes('United States') ? 'United States + ' : '';
  return `Remote (${us}${list.length - (us ? 1 : 0)} countries)`;
}

// ---------------------------------------------------------------- Jobicy (remote)
export const jobicy = {
  name: 'jobicy',
  byKeyword: true,
  async fetch({ stack }) {
    const out = [];
    for (const term of stack) {
      const tag = encodeURIComponent(term.toLowerCase());
      const data = await getJson(`https://jobicy.com/api/v2/remote-jobs?count=50&tag=${tag}`);
      out.push(...(data.jobs || []));
      await sleep(500);
    }
    return out;
  },
  map(j) {
    return {
      source: 'jobicy',
      id: `jobicy:${j.id}`,
      title: decodeEntities(j.jobTitle || ''),
      company: decodeEntities(j.companyName || ''), // "Mom&#8217;s Meals"
      url: j.url,
      location: j.jobGeo || 'Remote',
      workType: 'remote',
      tags: [].concat(j.jobIndustry || [], j.jobType || []),
      ...salaryFrom(j.annualSalaryMin, j.annualSalaryMax),
      currency: j.salaryCurrency || '',
      salaryText: '',
      postedAt: iso(j.pubDate),
      description: j.jobDescription || j.jobExcerpt || '',
    };
  },
};

// ---------------------------------------------------------------- The Muse (US-heavy, mixed work types)
export const themuse = {
  name: 'themuse',
  async fetch({ maxPages = 3 }) {
    const out = [];
    for (let p = 0; p < maxPages; p++) {
      const data = await getJson(
        `https://www.themuse.com/api/public/jobs?category=Software%20Engineering&page=${p}`);
      out.push(...(data.results || []));
      if (p + 1 >= (data.page_count ?? 0)) break;
      await sleep(500);
    }
    return out;
  },
  map(j) {
    const location = (j.locations || []).map((l) => l.name).join('; ');
    return {
      source: 'themuse',
      id: `themuse:${j.id}`,
      title: j.name,
      company: j.company?.name,
      url: j.refs?.landing_page,
      location,
      workType: detectWorkType({ title: j.name, location, description: j.contents }),
      tags: (j.categories || []).map((c) => c.name),
      salaryMin: null, salaryMax: null, salaryText: '',
      postedAt: iso(j.publication_date),
      description: j.contents || '',
    };
  },
};

// ---------------------------------------------------------------- Adzuna (needs free API key; best for onsite/hybrid)
const ADZUNA_COUNTRIES = new Set('at au be br ca ch de es fr gb in it mx nl nz pl sg us za'.split(' '));
export const adzuna = {
  name: 'adzuna',
  byKeyword: true,
  needsKey: true,
  userKey: true, // customers can add their own Adzuna key in Settings
  enabled: (opts) => Boolean(adzunaCreds(opts)),
  keyHint: 'ADZUNA_APP_ID / ADZUNA_APP_KEY',
  cacheKey: (o) => String(o.salaryMin || ''),
  async fetch(opts) {
    const { stack, country = 'us', salaryMin, maxPages = 2 } = opts;
    if (!ADZUNA_COUNTRIES.has(country)) return { items: [], note: `Adzuna doesn't cover "${country}"` };
    const { id, key, own } = adzunaCreds(opts);
    const out = [];
    for (const term of stack) {
      for (let p = 1; p <= maxPages; p++) {
        const qs = new URLSearchParams({
          app_id: id, app_key: key, what: term, results_per_page: '50', 'content-type': 'application/json',
        });
        if (salaryMin) qs.set('salary_min', String(salaryMin));
        const data = await getJson(`https://api.adzuna.com/v1/api/jobs/${country}/search/${p}?${qs}`, usage(opts, 'ADZUNA_APP_KEY'));
        const res = data.results || [];
        out.push(...res);
        if (res.length < 50) break;
        await sleep(500);
      }
    }
    return own ? { items: out, note: 'your key' } : out;
  },
  map(j) {
    const location = j.location?.display_name || '';
    return {
      source: 'adzuna',
      id: `adzuna:${j.id}`,
      title: j.title,
      company: j.company?.display_name,
      url: j.redirect_url,
      location,
      workType: detectWorkType({ title: j.title, location, description: j.description }),
      tags: [j.category?.label, j.contract_time].filter(Boolean),
      ...salaryFrom(j.salary_min, j.salary_max),
      salaryText: '',
      postedAt: iso(j.created),
      description: j.description || '',
    };
  },
};

// ---------------------------------------------------------------- Google for Jobs aggregators
// Indeed and ZipRecruiter have no public search API and forbid scraping. Google for Jobs
// indexes their listings, and these two paid-with-free-tier APIs return Google's results
// as JSON, with the job's apply links on Indeed, ZipRecruiter, LinkedIn, etc.

// Shared helpers for the two Google for Jobs adapters.
const searchQuery = (term) => `${term} developer`;
const remoteOnly = (o) => o.workTypes?.length === 1 && o.workTypes[0] === 'remote';
const PERIOD_MULT = { HOUR: 2080, DAY: 260, WEEK: 52, MONTH: 12, YEAR: 1 };

// JSearch (RapidAPI). Free tier ~200 requests/month; one request per stack item per search.
export const jsearch = {
  name: 'jsearch',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'JSEARCH_API_KEY')),
  keyHint: 'JSEARCH_API_KEY',
  cacheKey: (o) => `${o.days || ''}|${remoteOnly(o) ? 'remote' : ''}|${o.deep ? 'deep' : ''}`,
  async fetch(opts) {
    const { stack, country = 'us', maxPages = 3, days } = opts;
    // Deep searches also ask for "<skill> engineer": Google for Jobs matches titles, and many are "Engineer".
    const queries = stack.flatMap((term) => (opts.deep ? [searchQuery(term), `${term} engineer`] : [searchQuery(term)]));
    const host = process.env.JSEARCH_HOST || 'jsearch.p.rapidapi.com';
    const datePosted = !days ? 'all' : days <= 1 ? 'today' : days <= 3 ? '3days' : days <= 7 ? 'week' : days <= 30 ? 'month' : 'all';
    const out = [];
    for (const query of queries) {
      const qs = new URLSearchParams({
        query, page: '1', num_pages: String(maxPages), country, date_posted: datePosted,
        exclude_job_publishers: blockedPublishers(),
      });
      if (remoteOnly(opts)) qs.set('work_from_home', 'true');
      const data = await getJson(`https://${host}/search?${qs}`, {
        headers: { 'x-rapidapi-key': apiKey(opts, 'JSEARCH_API_KEY'), 'x-rapidapi-host': host },
        timeoutMs: 30000,
        ...usage(opts, 'JSEARCH_API_KEY'),
      });
      out.push(...(data.data || []));
      await sleep(300);
    }
    return out;
  },
  map(j) {
    const location = j.job_location || [j.job_city, j.job_state, j.job_country].filter(Boolean).join(', ');
    const mult = PERIOD_MULT[String(j.job_salary_period || 'YEAR').toUpperCase()] ?? 1;
    const scale = (v) => (toNum(v) == null ? null : toNum(v) * mult);
    return {
      source: 'jsearch',
      id: `jsearch:${j.job_id}`,
      title: j.job_title,
      company: j.employer_name,
      url: j.job_apply_link || j.job_google_link,
      links: (j.apply_options || []).map((o) => ({ url: o.apply_link, via: o.publisher })),
      location: location || (j.job_is_remote ? 'Remote' : ''),
      workType: detectWorkType({
        title: j.job_title, location, description: j.job_description,
        hint: j.job_is_remote ? 'remote' : undefined,
      }),
      tags: [j.job_employment_type].filter(Boolean),
      salaryMin: scale(j.job_min_salary),
      salaryMax: scale(j.job_max_salary),
      salaryText: '',
      postedAt: iso(j.job_posted_at_datetime_utc || j.job_posted_at_timestamp),
      description: j.job_description || '',
    };
  },
};

// SerpApi Google Jobs. Free tier ~100–250 searches/month; one search per stack item per page.
const SERP_LOCATION = {
  us: 'United States', ca: 'Canada', gb: 'United Kingdom', ie: 'Ireland', de: 'Germany', fr: 'France',
  nl: 'Netherlands', es: 'Spain', pt: 'Portugal', pl: 'Poland', se: 'Sweden', ch: 'Switzerland',
  in: 'India', sg: 'Singapore', au: 'Australia', nz: 'New Zealand', br: 'Brazil', mx: 'Mexico',
};
export const serpapi = {
  name: 'serpapi',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'SERPAPI_KEY')),
  keyHint: 'SERPAPI_KEY',
  async fetch(opts) {
    const { stack, country = 'us', maxPages = 3 } = opts;
    const out = [];
    for (const term of stack) {
      let token = '';
      for (let p = 0; p < maxPages; p++) {
        const qs = new URLSearchParams({
          engine: 'google_jobs', q: searchQuery(term), gl: country, hl: 'en', api_key: apiKey(opts, 'SERPAPI_KEY'),
        });
        if (SERP_LOCATION[country]) qs.set('location', SERP_LOCATION[country]);
        if (token) qs.set('next_page_token', token);
        const data = await getJson(`https://serpapi.com/search.json?${qs}`, { timeoutMs: 30000, ...usage(opts, 'SERPAPI_KEY') });
        out.push(...(data.jobs_results || []));
        token = data.serpapi_pagination?.next_page_token;
        if (!token) break;
        await sleep(300);
      }
    }
    return out;
  },
  map(j) {
    const ext = j.detected_extensions || {};
    const extText = (j.extensions || []).join(' ');
    const links = (j.apply_options || []).map((o) => ({ url: o.link, via: o.title }));
    return {
      source: 'serpapi',
      id: `serpapi:${j.job_id}`,
      title: j.title,
      company: j.company_name,
      url: links[0]?.url || j.share_link,
      links,
      location: j.location || '',
      workType: detectWorkType({
        title: j.title, location: j.location, description: j.description,
        hint: ext.work_from_home || /work from home/i.test(extText) ? 'remote' : undefined,
      }),
      tags: [ext.schedule_type].filter(Boolean),
      ...salaryFrom(null, null, ext.salary),
      salaryText: ext.salary || '',
      postedAt: relativeDate(ext.posted_at),
      description: j.description || '',
    };
  },
};

// ---------------------------------------------------------------- ZipRecruiter (official publisher API)
// ZipRecruiter's terms forbid scraping; its job-search API is for approved partners
// (ZipRecruiter Publisher / Partner program). With such a key, set ZIPRECRUITER_API_KEY.
// Format from ZipRecruiter's publisher docs; NOT yet tested against the live API (no key here).
export const ziprecruiter = {
  name: 'ziprecruiter',
  byKeyword: true,
  needsKey: true,
  userKey: true,
  enabled: (opts) => Boolean(apiKey(opts, 'ZIPRECRUITER_API_KEY')),
  keyHint: 'ZIPRECRUITER_API_KEY — ZipRecruiter partner program',
  cacheKey: (o) => String(o.days || ''),
  async fetch(opts) {
    const { stack, country = 'us', maxPages = 3, days } = opts;
    if (!['us', 'ca'].includes(country)) return { items: [], note: 'ZipRecruiter covers the US and Canada only' };
    const out = [];
    for (const term of stack) {
      for (let page = 1; page <= maxPages; page++) {
        const qs = new URLSearchParams({
          search: searchQuery(term), location: country === 'ca' ? 'Canada' : 'United States',
          jobs_per_page: '100', page: String(page), api_key: apiKey(opts, 'ZIPRECRUITER_API_KEY'),
        });
        if (days) qs.set('days_ago', String(days));
        const data = await getJson(`https://api.ziprecruiter.com/jobs/v1?${qs}`, { timeoutMs: 30000, ...usage(opts, 'ZIPRECRUITER_API_KEY') });
        const jobs = data.jobs || [];
        out.push(...jobs);
        if (jobs.length < 100) break;
        await sleep(300);
      }
    }
    return out;
  },
  map(j) {
    const location = j.location || [j.city, j.state].filter(Boolean).join(', ');
    return {
      source: 'ziprecruiter',
      id: `ziprecruiter:${j.id}`,
      title: j.name,
      company: j.hiring_company?.name || j.company,
      url: j.url,
      location,
      workType: detectWorkType({ title: j.name, location, description: j.snippet }),
      tags: [j.industry_name, j.category].filter(Boolean),
      ...salaryFrom(j.salary_min_annual, j.salary_max_annual),
      salaryText: '',
      postedAt: iso(j.posted_time),
      description: j.snippet || '',
    };
  },
};

// shared: what other members' paid searches found (Settings → JobLink Shared), free
export const ALL_SOURCES = { boards, shared, jsearch, serpapi, websearch, ziprecruiter, ...KEY_APIS, remotive, remoteok, arbeitnow, himalayas, jobicy, themuse, adzuna };

// Sources that only list remote jobs — skipped automatically when you ask for onsite/hybrid only.
export const REMOTE_ONLY = new Set(['remotive', 'remoteok', 'himalayas', 'jobicy']);
