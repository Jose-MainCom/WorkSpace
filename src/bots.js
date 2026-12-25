// Bots (2026-12-25 user request "make a bot that helps me manage the job post seeking … more bots with different
// roles, but first the job post seeking one … finds job links automatically every period I mention, and digs out the
// exact job post link behind the apply button … cute, always on my desktop, a fox"). A bot is kept on its owner
// (`user.bots`, ≤ MAX_BOTS) and runs in the server's scheduler (autopilot tick: every minute locally, the daily cron on
// Vercel). Its face is the desktop fox (desktop/fox/kit.py), which only reads its status and can ask for a run.
//
// Role 'seeker' (Kit 🦊): on its schedule (every N hours, or weekdays + times in a time zone: schedule.js) it runs
// the searches of its profiles (all the owner's, or the ones picked; runProfile reason 'bot': every new job queued,
// credits saved like scheduled runs), then finds each new job's DIRECT apply link (`findDirectLinks`):
//   - an application form the extension can fill (Greenhouse / Lever / Ashby / Workable) -> nothing to do;
//   - LinkedIn / Indeed / Glassdoor jobs -> company-link.js (the listing's outside link, the LinkedIn page via Apify,
//     the company's board, the Codex AI with web search, checked);
//   - others -> the company's own board (tailor.js findCompanyForm, free), else the job's page on the COMPANY's site
//     and its Apply button (apply-page.js; job boards and aggregators are never read).
// Found -> `job.companyUrl` (what "Company site ↗", ▶ one by one and the extension use) + `match.direct`
// {state found|none, via, url, how, label, at, why}. A bot that is on takes over the schedule of its profiles
// (autopilot `botCovers`). The service never submits anything.
//
// Spare time (2026-12-25 user request "with the remaining time … find the exact company link for jobs with no company
// apply link, e.g. LinkedIn apply (not Easy Apply): research the job description and search the web … and find missing
// job descriptions of the job list"): between sniffs `botChores` goes through the jobs ALREADY in the list (its
// profiles, New): missing descriptions first (tailor.js loadDescription: the company's board, Google for Jobs; the AI
// link search reads them), then missing direct apply links (the same finders as after a sniff). Easy Apply / Indeed
// Apply jobs are left alone (they're applied on the board). Each job is tried at most once a week (`descTry`,
// companyLink.at, direct.at). Setting `spare` all | free (no paid lookups: no Apify, AI, SerpApi) | off, `sparePer`
// jobs of each kind a pass. Passes every CHORE_GAP (2 min when work is left), never within CHORE_QUIET of a sniff.
import { randomUUID } from 'node:crypto';
import { getDb } from './store.js';
import { UserError } from './options.js';
import { runProfile } from './autopilot.js';
import { cleanSchedule, nextRun, scheduleText } from './schedule.js';
import { resolveCompanyLinks, linkSite, onJobBoard } from './company-link.js';
import { findCompanyForm, autoFormOf, loadDescription, cleanDescription } from './tailor.js';
import { applyLinkFromPage, fetchable, ATS_HOST } from './apply-page.js';

export const BOT_ROLES = [
  { id: 'seeker', ready: true, name: 'Job seeker', defaultName: 'Kit', animal: 'fox',
    blurb: 'Finds new job posts on your schedule and digs out each one\'s direct apply link.' },
  { id: 'tailor', ready: false, name: 'Tailor', defaultName: 'Penny', animal: 'owl',
    blurb: 'Tailors your resume and cover letter for the best new jobs. (Coming next)' },
  { id: 'inbox', ready: false, name: 'Inbox watcher', defaultName: 'Bun', animal: 'rabbit',
    blurb: 'Watches your Gmail for interviews and rejections and updates Track. (Coming next)' },
];
export const MAX_BOTS = 6;
export const EVERY_HOURS = [1, 2, 3, 4, 6, 8, 12, 24]; // the quick picks; any number of minutes works (2026-12-25 user request "by minute and customizable")
export const MIN_MINUTES = 5;
export const MAX_MINUTES = 7 * 24 * 60;
export const DEPTHS = ['', 'standard', 'wide', 'deep'];
export const MAX_LINKS = 200;
const LOG_MAX = 40;
const STALE_MS = 20 * 60_000; // a run marked running longer than this was cut off (restart, Vercel timeout)
const running = new Set();
// what a running bot is doing right now (this server only; the page and the fox show it live):
// { phase search|dig, text, i, n (profiles), added (so far), done, total, found (links), startedAt }
const live = new Map();
const setLive = (id, patch) => live.set(id, { ...(live.get(id) || {}), ...patch, at: Date.now() });
// the fox's last visit per member (bot routes with the fox key): the page shows "on your desktop"
export const foxSeen = new Map();

