// Company job boards from the site DB (src/sites.js). Each ATS has a public JSON API:
//   Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee.
// Boards are fetched a few at a time, cached per board for BOARD_REFRESH_MINUTES and refreshed
// in the background. Only when no board has been loaded yet does a search wait (BOARD_WAIT_SECONDS).
// Searches also grow the DB: board links seen in other sources' jobs are added ("discovered"),
// and company names are tried as board names on the common ATSs ("guessed").

import { getJson, sleep } from './http.js';
import {
  detectWorkType, plainText, payRange, countriesIn, countryCode, toNum, normalizeUrl, decodeEntities,
} from '../normalize.js';
import { getStore, parseSiteRef, parseBoardUrl, boardsInText, siteId, ATS_NAMES } from '../sites.js';

const env = (k, d) => (process.env[k] != null && process.env[k] !== '' ? Number(process.env[k]) : d);
const REFRESH_MS = () => env('BOARD_REFRESH_MINUTES', 180) * 60_000;
const WAIT_MS = () => env('BOARD_WAIT_SECONDS', 10) * 1000;
const CONCURRENCY = () => env('BOARD_CONCURRENCY', 8);

// Only keep tech roles: the tool matches a tech stack, and this keeps memory small.
const TECH_TITLE = /engineer|developer|programmer|software|\bdev\b|front[- ]?end|back[- ]?end|full[- ]?stack|devops|\bsre\b|reliability|data scien|data analy|machine learning|\bml\b|\bai\b|architect|\bqa\b|quality assurance|\btest|automation|mobile|\bios\b|android|platform|infrastructure|security|\bweb\b|cloud|tech lead|technical lead|\bcto\b|database|\bdba\b|blockchain|game|embedded|firmware/i;

const iso = (d) => {
  if (d == null || d === '') return null;
  const t = new Date(typeof d === 'string' ? d.replace(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) UTC$/, '$1T$2Z') : d);
  return Number.isNaN(t.getTime()) ? null : t.toISOString();
};
const uniq = (a) => [...new Set(a.filter(Boolean))];
const PERIOD = { hour: 2080, hourly: 2080, day: 260, week: 52, month: 12, monthly: 12, year: 1, yearly: 1, annual: 1 };
const periodMult = (p) => PERIOD[String(p || 'year').toLowerCase().replace(/^1 /, '').replace(/^per[- ]/, '').split(/[- ]/)[0]] ?? 1;

function job(site, fields) {
  const description = fields.description || '';
  let { salaryMin = null, salaryMax = null } = fields;
  if (salaryMin == null && salaryMax == null) ({ min: salaryMin, max: salaryMax } = payRange(description));
  const location = fields.location || '';
  return {
    source: 'boards',
    board: site.id,
    salaryText: '',
    tags: [],
    ...fields,
    id: `${site.id}:${fields.id}`,
    company: fields.company || site.company || site.token,
    location,
    workType: fields.workType || detectWorkType({ title: fields.title, location, description }),
    countries: uniq([...(fields.countries || []), ...countriesIn(location)]),
    salaryMin,
    salaryMax,
    description,
  };
}

const workplace = (v) => ({ remote: 'remote', hybrid: 'hybrid', onsite: 'onsite', 'on-site': 'onsite' }[String(v || '').toLowerCase().replace(/[\s_]/g, '')] || null);

