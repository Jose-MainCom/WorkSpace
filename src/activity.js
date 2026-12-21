// Overview charts: jobs found and applications sent per week, and where the jobs came from. Pure: takes the matches
// of the profiles the member sees (the same ones the Overview's numbers count).

const DAY = 86400_000;

/** Monday 00:00 UTC of the week `t` falls in. */
export function weekStart(t) {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY;
}

const SOURCE_NAME = {
  linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', jobright: 'Jobright',
  lensa: 'Lensa', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', remotive: 'Remotive',
  remoteok: 'RemoteOK', himalayas: 'Himalayas', jobicy: 'Jobicy', arbeitnow: 'Arbeitnow', adzuna: 'Adzuna', usajobs: 'USAJOBS',
  smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee', gmail: 'Gmail alerts', shared: 'JobLink Shared', share: 'Share links',
  import: 'Imported', added: 'Added by you',
};
/** The site a match's link is on (its platform), else the source that found it. */
export function sourceOf(m) {
  if (m.foundBy === 'gmail') return 'Gmail alerts';
  if (m.foundBy === 'added') return 'Added by you';
  const key = String(m.job?.platform || m.job?.source || 'other').toLowerCase();
  return SOURCE_NAME[key] || key.replace(/^\w/, (c) => c.toUpperCase());
}

/**
 * { weeks: [{ start (ISO date), found, applied }] oldest first, sources: [{ name, count }] (top 5 + Other, last
 *   `weeks` weeks), totals: { found, applied } over those weeks }.
 */
export function activity(matches, { weeks = 8, now = Date.now() } = {}) {
  const first = weekStart(now) - (weeks - 1) * 7 * DAY;
  const rows = Array.from({ length: weeks }, (_, i) => ({ start: new Date(first + i * 7 * DAY).toISOString().slice(0, 10), found: 0, applied: 0 }));
  const slot = (iso) => {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t) || t < first || t > now) return null;
    return rows[Math.floor((weekStart(t) - first) / (7 * DAY))] || null;
  };
  const by = new Map();
  for (const m of matches) {
    const f = slot(m.createdAt);
    if (f) { f.found++; const s = sourceOf(m); by.set(s, (by.get(s) || 0) + 1); }
    const a = slot(m.appliedAt);
    if (a) a.applied++;
  }
  const sorted = [...by].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((n, s) => n + s.count, 0);
  if (rest) top.push({ name: 'Other', count: rest });
  return {
    weeks: rows,
    sources: top,
    totals: { found: rows.reduce((n, r) => n + r.found, 0), applied: rows.reduce((n, r) => n + r.applied, 0) },
  };
}