// spare time: what a bot is doing between sniffs (this server only) { kind desc|links, text, done, total, found, startedAt }
export const SPARE = ['all', 'free', 'off'];
export const SPARE_MAX = 30;
const CHORE_GAP_MS = 10 * 60_000;
const CHORE_SOON_MS = 2 * 60_000;
const CHORE_QUIET_MS = 3 * 60_000;
const CHORE_RETRY_MS = 7 * 86_400_000;
const choring = new Set();
const chores = new Map();

const roleOf = (id) => BOT_ROLES.find((r) => r.id === id);
const nowIso = () => new Date().toISOString();
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };

/** A bot's settings from a request: { role, name, enabled, profileIds, mode, everyMinutes (or everyHours), days, times, tz, depth, direct, maxLinks }. */
export function cleanBot(input = {}, old = {}, ownProfileIds = []) {
  const role = old.role || String(input.role || 'seeker');
  const r = roleOf(role);
  if (!r) throw new UserError('Unknown bot role.');
  if (!r.ready) throw new UserError(`The ${r.name} bot is coming next; only the job seeker can be made now.`);
  const v = { ...old, ...input };
  const name = String(v.name ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24) || r.defaultName;
  const own = new Set(ownProfileIds);
  const profileIds = [...new Set((Array.isArray(v.profileIds) ? v.profileIds : []).map(String))].filter((id) => own.has(id));
  const mode = v.mode === 'weekly' ? 'weekly' : 'every';
  // every N minutes (5 min - 7 days); an older client's everyHours counts as hours
  const given = input.everyMinutes !== undefined ? Number(input.everyMinutes) : input.everyHours !== undefined ? Number(input.everyHours) * 60
    : Number(old.everyMinutes) || (Number(old.everyHours) || 6) * 60;
  const everyMinutes = Math.min(Math.max(Math.round(given) || 360, MIN_MINUTES), MAX_MINUTES);
  const everyHours = Math.round((everyMinutes / 60) * 100) / 100;
  const sched = cleanSchedule(v);
  const depth = DEPTHS.includes(v.depth) ? v.depth : '';
  const maxLinks = Math.min(Math.max(Math.round(Number(v.maxLinks)) || 60, 0), MAX_LINKS);
  const spare = SPARE.includes(v.spare) ? v.spare : 'all';
  const sparePer = Math.min(Math.max(Math.round(Number(v.sparePer)) || 8, 1), SPARE_MAX);
  return {
    role, name, enabled: v.enabled === undefined ? true : Boolean(v.enabled), profileIds, mode, everyMinutes, everyHours,
    days: sched.days, times: sched.times, tz: sched.tz, depth, direct: v.direct === undefined ? true : Boolean(v.direct), maxLinks,
    spare, sparePer,
  };
}