// ---------------------------------------------------------------- one adapter per ATS
// fetch(token) -> { company?, items: raw[] };  map(raw, site) -> Job
export const ATS = {
  greenhouse: {
    async fetch(t) {
      const d = await getJson(`https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(t)}/jobs?content=true`, { timeoutMs: 30000 });
      return { items: d.jobs || [], company: d.jobs?.[0]?.company_name };
    },
    map: (j, site) => job(site, {
      id: j.id,
      title: j.title,
      company: j.company_name,
      url: j.absolute_url,
      location: j.location?.name,
      description: plainText(j.content),
      tags: (j.departments || []).map((d) => d.name),
      postedAt: iso(j.first_published || j.updated_at),
    }),
  },

  lever: {
    async fetch(t) {
      const d = await getJson(`https://api.lever.co/v0/postings/${encodeURIComponent(t)}?mode=json`, { timeoutMs: 30000 });
      return { items: Array.isArray(d) ? d : [] };
    },
    map: (j, site) => {
      const c = j.categories || {};
      const lists = (j.lists || []).map((l) => `${l.text}: ${plainText(l.content, 3000)}`).join(' ');
      const sr = j.salaryRange;
      const mult = periodMult(sr?.interval?.replace(/-(salary|wage)$/, ''));
      return job(site, {
        id: j.id,
        title: j.text,
        url: j.hostedUrl,
        location: (c.allLocations?.length ? c.allLocations : [c.location]).filter(Boolean).join('; '),
        workType: workplace(j.workplaceType),
        countries: [countryCode(j.country)],
        description: plainText(`${j.descriptionPlain || ''} ${lists} ${j.additionalPlain || ''}`),
        tags: [c.team, c.commitment].filter(Boolean),
        salaryMin: toNum(sr?.min) && toNum(sr.min) * mult,
        salaryMax: toNum(sr?.max) && toNum(sr.max) * mult,
        currency: sr?.currency || '',
        postedAt: iso(j.createdAt),
      });
    },
  },

  ashby: {
    async fetch(t) {
      const d = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(t)}?includeCompensation=true`, { timeoutMs: 30000 });
      return { items: (d.jobs || []).filter((j) => j.isListed !== false) };
    },
    map: (j, site) => {
      const sal = (j.compensation?.summaryComponents || []).find((c) => c.compensationType === 'Salary');
      const mult = periodMult(sal?.interval);
      const locs = [j.location, ...(j.secondaryLocations || []).map((l) => l.location)].filter(Boolean);
      const addrs = [j.address, ...(j.secondaryLocations || []).map((l) => l.address)];
      return job(site, {
        id: j.id,
        title: String(j.title || '').trim(),
        url: j.jobUrl,
        location: locs.join('; '),
        workType: workplace(j.workplaceType) || (j.isRemote ? 'remote' : null),
        countries: addrs.map((a) => countryCode(a?.postalAddress?.addressCountry)),
        description: plainText(j.descriptionPlain || j.descriptionHtml),
        tags: [j.department, j.team, j.employmentType].filter(Boolean),
        salaryMin: toNum(sal?.minValue) && toNum(sal.minValue) * mult,
        salaryMax: toNum(sal?.maxValue) && toNum(sal.maxValue) * mult,
        currency: sal?.currencyCode || '',
        postedAt: iso(j.publishedAt),
      });
    },
  },

  workable: {
    async fetch(t) {
      const d = await getJson(`https://apply.workable.com/api/v1/widget/accounts/${encodeURIComponent(t)}?details=true`, { timeoutMs: 30000 });
      return { items: d.jobs || [], company: d.name };
    },
    map: (j, site) => job(site, {
      id: j.shortcode,
      title: j.title,
      url: j.url || j.shortlink,
      location: (j.locations?.length
        ? j.locations.map((l) => [l.city, l.region, l.country].filter(Boolean).join(', '))
        : [[j.city, j.state, j.country].filter(Boolean).join(', ')]).join('; '),
      workType: j.telecommuting ? 'remote' : null,
      countries: (j.locations || []).map((l) => countryCode(l.countryCode)),
      description: plainText(j.description),
      tags: [j.department, j.function, j.employment_type].filter(Boolean),
      postedAt: iso(j.published_on || j.created_at),
    }),
  },

  smartrecruiters: {
    async fetch(t) {
      const items = [];
      for (let offset = 0; offset < 500; offset += 100) {
        const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(t)}/postings?limit=100&offset=${offset}`, { timeoutMs: 30000 });
        items.push(...(d.content || []));
        if (items.length >= (d.totalFound || 0) || !(d.content || []).length) break;
      }
      return { items, company: items[0]?.company?.name };
    },
    // The list API has no description, so stack matching uses the title and department.
    map: (j, site) => job(site, {
      id: j.id,
      title: j.name,
      company: j.company?.name,
      url: `https://jobs.smartrecruiters.com/${site.token}/${j.id}`,
      location: j.location?.fullLocation || [j.location?.city, j.location?.region].filter(Boolean).join(', '),
      workType: j.location?.remote ? 'remote' : j.location?.hybrid ? 'hybrid' : 'onsite',
      countries: [countryCode(j.location?.country)],
      tags: [j.department?.label, j.function?.label, j.typeOfEmployment?.label].filter(Boolean),
      postedAt: iso(j.releasedDate),
    }),
  },

  recruitee: {
    async fetch(t) {
      const d = await getJson(`https://${encodeURIComponent(t)}.recruitee.com/api/offers/`, { timeoutMs: 30000 });
      return { items: d.offers || [], company: d.offers?.[0]?.company_name };
    },
    map: (j, site) => {
      const mult = periodMult(j.salary?.period);
      return job(site, {
        id: j.id,
        title: j.title,
        company: j.company_name,
        url: j.careers_url,
        location: j.location || [j.city, j.country].filter(Boolean).join(', '),
        workType: j.remote ? 'remote' : j.hybrid ? 'hybrid' : j.on_site ? 'onsite' : null,
        countries: [countryCode(j.country_code), ...(j.locations || []).map((l) => countryCode(l.country_code))],
        description: plainText(`${j.description || ''} ${j.requirements || ''}`),
        tags: [j.department, ...(j.tags || [])].filter((x) => typeof x === 'string'),
        salaryMin: toNum(j.salary?.min) && toNum(j.salary.min) * mult,
        salaryMax: toNum(j.salary?.max) && toNum(j.salary.max) * mult,
        currency: j.salary?.currency || '',
        postedAt: iso(j.published_at || j.created_at),
      });
    },
  },
};

