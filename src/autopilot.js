// Autopilot: runs each enabled profile's search on its schedule and puts new matching jobs
// in that profile's apply queue, each with a ready application packet.
//
// It does NOT submit applications. Job sites (ZipRecruiter, Indeed, LinkedIn, Jobright) forbid
// automated applications, and company career sites protect their forms with CAPTCHAs. The
// queue makes applying a quick copy-and-paste job for a person instead.

import { fetchAllDetailed, filterJobs } from './collect.js';
import { normalizeUrl, boardJobKey } from './normalize.js';
import { getDb } from './store.js';
import { searchOptions, applicationPacket } from './profiles.js';
import { withUserKeys } from './user-keys.js';
import { tailorPendingMatches, cleanDescription } from './tailor.js';
import { isBlockedJob, blockedSites, withUserBlocks } from './blocked-sites.js';
import { nextRun } from './schedule.js';
import { ALL_SOURCES } from './sources/index.js';
import { shareJobs, withSharedPrefs, sharedPrefs } from './shared-links.js';
import { syncFollowed } from './share-links.js';
import { appliedKeys, appliedBefore, appliedIndex, appliedTwin } from './applied.js';
import { atsFor, withAtsFit } from './ats-score.js';
import { wantsLink, linkFromListing, linkSite, perRun as linksPerRun, resolveCompanyLinks, resolveSoon } from './company-link.js';

// No "saved" stage any more (2026-12-24 user request "remove saved feature"): opening a job leaves it in New. Jobs
// stored as 'saved' before are moved back to New (cleanup.js `savedToNew`); a 'saved' sent by an old page means New.
export const MATCH_STATUSES = ['new', 'applied', 'interview', 'offer', 'rejected', 'skipped'];
export const statusOf = (s) => (s === 'saved' ? 'new' : s);
const KEEP_PER_PROFILE = 2000; // with every found job queued (2026-12-25), a little more room
// Full job descriptions (for ✨ Tailor) are kept for the best new matches of each run and for the newest matches
// of a profile; older ones keep only a 400-character snippet, so the stored queue stays small (Redis loads it whole).
const DESCRIBE_PER_RUN = () => Number(process.env.QUEUE_DESCRIPTIONS) || 30;
const KEEP_DESCRIPTIONS = 300;
const MAX_DESCRIPTION = 8000;
const titleKey = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');

// Clear jobs (Review & apply, 2026-12-21 user request "clear searched job links"): the stages that can be cleared, and
// the jobs cleared with "Keep them out of later searches" remembered on the profile (link + title/company keys, newest
// last, at most MAX_CLEARED_KEYS) so searches don't queue them again.
export const CLEARABLE_STATUSES = ['new', 'skipped'];
export const MAX_CLEARED_KEYS = 4000;
const clearedKeys = (profile) => (Array.isArray(profile?.clearedKeys) ? profile.clearedKeys : []);
/** The profile's cleared keys with these matches' keys added (each key once, the newest kept). */
export function withCleared(profile, list) {
  const all = [...clearedKeys(profile), ...list.flatMap((m) => [m.urlKey, m.titleKey]).filter(Boolean)];
  const seen = new Set();
  const out = [];
  for (let i = all.length - 1; i >= 0 && out.length < MAX_CLEARED_KEYS; i--) {
    if (!seen.has(all[i])) { seen.add(all[i]); out.push(all[i]); }
  }
  return out.reverse();
}
/** Every key a search must not queue again for this profile: its queued jobs and the ones it cleared. */
/** Every key of a job: its link, title + company and, on LinkedIn / Indeed, the board's job id. */
const keysOf = (j) => [normalizeUrl(j.url), titleKey(j), boardJobKey(j.url)].filter(Boolean);
function knownKeys(profile) {
  const known = new Set();
  // cleared ones: their link keys may be LinkedIn / Indeed links, so their job ids count too
  for (const k of clearedKeys(profile)) { known.add(k); const id = boardJobKey(k); if (id) known.add(id); }
  for (const m of getDb().matches.filter((x) => x.profileId === profile.id)) {
    known.add(m.urlKey); known.add(m.titleKey);
    const id = boardJobKey(m.job?.url) || boardJobKey(m.urlKey);
    if (id) known.add(id);
  }
  return known;
}

const running = new Set(); // profile ids being run right now

/**
 * Search for one profile now and queue the new matches.
 * Returns { found, added, skippedKnown, sources }.
 */
