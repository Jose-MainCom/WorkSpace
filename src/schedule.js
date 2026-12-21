// Autopilot schedules (pure): "every N hours", or fixed weekdays and times in the person's time zone
// ("Mon, Wed, Fri at 09:00 America/Denver"). No dependencies: time zones through Intl.

export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MAX_TIMES = 4;

/** A valid IANA time zone name, else ''. */
export function validTz(tz) {
  const t = String(tz || '').trim();
  if (!t || t.length > 64) return '';
  try { new Intl.DateTimeFormat('en-US', { timeZone: t }); return t; } catch { return ''; }
}

/** "9:5" / "09:05" / "9:05 pm" -> "09:05" / "21:05", else ''. */
export function cleanTime(v) {
  const m = String(v || '').trim().toLowerCase().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/);
  if (!m) return '';
  let h = Number(m[1]);
  const min = Number(m[2]);
  if (m[3]) { if (h < 1 || h > 12) return ''; h = (h % 12) + (m[3] === 'pm' ? 12 : 0); }
  if (h > 23 || min > 59) return '';
  return `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
}

/** The schedule part of profile.auto: { mode, days, times, tz } (everyHours is validated with the rest). */
export function cleanSchedule(v = {}) {
  const mode = v.mode === 'weekly' ? 'weekly' : 'every';
  const days = [...new Set((Array.isArray(v.days) ? v.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
  const times = [...new Set((Array.isArray(v.times) ? v.times : []).map(cleanTime).filter(Boolean))].sort().slice(0, MAX_TIMES);
  const tz = validTz(v.tz) || 'UTC';
  return { mode, days: days.length ? days : [1, 2, 3, 4, 5], times: times.length ? times : ['09:00'], tz };
}

// the wall-clock parts of an instant in a time zone
function partsIn(ts, tz) {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), s: Number(p.second), wd: DAY_NAMES.indexOf(p.weekday) };
}
// how far the zone is ahead of UTC at that instant (ms)
function offset(ts, tz) {
  const p = partsIn(ts, tz);
  return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s) - Math.floor(ts / 1000) * 1000;
}
/** The instant a wall-clock time happens in a zone (a time skipped by DST moves forward by the gap). */
export function zonedTime(y, mo, d, h, mi, tz) {
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  let t = guess - offset(guess, tz);
  t = guess - offset(t, tz); // again with the offset of the result (DST changes)
  return t;
}

/**
 * When the autopilot runs next after `from` (ms), as an ISO string. Weekly: the first chosen weekday + time after
 * `from` in the schedule's zone. Every N hours: `from` + N hours.
 */
export function nextRun(auto = {}, from = Date.now()) {
  if (auto.mode !== 'weekly') return new Date(from + (Number(auto.everyHours) || 6) * 3600_000).toISOString();
  const s = cleanSchedule(auto);
  const today = partsIn(from, s.tz);
  for (let i = 0; i <= 7; i++) {
    // calendar day i days after today in that zone (noon UTC avoids month/DST edge cases when stepping)
    const day = new Date(Date.UTC(today.y, today.mo - 1, today.d + i, 12));
    if (!s.days.includes(day.getUTCDay())) continue;
    for (const t of s.times) {
      const [h, mi] = t.split(':').map(Number);
      const at = zonedTime(day.getUTCFullYear(), day.getUTCMonth() + 1, day.getUTCDate(), h, mi, s.tz);
      if (at > from) return new Date(at).toISOString();
    }
  }
  return new Date(from + 24 * 3600_000).toISOString(); // not reached: days is never empty
}

/** "Mon, Wed, Fri at 09:00 (America/Denver)" / "Every 6 h". */
export function scheduleText(auto = {}) {
  if (auto.mode !== 'weekly') return `Every ${auto.everyHours || 6} h`;
  const s = cleanSchedule(auto);
  const days = s.days.join(',') === '1,2,3,4,5' ? 'Weekdays' : s.days.join(',') === '0,1,2,3,4,5,6' ? 'Every day'
    : s.days.join(',') === '0,6' ? 'Weekends' : s.days.map((d) => DAY_NAMES[d]).join(', ');
  return `${days} at ${s.times.join(', ')} (${s.tz})`;
}