/** Fetch one board now. Returns { company, total, jobs } (tech jobs only). Throws on failure. */
export async function checkBoard(site, { all = false } = {}) {
  const adapter = ATS[site.ats];
  const { items, company } = await adapter.fetch(site.token);
  const s = { ...site, company: site.company || company || '' };
  const jobs = [];
  for (const raw of items) {
    try {
      const j = adapter.map(raw, s);
      if (j.title && j.url && (all || TECH_TITLE.test(j.title))) jobs.push(j);
    } catch { /* skip malformed item */ }
  }
  return { company: s.company, total: items.length, jobs };
}

// Every job on a board, not only the tech ones searches use: for finding one posting on its company's own board
// (a "Manager, HRBP" job found elsewhere). A few boards kept for 30 minutes (a big board is thousands of jobs).
const ALL_CACHE_BOARDS = () => env('BOARD_ALL_CACHE', 10);
const allCache = new Map(); // site id -> { jobs, at }
export async function boardAllJobs(site) {
  const e = allCache.get(site.id);
  if (e && Date.now() - e.at < 30 * 60_000) return e.jobs;
  const { jobs } = await limit(() => checkBoard(site, { all: true }));
  allCache.delete(site.id);
  allCache.set(site.id, { jobs, at: Date.now() });
  while (allCache.size > ALL_CACHE_BOARDS()) allCache.delete(allCache.keys().next().value);
  return jobs;
}

// ---------------------------------------------------------------- shared limiter + per-board cache
function limiter(getN) {
  let active = 0;
  const queue = [];
  const next = () => {
    if (active >= getN() || !queue.length) return;
    active++;
    const { fn, resolve, reject } = queue.shift();
    fn().then(resolve, reject).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve, reject) => { queue.push({ fn, resolve, reject }); next(); });
}
const limit = limiter(CONCURRENCY);
const guessLimit = limiter(() => 3); // background guessing never holds up board fetches for searches

const cache = new Map(); // site id -> { jobs, at, inflight }

function refresh(site) {
  const e = cache.get(site.id) || { jobs: null, at: 0, inflight: null };
  cache.set(site.id, e);
  if (e.inflight) return e.inflight;
  e.inflight = limit(async () => {
    const store = getStore();
    try {
      const r = await checkBoard(site);
      e.jobs = r.jobs;
      store.record(site.id, { count: r.jobs.length, total: r.total, company: r.company });
    } catch (err) {
      store.record(site.id, { error: err.message || String(err), status: err.status });
    } finally {
      e.at = Date.now();
      e.inflight = null;
    }
  });
  return e.inflight;
}

const timeout = (ms) => new Promise((r) => { const t = setTimeout(r, ms); t.unref?.(); });

/**
 * Jobs from every enabled board. Stale and new boards are fetched in the background.
 * If no board has been loaded yet (cold start), wait up to `waitMs` for them.
 */
