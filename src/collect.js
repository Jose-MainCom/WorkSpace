import { ALL_SOURCES, REMOTE_ONLY } from './sources/index.js';
import { expandStack, matchStack, salaryMatches, normalizeUrl } from './normalize.js';

/**
 * Apply all filters to normalized jobs. Pure function — easy to test.
 */
export function filterJobs(jobs, opts) {
  const {
    stack, match = 'any', workTypes = ['remote', 'hybrid', 'onsite'],
    salaryMin = null, salaryMax = null, strictSalary = false,
    days = null, exclude = [], now = Date.now(),
  } = opts;

  const expanded = expandStack(stack);
  const excludeRes = exclude.map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));
  const cutoff = days ? now - days * 86400000 : null;
  const seen = new Set();
  const out = [];

  for (const job of jobs) {
    if (!job.url || !job.title) continue;

    const key1 = normalizeUrl(job.url);
    const key2 = `${job.title}|${job.company}`.toLowerCase().replace(/\s+/g, ' ');
    if (seen.has(key1) || seen.has(key2)) continue;

    if (!workTypes.includes(job.workType)) continue;
    if (excludeRes.some((re) => re.test(job.title))) continue;
    if (cutoff && job.postedAt && Date.parse(job.postedAt) < cutoff) continue;

    const matched = matchStack(job, expanded);
    if (match === 'all' ? matched.length !== expanded.length : matched.length === 0) continue;

    const hasSalary = job.salaryMin != null || job.salaryMax != null;
    if (strictSalary && !hasSalary) continue;
    if (salaryMatches(job, salaryMin, salaryMax) === false) continue;

    seen.add(key1);
    seen.add(key2);
    out.push({ ...job, matched, salaryKnown: job.salaryMin != null || job.salaryMax != null });
  }

  // Most stack matches first, then newest.
  out.sort((a, b) =>
    b.matched.length - a.matched.length ||
    (Date.parse(b.postedAt || 0) || 0) - (Date.parse(a.postedAt || 0) || 0));
  return out;
}

/**
 * Fetch from every selected source in parallel. One failing source never stops the others.
 * Returns { jobs, status: [{ source, ok, count, cached, error, skipped }] }.
 * `cache` is optional: any object with get(key) / set(key, value).
 */
export async function fetchAllDetailed(opts, cache = null) {
  const wanted = opts.sources?.length ? opts.sources : Object.keys(ALL_SOURCES);
  const onlyNonRemote = !opts.workTypes.includes('remote');
  const status = [];

  const active = wanted
    .map((n) => ALL_SOURCES[n])
    .filter(Boolean)
    .filter((s) => {
      if (onlyNonRemote && REMOTE_ONLY.has(s.name)) {
        status.push({ source: s.name, skipped: 'remote-only source' });
        return false;
      }
      if (s.needsKey && !s.enabled()) {
        status.push({ source: s.name, skipped: 'no API key (ADZUNA_APP_ID / ADZUNA_APP_KEY)' });
        return false;
      }
      return true;
    });

  const results = await Promise.allSettled(active.map(async (s) => {
    // Sources that search by keyword are cached per stack; the rest are cached once for everyone.
    const key = [s.name, s.byKeyword ? [...opts.stack].map((x) => x.toLowerCase()).sort().join(',') : '',
      opts.country || '', opts.maxPages || '', s.name === 'adzuna' ? opts.salaryMin || '' : ''].join('|');
    const hit = cache?.get(key);
    if (hit) return { jobs: hit, cached: true };
    const raw = await s.fetch(opts);
    const mapped = [];
    for (const r of raw) {
      try { mapped.push(s.map(r)); } catch { /* skip malformed item */ }
    }
    cache?.set(key, mapped);
    return { jobs: mapped, cached: false };
  }));

  const jobs = [];
  results.forEach((r, i) => {
    const source = active[i].name;
    if (r.status === 'fulfilled') {
      status.push({ source, ok: true, count: r.value.jobs.length, cached: r.value.cached });
      jobs.push(...r.value.jobs);
    } else {
      status.push({ source, ok: false, error: String(r.reason?.message || r.reason) });
    }
  });
  return { jobs, status };
}

/** CLI-friendly wrapper: logs status lines and returns just the jobs. */
export async function fetchAll(opts, log = console.error) {
  const { jobs, status } = await fetchAllDetailed(opts);
  for (const s of status) {
    if (s.skipped) log(`  - ${s.source}: skipped (${s.skipped})`);
    else if (s.ok) log(`  + ${s.source}: ${s.count} jobs fetched`);
    else log(`  ! ${s.source}: failed (${s.error})`);
  }
  return jobs;
}