/** When the bot runs next after `from`: every N minutes, or its weekdays + times (schedule.js). */
export function botNext(b, from = Date.now()) {
  if (b.mode === 'weekly') return nextRun(b, from);
  return new Date(from + (Number(b.everyMinutes) || (Number(b.everyHours) || 6) * 60) * 60_000).toISOString();
}
/** "Every 15 min" / "Every 1 h 30 min" / "Every 6 h" / "Mon, Wed at 09:00 (…)". */
export function botScheduleText(b) {
  if (b.mode === 'weekly') return scheduleText(b);
  const m = Number(b.everyMinutes) || (Number(b.everyHours) || 6) * 60;
  const h = Math.floor(m / 60);
  return `Every ${[h && `${h} h`, m % 60 && `${m % 60} min`].filter(Boolean).join(' ')}`;
}

export const botsOf = (user) => (Array.isArray(user?.bots) ? user.bots : []);
const ownProfiles = (userId) => getDb().profiles.filter((p) => p.userId === userId);

/** Change one bot on its owner (read fresh: runs and requests overlap). Returns the bot or null. */
function patchBot(userId, botId, patch) {
  const { users } = getDb();
  const u = users.get(userId);
  if (!u) return null;
  let out = null;
  const bots = botsOf(u).map((b) => {
    if (b.id !== botId) return b;
    out = { ...b, ...(typeof patch === 'function' ? patch(b) : patch) };
    return out;
  });
  if (out) users.update(userId, { bots });
  return out;
}
function logTo(bot, entry) {
  return [...(bot.log || []), { at: nowIso(), ...entry }].slice(-LOG_MAX);
}

export function createBot(user, input) {
  const bots = botsOf(user);
  if (bots.length >= MAX_BOTS) throw new UserError(`You can have up to ${MAX_BOTS} bots.`);
  const role = String(input.role || 'seeker');
  if (role === 'seeker' && bots.some((b) => b.role === 'seeker')) throw new UserError('You already have a job-seeking bot; change its settings instead.');
  const clean = cleanBot({ ...input, role }, {}, ownProfiles(user.id).map((p) => p.id));
  const bot = {
    id: randomUUID(), createdAt: nowIso(), ...clean,
    // a new bot starts soon (in a minute) on "every N hours"; a weekly one waits for its first slot
    nextRunAt: clean.enabled ? (clean.mode === 'weekly' ? nextRun(clean, Date.now()) : new Date(Date.now() + 60_000).toISOString()) : null,
    log: [{ at: nowIso(), kind: 'hello', text: `Hi! I'm ${clean.name}. I'll sniff out new jobs ${botScheduleText(clean).toLowerCase()}.` }],
  };
  getDb().users.update(user.id, { bots: [...bots, bot] });
  return bot;
}

export function updateBot(user, botId, input) {
  const old = botsOf(user).find((b) => b.id === botId);
  if (!old) return null;
  const clean = cleanBot(input, old, ownProfiles(user.id).map((p) => p.id));
  const schedChanged = ['mode', 'everyMinutes', 'days', 'times', 'tz', 'enabled'].some((k) => JSON.stringify(clean[k]) !== JSON.stringify(old[k]));
  return patchBot(user.id, botId, {
    ...clean,
    // every N minutes: N after the last run (now, when that is past); weekly: the next slot
    ...(schedChanged && { nextRunAt: !clean.enabled ? null : clean.mode === 'weekly' ? nextRun(clean, Date.now())
      : new Date(Math.max(Date.now(), (Date.parse(old.lastRunAt || 0) || 0) + clean.everyMinutes * 60_000)).toISOString() }),
  });
}

export function deleteBot(user, botId) {
  const bots = botsOf(user);
  if (!bots.some((b) => b.id === botId)) return false;
  getDb().users.update(user.id, { bots: bots.filter((b) => b.id !== botId) });
  return true;
}

const isRunning = (b) => running.has(b.id) || (b.runningSince && Date.now() - Date.parse(b.runningSince) < STALE_MS);

