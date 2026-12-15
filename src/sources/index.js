// Each source exports: { name, needsKey?, fetch(opts) -> raw[], map(raw) -> Job }
// A Job is: { source, id, title, company, url, location, workType, tags[],
//             salaryMin, salaryMax, salaryText, currency, postedAt, description }
//
// All sources are public JSON APIs (no HTML scraping). Each one fails on its own
// without stopping the others.

import { getJson, sleep } from './http.js';
import { detectWorkType, parseSalary, toNum } from '../normalize.js';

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
export const himalayas = {
  name: 'himalayas',
  async fetch({ maxPages = 3 }) {
    const out = [];
    for (let p = 0; p < maxPages; p++) {
      const data = await getJson(`https://himalayas.app/jobs/api?limit=20&offset=${p * 20}`);
      const jobs = data.jobs || [];
      out.push(...jobs);
      if (jobs.length < 20) break;
      await sleep(500);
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
      location: (j.locationRestrictions || []).join(', ') || 'Remote',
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
      title: j.jobTitle,
      company: j.companyName,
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
export const adzuna = {
  name: 'adzuna',
  byKeyword: true,
  needsKey: true,
  enabled: () => Boolean(process.env.ADZUNA_APP_ID && process.env.ADZUNA_APP_KEY),
  async fetch({ stack, country = 'us', salaryMin, maxPages = 2 }) {
    const { ADZUNA_APP_ID: id, ADZUNA_APP_KEY: key } = process.env;
    const out = [];
    for (const term of stack) {
      for (let p = 1; p <= maxPages; p++) {
        const qs = new URLSearchParams({
          app_id: id, app_key: key, what: term, results_per_page: '50', 'content-type': 'application/json',
        });
        if (salaryMin) qs.set('salary_min', String(salaryMin));
        const data = await getJson(`https://api.adzuna.com/v1/api/jobs/${country}/search/${p}?${qs}`);
        const res = data.results || [];
        out.push(...res);
        if (res.length < 50) break;
        await sleep(500);
      }
    }
    return out;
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

export const ALL_SOURCES = { remotive, remoteok, arbeitnow, himalayas, jobicy, themuse, adzuna };

// Sources that only list remote jobs — skipped automatically when you ask for onsite/hybrid only.
export const REMOTE_ONLY = new Set(['remotive', 'remoteok', 'himalayas', 'jobicy']);