export async function collectBoards({ waitMs = WAIT_MS() } = {}) {
  const sites = getStore().enabled();
  const now = Date.now();
  const firstTime = [];
  for (const site of sites) {
    const e = cache.get(site.id);
    if (!e || (!e.inflight && now - e.at > REFRESH_MS())) {
      const p = refresh(site);
      if (!e?.jobs) firstTime.push(p);
    } else if (!e.jobs && e.inflight) {
      firstTime.push(e.inflight);
    }
  }
  const anyReady = sites.some((s) => cache.get(s.id)?.jobs);
  if (firstTime.length && !anyReady) await Promise.race([Promise.allSettled(firstTime), timeout(waitMs)]);
  const cached = firstTime.length === 0;

  const jobs = [];
  let ready = 0;
  let pending = 0;
  for (const site of sites) {
    const e = cache.get(site.id);
    if (e?.jobs) { ready++; jobs.push(...e.jobs); } else if (e?.inflight) pending++;
  }
  return { jobs, ready, pending, total: sites.length, cached };
}

/** Start fetching every board (server start-up), without waiting. */
export function warmBoards() {
  for (const site of getStore().enabled()) refresh(site);
}

// ---------------------------------------------------------------- one job's full description

/** The job's own id in a board link: Greenhouse gh_jid or /jobs/123, Lever / Ashby UUIDs, SmartRecruiters 744000…-title. */
function jobIdInUrl(u) {
  let url;
  try { url = new URL(u); } catch { return ''; }
  if (url.searchParams.get('gh_jid')) return url.searchParams.get('gh_jid');
  const seg = url.pathname.split('/').filter(Boolean);
  for (const x of seg.slice(1).reverse()) {
    if (/^\d{4,}$/.test(x) || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x)) return x;
    const sr = x.match(/^(\d{6,})-/);
    if (sr) return sr[1];
  }
  return '';
}

/**
 * A queued job's full description from its company board's public JSON API (the board's job list, from the cache
 * when fresh, else fetched now; SmartRecruiters' list has no descriptions, so its single-posting API is asked).
 * Works for jobs found on a board and for board links found elsewhere (Google results). '' when the job isn't on
 * a Greenhouse / Lever / Ashby / Workable / SmartRecruiters / Recruitee board, or is gone.
 */
/** A board's jobs (tech roles), from the cache or fetched now when stale. */
export async function boardJobs(site) {
  let e = cache.get(site.id);
  if (!e?.jobs || Date.now() - e.at > REFRESH_MS()) {
    await refresh(site);
    e = cache.get(site.id);
  }
  return e?.jobs || [];
}

export async function boardDescription(job) {
  const ref = (job.board && parseSiteRef(job.board)) || parseBoardUrl(job.url);
  if (!ref) return '';
  const id = siteId(ref.ats, ref.token);
  const site = getStore().get(id) || { id, ats: ref.ats, token: ref.token, company: job.company || '' };
  const list = await boardJobs(site);
  const want = normalizeUrl(job.url);
  const tail = jobIdInUrl(job.url);
  const hit = list.find((j) => j.id === job.id || normalizeUrl(j.url) === want
    || (tail && (j.id.endsWith(`:${tail}`) || String(j.url).includes(tail))));
  if (hit?.description) return hit.description;
  if (site.ats === 'smartrecruiters' && (hit || tail)) {
    const pid = hit ? hit.id.split(':').pop() : tail;
    const d = await getJson(`https://api.smartrecruiters.com/v1/companies/${encodeURIComponent(site.token)}/postings/${encodeURIComponent(pid)}`, { timeoutMs: 15000, retries: 0 });
    const sec = d?.jobAd?.sections || {};
    // HTML on purpose: the caller (tailor.js cleanDescription) keeps its headings and lists as lines
    return ['companyDescription', 'jobDescription', 'qualifications', 'additionalInformation']
      .map((k) => sec[k]?.text && `<h3>${sec[k].title || ''}</h3>${sec[k].text}`).filter(Boolean).join('\n').slice(0, 20000);
  }
  return '';
}

export function boardCacheInfo(id) {
  const e = cache.get(id);
  return e ? { cachedJobs: e.jobs?.length ?? null, fetching: Boolean(e.inflight) } : null;
}