/** What the page and the fox show of a bot. */
export function botView(b) {
  const r = roleOf(b.role) || {};
  return {
    id: b.id, role: b.role, roleName: r.name, animal: r.animal, name: b.name, enabled: b.enabled, profileIds: b.profileIds || [],
    mode: b.mode, everyMinutes: Number(b.everyMinutes) || (Number(b.everyHours) || 6) * 60, everyHours: b.everyHours, days: b.days, times: b.times, tz: b.tz, depth: b.depth || '', direct: b.direct !== false,
    maxLinks: b.maxLinks ?? 60, schedule: botScheduleText(b), progress: isRunning(b) ? live.get(b.id) || null : null, state: isRunning(b) ? 'running' : b.enabled ? 'idle' : 'off',
    runningSince: isRunning(b) ? b.runningSince || null : null, nextRunAt: b.enabled ? b.nextRunAt || null : null,
    lastRunAt: b.lastRunAt || null, lastRun: b.lastRun || null, log: (b.log || []).slice(-20), seenAt: b.seenAt || null,
    spare: b.spare || 'all', sparePer: b.sparePer || 8, chore: choring.has(b.id) && !isRunning(b) ? chores.get(b.id) || null : null,
    choreLast: b.choreLast || null,
  };
}

// ------------------------------------------------------------------ direct apply links
/** The job's direct apply link, if it has one: { url, kind form|company|ats } or null. */
export function directLink(m) {
  const j = m?.job || {};
  const form = autoFormOf(j);
  if (form) return { url: form, kind: 'form' };
  if (j.companyUrl && /^https:\/\//.test(j.companyUrl) && !onJobBoard(j.companyUrl)) return { url: j.companyUrl, kind: 'company' };
  if (j.url && /^https:\/\//.test(j.url) && !onJobBoard(j.url) && ATS_HOST.test(hostOf(j.url))) return { url: j.url, kind: 'ats' };
  return null;
}

async function eachLimit(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) await fn(items[i++]); }));
}

/** One non-board job: its company board's form, else its page's Apply button. Saves `match.direct`. */
async function directFor(m) {
  const { matches } = getDb();
  const save = (r) => {
    const cur = matches.get(m.id);
    if (!cur) return null;
    const direct = { state: r.url ? 'found' : 'none', via: r.via || '', url: r.url || '', ...(r.how && { how: r.how }), ...(r.label && { label: r.label }), at: nowIso(), ...(r.why && { why: r.why }) };
    const newLink = r.url && r.url !== cur.job?.url && r.url !== cur.job?.companyUrl;
    return matches.update(m.id, { direct, ...(newLink && { job: { ...cur.job, companyUrl: r.url } }) });
  };
  const f = await findCompanyForm(m).catch(() => null);
  if (f?.found && f.url) return save({ url: f.url, via: 'board', how: 'form' });
  const page = [m.job?.companyUrl, m.job?.url].find((u) => u && fetchable(u));
  if (!page) return save({ why: onJobBoard(m.job?.url || '') ? 'only a job board link, and the company board has no such job' : 'no company page to read' });
  const r = await applyLinkFromPage(page);
  if (r.url) return save({ url: r.url, via: 'page', how: r.how, label: r.label });
  return save({ why: r.why });
}

/**
 * Direct apply links for these (new) jobs of one member, while there's time: { checked, found, pending, byVia }.
 * LinkedIn / Indeed / Glassdoor jobs go to company-link.js (in parallel with the others).
 */
