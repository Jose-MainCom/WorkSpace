import { ALL_SOURCES, REMOTE_ONLY } from './sources/index.js';
import { discoverFromJobs, guessFromJobs } from './sources/boards.js';
import { expandStack, matchDetails, salaryMatches, normalizeUrl, boardJobKey, pickLink, platformRank, countriesIn, logoOf } from './normalize.js';
import { jobFit, candidateFrom } from './skills.js';
import { titleMatcher, searchTerms } from './titles.js';
import { blockedSites, withoutBlocked, SOURCE_SITES } from './blocked-sites.js';

// a company's own application form the autofill extension can submit (same as find-description.js AUTO_FORM)
const COMPANY_FORM = /^https:\/\/((boards|job-boards)\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com)\//;
/** The job's own company form among its link, its apply links (Google for Jobs lists them) and companyUrl. */
export function companyFormOf(job) {
  return [job.companyUrl, job.url, ...(job.links || []).map((l) => l?.url)].find((u) => u && COMPANY_FORM.test(u)) || '';
}

/**
 * Apply all filters to normalized jobs. Pure function — easy to test.
 */
export function filterJobs(jobs, opts) {
  const {
    stack = [], titles = [], match = 'any', workTypes = ['remote', 'hybrid', 'onsite'],
    salaryMin = null, salaryMax = null, strictSalary = false,
    days = null, exclude = [], now = Date.now(),
    platforms = [], platformsOnly = false, country = null,
    fit = false, knownSkills = [], years = null, minFit = 0,
  } = opts;
  const candidate = fit ? candidateFrom({ stack, knownSkills, years }) : null;
  // never Jobgether (and BLOCKED_SITES, and the customer's own blocked sites): their copies and their links
  const blocked = blockedSites(process.env, opts.blockSites);
  jobs = jobs.map((j) => withoutBlocked(j, blocked)).filter(Boolean);

  const expanded = expandStack(stack);
  const titleOf = titles.length ? titleMatcher(titles) : null;
  const excludeRes = exclude.map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));
  const cutoff = days ? now - days * 86400000 : null;
  const seen = new Set();
  const kept = new Map(); // dedupe key -> the job kept for it
  const out = [];

  // Use each job's link on the most preferred platform (e.g. Indeed, then ZipRecruiter), and look at
  // preferred-platform jobs first so that, among duplicates, the Indeed/ZipRecruiter copy is kept.
  const picked = jobs
    .map((raw) => ({ ...raw, ...pickLink(raw, platforms), form: companyFormOf(raw) }))
    // a search's own copy beats the shared pool's (JobLink Shared) of the same job
    .sort((a, b) => platformRank(a.platform, platforms) - platformRank(b.platform, platforms) || (a.source === 'shared') - (b.source === 'shared'));

  for (const job of picked) {
    if (!job.url || !job.title) continue;
    if (platformsOnly && !platforms.includes(job.platform)) continue;

    const key1 = normalizeUrl(job.url);
    const key2 = `${job.title}|${job.company}`.toLowerCase().replace(/\s+/g, ' ');
    const key3 = boardJobKey(job.url); // the same LinkedIn / Indeed job however its link is written
    if (seen.has(key1) || seen.has(key2) || (key3 && seen.has(key3))) {
      // the copy kept (say LinkedIn's) gets this copy's company form (say the Greenhouse one) for 🤖 applying
      const k = kept.get(key1) || kept.get(key2) || (key3 && kept.get(key3));
      if (k && job.form && !k.companyUrl && !COMPANY_FORM.test(k.url)) k.companyUrl = job.form;
      continue;
    }

    if (!workTypes.includes(job.workType)) continue;
    // Keep jobs in the wanted country, or whose location doesn't say ("Remote", "Worldwide").
    if (country) {
      const cc = job.countries ?? countriesIn(job.location);
      if (cc.length && !cc.includes(country)) continue;
    }
    if (excludeRes.some((re) => re.test(job.title))) continue;
    if (cutoff && job.postedAt && Date.parse(job.postedAt) < cutoff) continue;

    // job titles: the job's title must hold one of them; the skills (when there are any) still have to be there too
    const matchedTitle = titleOf ? titleOf(job.title) : null;
    if (titleOf && !matchedTitle) continue;
    const { hits: matched, score } = matchDetails(job, expanded);
    if (expanded.length && (match === 'all' ? matched.length !== expanded.length : matched.length === 0)) continue;

    const hasSalary = job.salaryMin != null || job.salaryMax != null;
    if (strictSalary && !hasSalary) continue;
    if (salaryMatches(job, salaryMin, salaryMax) === false) continue;

    let fitInfo = null;
    if (candidate) {
      const f = jobFit(job, candidate);
      if (f.fit < minFit) continue;
      fitInfo = { fit: f.fit, matchedSkills: f.matchedSkills, missingSkills: f.missingSkills, fitNotes: f.notes };
    }

    seen.add(key1);
    seen.add(key2);
    if (key3) seen.add(key3);
    const { links, form, ...rest } = job;
    const row = { ...rest, ...(form && !rest.companyUrl && form !== rest.url && { companyUrl: form }), matched, score, ...(matchedTitle && { matchedTitle }), ...fitInfo, salaryKnown: job.salaryMin != null || job.salaryMax != null };
    kept.set(key1, row);
    kept.set(key2, row);
    if (key3) kept.set(key3, row);
    out.push(row);
  }

  // Resume fit: best fit first. Fits are compared in steps of 10 so that, among jobs that fit about
  // as well, the preferred platforms (Indeed, ZipRecruiter, ...) still come first.
  if (candidate) {
    const band = (j) => Math.floor(j.fit / 10);
    return out.sort((a, b) =>
      band(b) - band(a) ||
      platformRank(a.platform, platforms) - platformRank(b.platform, platforms) ||
      b.fit - a.fit ||
      b.score - a.score ||
      (Date.parse(b.postedAt || 0) || 0) - (Date.parse(a.postedAt || 0) || 0));
  }

  // Preferred platforms first (in the order given), then relevance (stack in the title beats
  // stack only in the description), then most stack matches, then newest.
  out.sort((a, b) =>
    platformRank(a.platform, platforms) - platformRank(b.platform, platforms) ||
    b.score - a.score ||
    b.matched.length - a.matched.length ||
    (Date.parse(b.postedAt || 0) || 0) - (Date.parse(a.postedAt || 0) || 0));
  return out;
}