export function clearBoardCache() {
  cache.clear();
}

// ---------------------------------------------------------------- growing the DB

/** Add boards linked from jobs of other sources. Returns the new sites. */
export function discoverFromJobs(jobs) {
  const store = getStore();
  const found = new Map();
  for (const j of jobs) {
    if (j.source === 'boards') continue;
    const refs = [j.url, ...(j.links || []).map((l) => l.url)].map(parseSiteRef).filter(Boolean);
    refs.push(...boardsInText(j.description));
    for (const r of refs) {
      if (!store.has(r.ats, r.token)) found.set(siteId(r.ats, r.token), { ...r, company: j.company || '' });
    }
  }
  const added = [];
  for (const r of found.values()) {
    const { site, added: isNew } = store.add({ ...r, addedBy: 'discovered' });
    if (isNew) { added.push(site); refresh(site); }
  }
  return added;
}

/** Likely board names for a company: "Lumen Retail, Inc." -> ["lumenretail", "lumen-retail"]. */
// trailing words companies often leave out of their board names ("Veeva Systems" -> veeva, "Neuroscale AI" -> neuroscale)
const GENERIC_TAIL = /\s+(systems|solutions|software|group|global|holdings|enterprises|company|international|ai|io|app|apps|inc)$/;
export function slugCandidates(company) {
  const base = decodeEntities(String(company || '')).toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019\u2018`]/g, '') // Mom's Meals -> moms meals
    .replace(/&/g, ' and ')
    .replace(/\b(inc|llc|ltd|limited|corp|corporation|co|gmbh|plc|technologies|technology|labs|hq|the)\b\.?/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ').trim();
  if (!base || base.length < 2) return [];
  const short = base.replace(GENERIC_TAIL, '');
  const forms = [base, ...(short !== base && short.replace(/ /g, '').length >= 4 ? [short] : [])];
  return uniq(forms.flatMap((b) => [b.replace(/ /g, ''), b.replace(/ /g, '-')])).filter((s) => s.length >= 2 && s.length <= 40);
}

const GUESS_ATS = ['greenhouse', 'lever', 'ashby', 'workable'];

/**
 * Try a company name as a board on the common ATSs. Adds every board that has open jobs.
 * Each company is tried once (remembered in the DB). Returns the added sites.
 */
export async function guessCompany(company, { force = false } = {}) {
  const store = getStore();
  const added = [];
  for (const slug of slugCandidates(company)) {
    if (!force && store.wasTried(slug)) continue;
    store.markTried(slug);
    await Promise.all(GUESS_ATS.map((ats) => guessLimit(async () => {
      if (store.has(ats, slug)) return;
      try {
        const r = await checkBoard({ id: siteId(ats, slug), ats, token: slug, company });
        if (r.total > 0) {
          const { site, added: isNew } = store.add({ ats, token: slug, company: r.company || company, addedBy: force ? 'user' : 'guessed' });
          store.record(site.id, { count: r.jobs.length, total: r.total, company: r.company });
          if (isNew) {
            added.push(site);
            cache.set(site.id, { jobs: r.jobs, at: Date.now(), inflight: null });
          }
        }
      } catch { /* not on this ATS */ }
    })));
  }
  return added;
}

/** Background: guess boards for up to `max` companies seen in search results. */
export function guessFromJobs(jobs, max = env('GUESS_PER_SEARCH', 15)) {
  const store = getStore();
  const names = uniq(jobs.filter((j) => j.source !== 'boards').map((j) => j.company))
    .filter((c) => slugCandidates(c).some((s) => !store.wasTried(s)))
    .slice(0, max);
  return (async () => {
    for (const name of names) {
      await guessCompany(name);
      await sleep(50);
    }
  })().catch(() => {});
}

// ---------------------------------------------------------------- the "boards" source
export const boards = {
  name: 'boards',
  noCache: true, // has its own per-board cache
  async fetch() {
    const r = await collectBoards();
    return {
      items: r.jobs,
      cached: r.cached,
      note: `${r.ready}/${r.total} company boards${r.pending ? `, ${r.pending} still loading` : ''}`,
    };
  },
  map: (j) => j, // jobs are already normalized
};

export { ATS_NAMES };