export async function findDirectLinks(ids, { deadline = Infinity, max = 60, onProgress = null } = {}) {
  const { matches } = getDb();
  const list = ids.map((id) => matches.get(id)).filter((m) => m && m.status === 'new');
  const todo = list.filter((m) => !directLink(m) && m.direct?.state !== 'none').slice(0, max);
  const boardJobs = todo.filter((m) => linkSite(m.job));
  const others = todo.filter((m) => !linkSite(m.job));
  for (const m of boardJobs) {
    if (m.companyLink?.state !== 'pending' && m.companyLink?.state !== 'none') {
      matches.update(m.id, { companyLink: { state: 'pending', from: linkSite(m.job), at: nowIso(), reason: 'bot' } });
    }
  }
  const pendingIds = boardJobs.filter((m) => matches.get(m.id)?.companyLink?.state === 'pending').map((m) => m.id);
  let done = 0;
  const tell = (n) => {
    done += n;
    if (onProgress) onProgress({ done, total: todo.length, found: list.filter((m0) => { const m = matches.get(m0.id); return m && directLink(m); }).length });
  };
  await Promise.all([
    pendingIds.length ? resolveCompanyLinks({ ids: pendingIds, deadline, max: pendingIds.length }).catch((e) => console.warn(`[bots] company links: ${e.message}`))
      .finally(() => tell(pendingIds.length)) : null,
    eachLimit(others, 4, async (m) => { if (deadline - Date.now() > 15_000) await directFor(m).catch((e) => console.warn(`[bots] ${e.message}`)); tell(1); }),
  ]);
  const byVia = {};
  let found = 0;
  let pending = 0;
  for (const m0 of list) {
    const m = matches.get(m0.id);
    if (!m) continue;
    const d = directLink(m);
    if (d) { found++; const via = m.direct?.via || m.companyLink?.via || (d.kind === 'form' ? 'listing' : d.kind); byVia[via] = (byVia[via] || 0) + 1; } else if (m.companyLink?.state === 'pending') pending++;
  }
  return { checked: todo.length, found, pending, total: list.length, byVia };
}

// ------------------------------------------------------------------ spare time: older jobs
const older = (iso, ms) => !iso || !(Date.now() - Date.parse(iso) < ms);
const BOARD_APPLY = new Set(['EASY_APPLY', 'INDEED_APPLY']);
/** A job in the list still without a direct apply link that Kit may look for (not Easy Apply, not tried this week). */
export function needsLink(m) {
  if (!m?.job || directLink(m)) return false;
  if (linkSite(m.job)) {
    if (BOARD_APPLY.has(m.job.applyType)) return false; // applied on the job board itself: no company page
    const c = m.companyLink;
    if (c?.state === 'pending') return false;
    return !c || older(c.at, CHORE_RETRY_MS);
  }
  return !m.direct || older(m.direct.at, CHORE_RETRY_MS);
}
/** A job in the list with no (or only a short) description that wasn't looked up this week. */
export function needsDescription(m) {
  if (!m?.job || m.descFrom || cleanDescription(m.description || '').length >= 400) return false;
  if (m.descLookup && !m.descLookup.found && !older(m.descLookup.at, CHORE_RETRY_MS)) return false;
  return older(m.descTry, CHORE_RETRY_MS);
}
const scopeIds = (user, bot) => {
  const all = ownProfiles(user.id);
  return new Set((bot.profileIds?.length ? all.filter((p) => bot.profileIds.includes(p.id)) : all).map((p) => p.id));
};
const worth = (a, b) => (Number(b.job?.fit) || 0) - (Number(a.job?.fit) || 0) || String(b.createdAt).localeCompare(String(a.createdAt));
const listOf = (user, bot) => getDb().matches.filter((m) => m.status === 'new' && scopeIds(user, bot).has(m.profileId)).sort(worth);
/** How much spare-time work is left: { descs, links }. */
export function choresLeft(user, bot) {
  const list = listOf(user, bot);
  return { descs: list.filter(needsDescription).length, links: list.filter(needsLink).length };
}
function choreText({ descs, links }) {
  const parts = [links.found && plural(links.found, 'company apply link'), descs.found && plural(descs.found, 'job description')].filter(Boolean);
  return `In my spare time I found ${parts.join(' and ')} for jobs already in your list.`;
}

/**
 * One spare-time pass of a bot: up to `sparePer` missing descriptions, then up to `sparePer` missing direct links of
 * the jobs already in its list. Stops early when a sniff starts or time runs out. { descs, links, left } or { busy }.
 */