// Fetches of the same source+key running at the same time share one request.
const running = new Map();

/**
 * Fetch from every selected source in parallel. One failing source never stops the others.
 * Returns { jobs, status: [{ source, ok, count, cached, ms, note, error, skipped, pending }] }.
 * `cache` is optional: any object with get(key) / set(key, value).
 * `waitMs` (optional): answer after this long with the sources that are done; the others keep
 * loading in the background and fill the cache for the next search (status: pending).
 */
export async function fetchAllDetailed(opts, cache = null, { waitMs = null } = {}) {
  const wanted = opts.sources?.length ? opts.sources : Object.keys(ALL_SOURCES);
  const onlyNonRemote = !opts.workTypes.includes('remote');
  const status = [];
  const blocked = blockedSites(process.env, opts.blockSites);

  const active = wanted
    .map((n) => ALL_SOURCES[n])
    .filter(Boolean)
    .filter((s) => {
      const site = SOURCE_SITES[s.name];
      if (site && blocked.includes(site)) {
        status.push({ source: s.name, skipped: `you blocked ${site} (Settings → Blocked job sites)` });
        return false;
      }
      if (onlyNonRemote && REMOTE_ONLY.has(s.name)) {
        status.push({ source: s.name, skipped: 'remote-only source' });
        return false;
      }
      const why = s.skipFor?.(opts);
      if (why) {
        status.push({ source: s.name, skipped: why });
        return false;
      }
      if (s.needsKey && !s.enabled(opts)) {
        const own = s.userKey ? '; add your own free key in Settings → Gmail & account' : '';
        status.push({ source: s.name, skipped: `no API key (${s.keyHint || 'see .env.example'}${own})` });
        return false;
      }
      if (s.wideOnly && !opts.wide) {
        status.push({ source: s.name, skipped: 'wider searches only (Search now / "Wider search")' });
        return false;
      }
      return true;
    });

  const load = (s) => {
    // Sources that search by keyword are cached per stack; the rest are cached once for everyone.
    const key = [s.name, s.byKeyword ? [...searchTerms(opts)].map((x) => x.toLowerCase()).sort().join(',') : '',
      opts.country || '', opts.maxPages || '', s.cacheKey ? s.cacheKey(opts) : ''].join('|');
    const hit = s.noCache ? null : cache?.get(key);
    if (hit) return Promise.resolve({ jobs: hit, cached: true, ...(hit.note && { note: `${hit.note} (cached)` }) });
    if (!s.noCache && running.has(key)) return running.get(key);
    const t0 = Date.now();
    const p = (async () => {
      const out = await s.fetch(opts);
      const raw = Array.isArray(out) ? out : out.items;
      const mapped = [];
      for (const r of raw) {
        try {
          const j = s.map(r);
          if (j && typeof j === 'object' && !j.logo) { const logo = logoOf(r); if (logo) j.logo = logo; } // company icon
          mapped.push(j);
        } catch { /* skip malformed item */ }
      }
      if (out.note) Object.defineProperty(mapped, 'note', { value: out.note }); // shown again on a cache hit
      if (!s.noCache) cache?.set(key, mapped);
      return { jobs: mapped, cached: Boolean(out.cached), note: out.note, ms: Date.now() - t0 };
    })();
    if (!s.noCache) {
      running.set(key, p);
      p.catch(() => {}).finally(() => running.delete(key));
    }
    return p;
  };

  const PENDING = Symbol('pending');
  let timer;
  const deadline = waitMs != null
    ? new Promise((r) => { timer = setTimeout(() => r(PENDING), waitMs); timer.unref?.(); })
    : null;
  const results = await Promise.all(active.map((s) => {
    const p = load(s).then((value) => ({ status: 'fulfilled', value }), (reason) => ({ status: 'rejected', reason }));
    return deadline ? Promise.race([p, deadline]) : p;
  }));
  clearTimeout(timer);

  const jobs = [];
  results.forEach((r, i) => {
    const source = active[i].name;
    if (r === PENDING) {
      status.push({ source, ok: false, pending: true, error: 'still loading; results come with the next search' });
    } else if (r.status === 'fulfilled') {
      const v = r.value;
      status.push({ source, ok: true, count: v.jobs.length, cached: v.cached, ...(v.ms != null && { ms: v.ms }), ...(v.note && { note: v.note }) });
      jobs.push(...v.jobs);
    } else {
      status.push({ source, ok: false, error: String(r.reason?.message || r.reason) });
    }
  });

  // Grow the site DB in the background: board links found in these jobs, and boards guessed
  // from company names. Set DISCOVER=0 to turn this off.
  if (process.env.DISCOVER !== '0') {
    try {
      discoverFromJobs(jobs);
      guessFromJobs(jobs);
    } catch { /* never break a search */ }
  }
  return { jobs, status };
}

/** CLI-friendly wrapper: logs status lines and returns just the jobs. */
export async function fetchAll(opts, log = console.error) {
  const { jobs, status } = await fetchAllDetailed(opts);
  for (const s of status) {
    if (s.skipped) log(`  - ${s.source}: skipped (${s.skipped})`);
    else if (s.ok) log(`  + ${s.source}: ${s.count} jobs fetched${s.note ? ` (${s.note})` : ''}`);
    else log(`  ! ${s.source}: failed (${s.error})`);
  }
  return jobs;
}