export async function runProfile(profileId, { cache = null, waitMs = 60_000, reason = 'schedule', actors, depth, links, resolveNow = true } = {}) {
  const { profiles, users } = getDb();
  const profile = profiles.get(profileId);
  if (!profile) throw new Error('No such profile.');
  if (running.has(profileId)) return { busy: true };
  running.add(profileId);
  const startedAt = new Date().toISOString();
  try {
    // "Search now" (manual) is a deep search: Google per skill and job site, more pages from the paid APIs.
    // Scheduled runs go as deep as the profile's autopilot setting says.
    // The profile owner's own SerpApi / Brave / Adzuna keys (Settings), if they added any.
    const owner = users.get(profile.userId);
    // + the sites the owner blocked (Settings → Blocked job sites): not searched, their links dropped
    // + JobLink Shared: other members' paid finds, unless the owner turned that off
    const opts = withSharedPrefs(withUserBlocks(withUserKeys(searchOptions(profile, { depth: reason === 'manual' ? 'deep' : depth || undefined }), owner), owner), owner);
    // the Apify actors ticked in "Search now" (saved on the profile, so scheduled runs use them too; none saved = all)
    const picked = Array.isArray(actors) ? actors : Array.isArray(profile.searchActors) ? profile.searchActors : null;
    if (picked) opts.apifyActors = picked;
    const { jobs: raw, status } = await fetchForRun(profile, opts, { cache, waitMs, reason, owner });
    const found = filterJobs(raw, opts);
    try { shareJobs(found, owner); } catch (e) { console.warn(`[shared] ${e.message}`); }

    // every job found (user request 2026-12-25 "show me all job posts"); a scheduled run: the profile's number (0 = all)
    // (the job-seeking bot queues all too)
    const perRun = reason === 'manual' || reason === 'bot' ? 0 : Number(profile.auto?.maxPerRun) || 0;
    const { added, fresh, skippedApplied } = queueJobs(profile, found, { runAt: startedAt, reason, limit: perRun || Infinity, links, resolveNow });
    // share links the owner syncs into this profile: their new jobs too
    let synced = 0;
    try { if (owner?.syncs?.length) synced = syncFollowed(owner, { profileId }).reduce((n, r) => n + (r.added || 0), 0); } catch (e) { console.warn(`[sync] ${e.message}`); }

    const summary = {
      at: startedAt,
      reason,
      found: found.length,
      added: added.length,
      synced,
      skippedKnown: found.length - fresh.length,
      skippedApplied, // applied to before (any profile): never queued again
      wide: opts.wide,
      depth: opts.depth,
      // where the found jobs' links go, e.g. { ziprecruiter: 12, indeed: 8, greenhouse: 5 }
      byPlatform: found.reduce((o, j) => { const k = j.platform || j.source; o[k] = (o[k] || 0) + 1; return o; }, {}),
      sources: status.map((s) => ({ source: s.source, ok: s.ok, count: s.count, cached: s.cached || undefined, skipped: s.skipped, pending: s.pending, error: s.error, note: s.note })),
    };
    profiles.update(profileId, {
      lastRun: summary,
      lastRunAt: startedAt,
      nextRunAt: nextRun(profiles.get(profileId)?.auto || profile.auto, Date.now()),
    });
    return { ...summary, addedIds: added.map((m) => m.id) };
  } catch (e) {
    profiles.update(profileId, {
      lastRun: { at: startedAt, reason, error: e.message },
      lastRunAt: startedAt,
      nextRunAt: new Date(Date.now() + 3600_000).toISOString(), // retry in an hour
    });
    throw e;
  } finally {
    running.delete(profileId);
  }
}

/**
 * The run's jobs. Scheduled runs of a member who saves credits (Settings → JobLink Shared, on by default) ask the free
 * sources and the shared pool first, and the paid APIs only when those didn't give a full run of new jobs.
 */
async function fetchForRun(profile, opts, { cache, waitMs, reason, owner }) {
  const prefs = sharedPrefs(owner);
  if (!['schedule', 'bot'].includes(reason) || !prefs.use || !prefs.saveCredits) return fetchAllDetailed(opts, cache, { waitMs });
  const wanted = opts.sources?.length ? opts.sources : Object.keys(ALL_SOURCES);
  const free = wanted.filter((n) => ALL_SOURCES[n] && !ALL_SOURCES[n].needsKey);
  const paid = wanted.filter((n) => ALL_SOURCES[n]?.needsKey);
  const first = await fetchAllDetailed({ ...opts, sources: free }, cache, { waitMs });
  const fresh = newJobsCount(profile, filterJobs(first.jobs, opts));
  const max = Number(profile.auto?.maxPerRun) || 25; // "all": the free sources are enough when they give 25+
  if (fresh < max) {
    const second = await fetchAllDetailed({ ...opts, sources: paid }, cache, { waitMs });
    return { jobs: [...first.jobs, ...second.jobs], status: [...first.status, ...second.status] };
  }
  const would = paid.filter((n) => ALL_SOURCES[n].enabled(opts) && (!ALL_SOURCES[n].wideOnly || opts.wide));
  const note = `not asked: shared links and free sources already gave ${fresh} new jobs (credits saved; Settings → JobLink Shared)`;
  return { jobs: first.jobs, status: [...first.status, ...would.map((n) => ({ source: n, skipped: note }))] };
}