export async function botChores(userId, botId, { deadline = Infinity } = {}) {
  if (choring.has(botId) || running.has(botId)) return { busy: true };
  const { users, matches } = getDb();
  const user = users.get(userId);
  const bot = botsOf(user).find((b) => b.id === botId);
  if (!bot || (bot.spare || 'all') === 'off') return null;
  choring.add(botId);
  const startedAt = Date.now();
  const out = { descs: { checked: 0, found: 0 }, links: { checked: 0, found: 0 } };
  const tell = (patch) => chores.set(botId, { ...(chores.get(botId) || {}), ...patch, startedAt, at: Date.now() });
  const stop = () => running.has(botId) || deadline - Date.now() < 20_000;
  try {
    const per = bot.sparePer || 8;
    const paid = bot.spare !== 'free';
    const list = listOf(user, bot);
    const descs = list.filter(needsDescription).slice(0, per);
    const links = list.filter(needsLink).slice(0, per);
    const profiles = new Map(ownProfiles(userId).map((p) => [p.id, p]));
    // 1. descriptions first: the link search (AI) reads them
    if (descs.length) {
      tell({ kind: 'desc', text: 'Finding missing job descriptions', done: 0, total: descs.length, found: 0 });
      await eachLimit(descs, 3, async (m) => {
        if (stop()) return;
        const r = await loadDescription(m, { user, profile: profiles.get(m.profileId), paid }).catch(() => null);
        if (matches.get(m.id)) matches.update(m.id, { descTry: nowIso() });
        out.descs.checked++;
        if (r?.description && r.from && r.from !== 'stored') out.descs.found++;
        tell({ done: out.descs.checked, found: out.descs.found });
      });
    }
    // 2. direct apply links: the company page behind a LinkedIn / Indeed / Glassdoor listing, the company board, the
    //    Apply button on the company's own job page
    if (links.length && !stop()) {
      tell({ kind: 'links', text: 'Finding company apply links', done: 0, total: links.length, found: 0 });
      const boardJobs = links.filter((m) => linkSite(m.job));
      const others = links.filter((m) => !linkSite(m.job));
      for (const m of boardJobs) matches.update(m.id, { companyLink: { state: 'pending', from: linkSite(m.job), at: nowIso(), reason: 'spare' } });
      const found = () => links.filter((m) => directLink(matches.get(m.id) || m)).length;
      let done = 0;
      const step = (n) => { done += n; tell({ done, found: found() }); };
      await Promise.all([
        boardJobs.length ? resolveCompanyLinks({ ids: boardJobs.map((m) => m.id), deadline, max: boardJobs.length, free: !paid })
          .catch((e) => console.warn(`[bots] spare-time company links: ${e.message}`)).finally(() => step(boardJobs.length)) : null,
        eachLimit(others, 3, async (m) => { if (!stop()) await directFor(m).catch((e) => console.warn(`[bots] ${e.message}`)); step(1); }),
      ]);
      out.links = { checked: links.length, found: found() };
    }
    const left = choresLeft(user, bot);
    const any = out.descs.found + out.links.found;
    patchBot(userId, botId, (b) => ({
      choreAt: nowIso(), choreLast: { at: nowIso(), ms: Date.now() - startedAt, ...out, left },
      ...(any && { log: logTo(b, { kind: 'chore', text: choreText(out) }) }),
    }));
    if (any) console.log(`[bots] ${bot.name}: ${choreText(out)}`);
    return { ...out, left };
  } finally {
    choring.delete(botId);
    chores.delete(botId);
  }
}

/** Bots with spare time now: on, idle, not right before a sniff, their last pass long enough ago. */
export function dueChores(now = Date.now()) {
  const out = [];
  for (const u of getDb().users.filter((x) => x.status === 'approved' && botsOf(x).length)) {
    for (const b of botsOf(u)) {
      if (!b.enabled || !roleOf(b.role)?.ready || (b.spare || 'all') === 'off' || isRunning(b) || running.has(b.id) || choring.has(b.id)) continue;
      if (b.nextRunAt && Date.parse(b.nextRunAt) - now < CHORE_QUIET_MS) continue;
      const left = b.choreLast?.left;
      const gap = left && (left.descs || left.links) ? CHORE_SOON_MS : CHORE_GAP_MS;
      if (b.choreAt && now - Date.parse(b.choreAt) < gap) continue;
      out.push({ userId: u.id, botId: b.id, name: b.name });
    }
  }
  return out;
}

