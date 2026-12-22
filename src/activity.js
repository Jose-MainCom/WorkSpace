// Overview charts: jobs found and applications sent per day, week, month or year, and where the jobs came from. Pure:
// takes the matches of the profiles the member sees (the same ones the Overview's numbers count).

const DAY = 86400_000;

/** Monday 00:00 UTC of the week `t` falls in. */
export function weekStart(t) {
  const d = new Date(t);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - day * DAY;
}

// 2026-12-22 user request: "see by daily, weekly, monthly, yearly unit". count = how many periods are shown.
export const UNITS = {
  day: { count: 14, min: 7, max: 60 },
  week: { count: 8, min: 4, max: 26 },
  month: { count: 12, min: 3, max: 24 },
  year: { count: 5, min: 2, max: 10 },
};

/** The start of the period `t` (a UTC time already moved to the person's clock) falls in. */
export function periodStart(t, unit) {
  const d = new Date(t);
  if (unit === 'week') return weekStart(t);
  if (unit === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
  if (unit === 'year') return Date.UTC(d.getUTCFullYear(), 0, 1);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
}
/** `k` periods after (before, when negative) the period starting at `s`. */
function stepPeriod(s, unit, k) {
  const d = new Date(s);
  if (unit === 'month') return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + k, 1);
  if (unit === 'year') return Date.UTC(d.getUTCFullYear() + k, 0, 1);
  return s + k * (unit === 'week' ? 7 : 1) * DAY;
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
 * { unit, periods: [{ start (ISO date), found, applied }] oldest first, weeks (= periods, when unit is week),
 *   sources: [{ name, count }] (top 5 + Other, over those periods), totals: { found, applied } over those periods }.
 * offset = the person's clock in minutes east of UTC (days, weeks… start at their midnight), unit day|week|month|year.
 */
export function activity(matches, { unit = 'week', count, weeks, offset = 0, now = Date.now() } = {}) {
  if (!UNITS[unit]) unit = 'week';
  const u = UNITS[unit];
  const n = Math.min(Math.max(Math.round(Number(count ?? (unit === 'week' ? weeks : null)) || u.count), u.min), u.max);
  const shift = (Math.max(-840, Math.min(840, Number(offset) || 0))) * 60_000;
  const last = periodStart(now + shift, unit);
  const starts = Array.from({ length: n }, (_, i) => stepPeriod(last, unit, i - (n - 1)));
  const rows = starts.map((s) => ({ start: new Date(s).toISOString().slice(0, 10), found: 0, applied: 0 }));
  const at = new Map(starts.map((s, i) => [s, rows[i]]));
  const slot = (iso) => {
    const t = Date.parse(iso || '');
    if (!Number.isFinite(t) || t > now || t + shift < starts[0]) return null;
    return at.get(periodStart(t + shift, unit)) || null;
  };
  const by = new Map();
  for (const m of matches) {
    const f = slot(m.createdAt);
    if (f) { f.found++; const s = sourceOf(m); by.set(s, (by.get(s) || 0) + 1); }
    const a = slot(m.appliedAt);
    if (a) a.applied++;
  }
  const sorted = [...by].map(([name, c]) => ({ name, count: c })).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  const top = sorted.slice(0, 5);
  const rest = sorted.slice(5).reduce((x, s) => x + s.count, 0);
  if (rest) top.push({ name: 'Other', count: rest });
  return {
    unit,
    periods: rows,
    ...(unit === 'week' && { weeks: rows }),
    sources: top,
    totals: { found: rows.reduce((x, r) => x + r.found, 0), applied: rows.reduce((x, r) => x + r.applied, 0) },
  };
}