/** How many of these jobs the profile's queue doesn't have yet. */
function newJobsCount(profile, jobs) {
  const known = knownKeys(profile);
  const applied = appliedKeys(profile.userId);
  return jobs.filter((j) => !keysOf(j).some((k) => known.has(k)) && !appliedBefore(j, applied)).length;
}

/**
 * Put jobs (already filtered and in best-first order) into a profile's apply queue, skipping any it
 * already has (same link, or same title + company) or cleared. Used by searches and by the Gmail alert import.
 * Returns { added: [match], fresh: [job], skippedApplied } (fresh = every job not queued before, even past `limit`;
 * skippedApplied = jobs left out because the person applied to them before, in any profile).
 */
export function queueJobs(profile, jobs, { runAt = new Date().toISOString(), reason = 'schedule', limit = Infinity, links, resolveNow = true } = {}) {
  const { matches } = getDb();
  const known = knownKeys(profile);
  // jobs this person applied to before, in any profile: not again ("+ Add job" from a pasted description is asked for)
  const applied = reason === 'added' ? new Set() : appliedKeys(profile.userId);
  // …also under another link and a slightly different title: same company + alike title or the same description
  const twins = reason === 'added' ? null : appliedIndex(profile.userId, { person: String(profile.email || profile.fullName || profile.id || '').trim().toLowerCase() });
  let skippedApplied = 0;
  const fresh = [];
  const blocked = blockedSites(process.env, getDb().users.get(profile.userId)?.blockedSites);
  // a job the profile has already, found again with its company logo (logos are kept since 2026-12-25): the logo is
  // added to the queued copy
  let byKey = null;
  const addLogo = (j, keys) => {
    if (!/^https:\/\//.test(j.logo || '')) return;
    if (!byKey) {
      byKey = new Map();
      for (const m of matches.filter((x) => x.profileId === profile.id && !x.job?.logo)) for (const k of keysOf(m.job || {})) byKey.set(k, m);
    }
    const m = keys.map((k) => byKey.get(k)).find(Boolean);
    if (m && !m.job?.logo) { matches.update(m.id, { job: { ...m.job, logo: j.logo } }); m.job = { ...m.job, logo: j.logo }; }
  };
  for (const j of jobs) {
    const keys = keysOf(j);
    if (keys.some((k) => known.has(k))) { addLogo(j, keys); continue; }
    if (appliedBefore(j, applied) || (twins?.byCo.size && appliedTwin({ job: j, description: j.description }, twins))) { skippedApplied++; continue; }
    if (isBlockedJob(j, blocked)) continue; // Jobgether + the owner's blocked sites (Gmail alerts skip filterJobs)
    keys.forEach((k) => known.add(k)); // the same job twice in one batch counts once
    fresh.push(j);
  }
  const added = [];
  // Auto bid: the best new matches of a search get their letter (and resume) tailored in the background.
  const autoTailor = ['letter', 'all'].includes(profile.auto?.tailor) && ['schedule', 'manual', 'gmail', 'bot'].includes(reason)
    ? Math.min(profile.auto.tailorMax || 5, 20) : 0;
  // LinkedIn jobs: the company's own application link is looked up in the background (company-link.js)
  // (the bot asks for its own number: it looks the links up itself, right after the run)
  let linkLeft = Number.isFinite(links) ? Math.max(0, links) : ['schedule', 'manual', 'gmail', 'import', 'share', 'bot'].includes(reason) ? linksPerRun() : 0;
  for (const [rank, job] of fresh.slice(0, limit).entries()) {
    const { description, ...slim } = job;
    const listed = linkFromListing(job); // a LinkedIn / Indeed actor's own apply link
    const lookLink = !listed && linkLeft > 0 && wantsLink(job);
    if (lookLink) linkLeft--;
    // the listing's description goes to the Codex AI when the company link has to be searched for
    const linkText = lookLink && String(description || '').length > 200 ? cleanDescription(description).slice(0, MAX_DESCRIPTION) : '';
    const pending = rank < autoTailor;
    // the listing's full text, when the source gave more than a snippet (boards, SerpApi, Remotive…)
    const full = rank < Math.max(DESCRIBE_PER_RUN(), autoTailor) && String(description || '').length > 400
      ? cleanDescription(description).slice(0, MAX_DESCRIPTION) : '';
    // fit = the ATS match of the profile's resume, from the whole listing (its keywords are kept on the job)
    const snippet = String(description || '').slice(0, 400);
    const ats = atsFor(profile, { job: { ...slim, snippet }, ...(full && { description: full }) }, { description: cleanDescription(description || '').slice(0, MAX_DESCRIPTION) });
    added.push(matches.insert({
      profileId: profile.id,
      runAt, // jobs of one run share it; `rank` keeps the run's best-first order
      rank,
      userId: profile.userId,
      status: 'new',
      urlKey: normalizeUrl(job.url),
      titleKey: titleKey(job),
      job: withAtsFit({ ...slim, snippet }, ats),
      ...(ats && { ats }),
      packet: applicationPacket(profile, job),
      foundBy: reason,
      ...((full || linkText) && { description: full || linkText }),
      ...(listed && { companyLink: listed }),
      ...(lookLink && { companyLink: { state: 'pending', from: linkSite(job), at: runAt } }),
      ...(pending && { tailorPending: profile.auto.tailor, description: full || cleanDescription(description).slice(0, MAX_DESCRIPTION) }),
    }));
  }
  trim(profile.id);
  if (resolveNow && added.some((m) => m.companyLink?.state === 'pending')) resolveSoon(); // LinkedIn jobs' company links, in the background
  return { added, fresh, skippedApplied };
}

/** Keep the queue bounded: drop the oldest new/skipped matches past KEEP_PER_PROFILE. */
function trim(profileId) {
  const { matches } = getDb();
  const mine = matches.filter((m) => m.profileId === profileId);
  // descriptions nobody tailored with, past the newest KEEP_DESCRIPTIONS: drop the text (a board job's can be fetched again)
  mine.filter((m) => m.description && !m.tailored && !m.tailorPending)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(KEEP_DESCRIPTIONS)
    .forEach((m) => matches.update(m.id, { description: null }));
  if (mine.length <= KEEP_PER_PROFILE) return;
  const droppable = mine.filter((m) => m.status === 'new' || m.status === 'skipped')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const extra = new Set(droppable.slice(0, mine.length - KEEP_PER_PROFILE).map((m) => m.id));
  matches.removeWhere((m) => extra.has(m.id));
}

/** Profiles whose autopilot is on, whose owner is approved, and whose next run is due. */
export function dueProfiles(now = Date.now()) {
  const { profiles, users } = getDb();
  return profiles.filter((p) => p.auto?.enabled
    && users.get(p.userId)?.status === 'approved'
    && !botCovers(users.get(p.userId), p.id)
    && (!p.nextRunAt || Date.parse(p.nextRunAt) <= now));
}

/** A job-seeking bot that is on looks after this profile's searches (bots.js): its own schedule then waits. */
export function botCovers(user, profileId) {
  return (user?.bots || []).some((b) => b.enabled && b.role === 'seeker' && (!b.profileIds?.length || b.profileIds.includes(profileId)));
}

let ticking = false;
/**
 * One scheduler pass: run every due profile, one after another. With `deadline` (ms timestamp) it starts
 * no new profile after that time; the rest stay due for the next pass (Vercel Cron has a time limit).
 */
export async function tick({ deadline = Infinity, ...opts } = {}) {
  if (ticking) return 0;
  ticking = true;
  let n = 0;
  try {
    // the bots whose time has come (bots.js; loaded here: it imports this module)
    try {
      const { botsTick } = await import('./bots.js');
      n += await botsTick({ deadline, cache: opts.cache });
    } catch (e) { console.error(`[bots] ${e.message}`); }
    for (const p of dueProfiles()) {
      if (Date.now() >= deadline) break;
      try {
        const r = await runProfile(p.id, { ...opts, reason: 'schedule' });
        if (!r.busy) n++;
        console.log(`[autopilot] ${p.label} (${p.id.slice(0, 8)}): ${r.found} matches, ${r.added} new`);
      } catch (e) {
        console.error(`[autopilot] ${p.label} (${p.id.slice(0, 8)}) failed: ${e.message}`);
      }
    }
    // Auto bid: tailor what the runs marked, while there is time.
    const t = await tailorPendingMatches({ deadline });
    if (t) console.log(`[auto bid] tailored ${t} job${t === 1 ? '' : 's'}`);
    // LinkedIn jobs still waiting for their company link
    const l = await resolveCompanyLinks({ deadline }).catch((e) => { console.warn(`[company link] ${e.message}`); return { done: 0 }; });
    if (l.done) console.log(`[company link] ${l.found} of ${l.done} found`);
  } finally {
    ticking = false;
  }
  return n;
}

/** Start the scheduler (checks every minute). Returns a stop function. */
export function startAutopilot({ cache = null, everyMs = 60_000 } = {}) {
  const timer = setInterval(() => { tick({ cache }).catch(() => {}); }, everyMs);
  timer.unref?.();
  setTimeout(() => tick({ cache }).catch(() => {}), 30_000).unref?.(); // first pass after start-up warm-up
  return () => clearInterval(timer);
}