/** Start a spare-time pass in the background (a local server). False when it is busy. */
export function choresSoon(userId, botId) {
  if (choring.has(botId) || running.has(botId)) return false;
  botChores(userId, botId).catch((e) => console.error(`[bots] spare time: ${e.message}`));
  return true;
}

// ------------------------------------------------------------------ runs
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Run one bot now: { busy } or the run summary. reason 'schedule' | 'manual'. */
export async function runBot(userId, botId, { reason = 'manual', deadline = Infinity, cache = null, waitMs = 60_000 } = {}) {
  const { users } = getDb();
  const user = users.get(userId);
  const bot = botsOf(user).find((b) => b.id === botId);
  if (!bot) throw new UserError('No such bot.');
  if (running.has(botId)) return { busy: true };
  running.add(botId);
  const startedAt = nowIso();
  const t0 = Date.now();
  patchBot(userId, botId, { runningSince: startedAt });
  try {
    const all = ownProfiles(userId);
    const profiles = bot.profileIds?.length ? all.filter((p) => bot.profileIds.includes(p.id)) : all;
    const per = [];
    const newIds = [];
    live.set(botId, { phase: 'search', text: 'Getting ready…', i: 0, n: profiles.length, added: 0, startedAt: Date.now(), at: Date.now() });
    for (const [i, p] of profiles.entries()) {
      if (deadline - Date.now() < 45_000) { per.push({ id: p.id, label: p.label, skipped: 'out of time' }); continue; }
      setLive(botId, { phase: 'search', text: `Searching ${p.label}`, i: i + 1 });
      try {
        const s = await runProfile(p.id, { cache, waitMs, reason: 'bot', depth: bot.depth || undefined, links: bot.direct === false ? undefined : bot.maxLinks ?? 60, resolveNow: bot.direct === false });
        if (s.busy) { per.push({ id: p.id, label: p.label, skipped: 'already searching' }); continue; }
        per.push({ id: p.id, label: p.label, found: s.found, added: s.added });
        newIds.push(...(s.addedIds || []));
        setLive(botId, { added: newIds.length });
      } catch (e) {
        per.push({ id: p.id, label: p.label, error: e.message });
      }
    }
    if (bot.direct !== false && newIds.length) setLive(botId, { phase: 'dig', text: 'Digging out apply links', done: 0, total: Math.min(newIds.length, bot.maxLinks ?? 60), found: 0 });
    const direct = bot.direct !== false && newIds.length
      ? await findDirectLinks(newIds, { deadline, max: bot.maxLinks ?? 60, onProgress: (p) => setLive(botId, p) }) : null;
    const added = per.reduce((n, x) => n + (x.added || 0), 0);
    const found = per.reduce((n, x) => n + (x.found || 0), 0);
    const errors = per.filter((x) => x.error);
    const text = !profiles.length ? 'You have no profiles yet: make one and I\'ll start sniffing.'
      : errors.length === profiles.length ? `The search failed: ${errors[0].error}`
        : added ? `Found ${plural(added, 'new job')}${direct ? `, ${direct.found} with a direct apply link${direct.pending ? ` (${direct.pending} still digging)` : ''}` : ''}!`
          : 'No new jobs this time. I\'ll look again later.';
    const kind = !profiles.length || errors.length === profiles.length ? 'error' : added ? 'found' : 'none';
    // endMs + kind: both foxes (desktop, Bots page) are happy / sad for a few seconds after this (foxart actFor)
    const summary = { at: startedAt, reason, ms: Date.now() - t0, endMs: Date.now(), kind, profiles: per, found, added, direct };
    const fresh = getDb().users.get(userId);
    const cur = botsOf(fresh).find((b) => b.id === botId) || bot;
    patchBot(userId, botId, (b) => ({
      runningSince: null, lastRunAt: startedAt, lastRun: summary,
      nextRunAt: b.enabled ? botNext(cur, Date.now()) : null,
      log: logTo(b, { kind, text, n: added, direct: direct?.found || 0 }),
    }));
    console.log(`[bots] ${bot.name}: ${text}`);
    return summary;
  } catch (e) {
    patchBot(userId, botId, (b) => ({ runningSince: null, lastRunAt: startedAt, nextRunAt: b.enabled ? new Date(Date.now() + 3600_000).toISOString() : null, log: logTo(b, { kind: 'error', text: `Something went wrong: ${e.message}` }) }));
    throw e;
  } finally {
    running.delete(botId);
    live.delete(botId);
  }
}

/** Bots that are on, of approved members, whose next run is due. */
export function dueBots(now = Date.now()) {
  const out = [];
  for (const u of getDb().users.filter((x) => x.status === 'approved' && botsOf(x).length)) {
    for (const b of botsOf(u)) {
      if (b.enabled && roleOf(b.role)?.ready && !isRunning(b) && (!b.nextRunAt || Date.parse(b.nextRunAt) <= now)) out.push({ userId: u.id, botId: b.id, name: b.name });
    }
  }
  return out;
}

let ticking = false;
/** Run the due bots one after another (autopilot tick). Returns how many ran. */
export async function botsTick({ deadline = Infinity, cache = null } = {}) {
  if (ticking) return 0;
  ticking = true;
  let n = 0;
  try {
    for (const d of dueBots()) {
      if (deadline - Date.now() < 60_000) break;
      try { const r = await runBot(d.userId, d.botId, { reason: 'schedule', deadline, cache }); if (!r.busy) n++; } catch (e) { console.error(`[bots] ${d.name}: ${e.message}`); }
    }
    // spare time: older jobs' descriptions and apply links (in the background here; on Vercel inside the cron's time)
    for (const d of dueChores()) {
      if (!process.env.VERCEL) { choresSoon(d.userId, d.botId); continue; }
      if (deadline - Date.now() < 60_000) break;
      try { await botChores(d.userId, d.botId, { deadline }); } catch (e) { console.error(`[bots] ${d.name} spare time: ${e.message}`); }
    }
  } finally { ticking = false; }
  return n;
}

/** Start a run in the background (a local server). Returns false when it is already running. */
export function runBotSoon(userId, botId, opts = {}) {
  if (running.has(botId)) return false;
  runBot(userId, botId, opts).catch((e) => console.error(`[bots] ${e.message}`));
  return true;
}

/** The fox's view: the member's bots + the queue's counts. */
export function botStatus(user) {
  const ids = new Set(ownProfiles(user.id).map((p) => p.id));
  const fresh = getDb().matches.filter((m) => ids.has(m.profileId) && m.status === 'new');
  return {
    now: nowIso(),
    name: String(user.name || '').split(/\s+/)[0] || '',
    bots: botsOf(user).map((b) => {
      const v = botView(b);
      if (v.progress) v.progress = { ...v.progress, seconds: Math.round((Date.now() - v.progress.startedAt) / 1000) };
      if (v.chore) v.chore = { ...v.chore, seconds: Math.round((Date.now() - v.chore.startedAt) / 1000) };
      return { ...v, log: undefined, news: (b.log || []).filter((e) => e.at > (b.seenAt || '')).slice(-5) };
    }),
    queue: { new: fresh.length, direct: fresh.filter((m) => directLink(m)).length, digging: fresh.filter((m) => m.companyLink?.state === 'pending').length },
    open: '/app.html#queue',
    settings: '/app.html#bots',
  };
}

export function markSeen(user, botId = '') {
  for (const b of botsOf(user)) if (!botId || b.id === botId) patchBot(user.id, b.id, { seenAt: nowIso() });
}
