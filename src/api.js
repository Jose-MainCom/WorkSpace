// Account, profile, queue and admin endpoints.
//
//   POST   /api/auth/register {email, password, name, company?, note?, agree}  -> account waits for approval
//   POST   /api/auth/login    {email, password}                                -> sets the session cookie
//   POST   /api/auth/logout   {everywhere?}
//   GET    /api/me                                  -> current user
//   POST   /api/me/password   {current, next}
//   POST   /api/me/token                            -> new API token (shown once); DELETE to revoke
//   GET    /api/profiles                            -> your profiles (admin: all)
//   POST   /api/profiles                            -> create
//   GET|PUT|DELETE /api/profiles/:id
//   POST   /api/profiles/:id/run                    -> run its search now
//   GET    /api/profiles/:id/matches?status=new     -> its apply queue (+ page, perPage -> page, pages; q, platform, work, minFit, salary, since, posted, sort:
//                                                      see queue-filter.js; facets = what the filter menus offer)
//   GET    /api/profiles/:id/matches.csv?status=new -> the same as a CSV download (status may be a list; none = all)
//   PATCH  /api/matches/:id   {status?, from?: [status], note?, coverLetter?, confirm?: [kind], unconfirm?: [kind]}  -> applied / skipped /
//                                                      interview …; edit the letter; "check first" reasons confirmed (or
//                                                      not any more): all confirmed -> the job is ready to apply
//   POST   /api/profiles/:id/confirm {items: [{id, kinds}]}  -> confirm reasons on many jobs at once (the same reason
//                                                      across Check first) -> {matches: [{id, check, confirmed}], ready}
//   GET    /api/me/tailor                           -> Settings → Tailor: settings, engine (ai | rules | none), AI service,
//                                                      model, Claude presets, AI services, the key's state (see tailor.js)
//   PUT    /api/me/tailor {mode, provider, model, effort, length, tone, instructions, serverKey, autoTailor, resume}  -> save
//   GET    /api/me/autofill?url=                    -> the autofill extension: the queued job for that application page
//                                                      (+ what to fill in); apply-lookup.js
//   POST   /api/me/autofill/learn {matchId, answers:[{label, kind, value}]}  -> remember answers the person typed on
//                                                      that job's form (profile.learnedAnswers; filled next time)
//   POST   /api/me/autofill/answer {matchId, questions:[{id, label, kind, options, required, max}]}  -> answers for the
//                                                      questions the extension's rules don't know (form-answers.js)
//   POST   /api/profiles/:id/skill-notes {skills?}  -> "Experience by skill" written from the resume (AI or rules; not saved)
//   GET    /api/me/tailor/models?provider=          -> that AI service's models (live list, free ones marked)
//   POST   /api/me/tailor/test                      -> check the key + chosen model (free Models APIs)
//   POST   /api/profiles/:id/jobs/parse {text, url?} -> job fields read from a pasted description (+ fit)
//   POST   /api/profiles/:id/jobs {title, url, company, location, workType, salaryMin, salaryMax, skills,
//                                  description, tailor?}  -> add the job to the apply queue (tailor = tailor it now)
//   POST   /api/matches/:id/prepare {resume?, again?, description?}   -> ⚡ Auto apply for one job: description, letter (+ resume) and the
//                                                      "before you apply" check (apply-check.js). Never submits.
//   GET  /api/me/apify-actors[?profile=]           -> the Apify job actors on offer (the "Search now" picker), whether an
//                                                     Apify token is set, the profile's saved pick, jobs per actor
//   GET|PUT /api/me/blocked-sites {sites}          -> job sites this account never searches (names or domains)
//   POST   /api/profiles/:id/skip {ids, undo?}      -> ⚡ Auto apply: skip those jobs (new/saved -> skipped), or undo
//   POST   /api/profiles/:id/applied {ids, undo?}   -> ⚡ Auto apply → Apply: mark those applied (new/saved/skipped), or undo
//   POST   /api/profiles/:id/clear {status new|saved|skipped|'', q, platform, work, minFit, salary, since, posted, keepOut, dryRun}
//                                                   -> 🗑 remove those jobs (never applied ones); keepOut = later searches skip them
//   DELETE /api/profiles/:id/cleared                -> let the cleared jobs come back in searches
//   GET    /api/profiles/:id/resume.pdf|.docx|.txt  -> the profile's resume as a file (no job): the extension attaches it
//                                                      on pages that aren't in the queue (GET /api/me/autofill answers
//                                                      those with a stand-in job "profile:<id>": the profile used last)
//   POST   /api/profiles/:id/recheck                -> ⚡ Auto apply: prepared jobs checked again with the settings as they
//                                                      are now (added skills, fit, check); free, no AI
//   POST   /api/matches/:id/answers {answers:[{label, value}]}  -> the person's answers to its form's open required
//                                                      questions (form-preflight.js): saved answers; jobs checked again
//   POST   /api/matches/:id/form                     -> 🤖 the same job on the company's own Greenhouse / Lever / Ashby /
//                                                      Workable board (public APIs) -> job.companyUrl; misses kept a week
//   POST   /api/matches/:id/description              -> the job's full description: stored, its board's API, the company's
//                                                      own board (by title), or Google for Jobs (SerpApi key)
//   POST   /api/matches/:id/tailor {description?, resume?}  -> tailor the application for this job (+ the resume)
//   GET    /api/matches/:id/resume.pdf|.docx|.txt   -> its tailored resume as a file
//   GET    /api/matches/:id/cover-letter.pdf|.docx|.txt -> its cover letter as a file (same header as the resume)
//   GET    /api/admin/users?status=pending          -> admin only
//   PATCH  /api/admin/users/:id {status?, maxProfiles?}
//   GET    /api/admin/overview
//   GET|POST /api/admin/cleanup                     -> data left by deleted profiles: count it / remove it
//   POST   /api/resume/parse  {filename, data (base64)} or {text}  -> skills, years, contact (file not stored)
//   GET    /api/auth/providers                      -> { google } (no login needed)
//   GET    /api/auth/google/start?mode=login|link|gmail, /api/auth/google/callback   (see google.js)
//   GET    /api/me/keys                             -> your own job-search API keys (SerpApi, Brave, Adzuna,
//                                                      Brave, ZipRecruiter): set or not, last 4, usage, credits left
//   PUT    /api/me/keys {serpapi:{key}, adzuna:{appId, appKey}, …}  -> save ("" removes; left out = kept)
//   POST   /api/me/keys/test {service}              -> check the saved key with one small request (+ credits left)
//   DELETE /api/me/google                           -> stop signing in with Google (needs a password)
//   GET    /api/gmail                               -> Gmail job-alert import + reply tracking: status
//   PUT    /api/gmail {profileId?, trackReplies?}   -> which profile gets the alert jobs ('' = none); track replies
//   POST   /api/gmail/sync                          -> import now
//   POST   /api/gmail/imap {email, appPassword}     -> connect with a Google app password (IMAP, read only)
//   GET    /api/gmail/replies?profileId=            -> replies to applications (newest first), unmatched ones, numbers
//   POST   /api/gmail/replies/:id/link {matchId}    -> an unmatched reply is about this job (may move its status)
//   DELETE /api/gmail/replies/:id                   -> forget an unmatched reply
//   POST   /api/matches/:id/replies/:rid/unlink     -> not about this job: back to unmatched, status put back
//   DELETE /api/gmail                               -> disconnect (revokes Google access)

import {
  AuthError, register, login, createSession, sessionCookie, publicUser, changePassword,
  createApiToken, createFoxToken, isFoxToken, logoutEverywhere, setStatus,
} from './auth.js';
import { getDb, storageMode } from './store.js';
import { UserError } from './options.js';
import { validateProfile, profilesFor, canAccess, MAX_PROFILES, resumeFileName, coverLetterFileName, searchOptions } from './profiles.js';
import { sharedLinks, sharedAsJob, sharedPrefs, SHARED_DAYS } from './shared-links.js';
import { exportRows, exportJson, exportCsv, parseLinks, importJobs, importedJob } from './link-transfer.js';
import { createShare, ownShares, shareByToken, pruneShares, shareJobs, followShare, syncFollowed, followedShares, cleanFound, foundText } from './share-links.js';
import { filterJobs } from './collect.js';
import { withUserBlocks } from './blocked-sites.js';
import { applyCheck, withConfirmed } from './apply-check.js';
import { findMatchForUrl, autofillData, learnAnswers, cleanLearned, pageJob } from './apply-lookup.js';
import { answerQuestions, skillNotes } from './form-answers.js';
import { preflightForm, answerGaps } from './form-preflight.js';
import { runProfile, queueJobs, MATCH_STATUSES, CLEARABLE_STATUSES, statusOf, withCleared } from './autopilot.js';
import { nextRun, scheduleText } from './schedule.js';
import { resumeText, ResumeError, MAX_UPLOAD } from './resume-text.js';
import { readResume, jobFit, candidateFrom } from './skills.js';
import { handleGoogle, googleConfigured, googleSignin } from './google.js';
import { gmailView, setGmailSettings, syncGmail, disconnectGmail, userMatches, GmailError, connectGmailImap } from './gmail.js';
import { replyPatch, unlinkPatch, replyStats } from './gmail-replies.js';
import { matchesToCsv } from './output.js';
import { setupWarnings } from './platform.js';
import { keysView, saveKeys, testKey, refreshQuotas, withUserKeys, userKeys } from './user-keys.js';
import { apifyActorList, cleanActorKeys } from './sources/key-apis.js';
import { apiKey } from './sources/keys.js';
import { filterMatches, sortMatches, facets, hasFilters } from './queue-filter.js';
import { linkSite, resolveCompanyLinks, resolveSoon } from './company-link.js';
import { atsUpdate, resumeReadability, withAtsFit } from './ats-score.js';
import { rememberApplied, skipAppliedTwins, APPLIED_STATUSES } from './applied.js';
import { parseJob, tailorMatch, saveTailored, tailorView, saveTailorSettings, testTailor, listModels, loadDescription, cleanDescription, jobFromFields, MAX_DESCRIPTION, refreshedRulesResume, refitJob, findCompanyForm, autoFormOf, tailorSettings, addedSkillLimit, withSkillLimit, resumeRules } from './tailor.js';
import { resumePdf, resumeDocx, resumePlainText, letterPdf, letterDocx, letterPlainText } from './resume-doc.js';
import { platformOf, normalizeUrl, boardJobKey } from './normalize.js';
import { hiddenMatch, blockedSites, cleanBlockedSites, KNOWN_SITES, MAX_BLOCKED } from './blocked-sites.js';
import { activity } from './activity.js';
import { cleanOrphans } from './cleanup.js';
import { companyIcon } from './logos.js';
import { BOT_ROLES, EVERY_HOURS, MIN_MINUTES, MAX_MINUTES, MAX_BOTS, foxSeen, botsOf, botView, createBot, updateBot, deleteBot, runBot, runBotSoon, botStatus, markSeen, botChores, choresSoon, choresLeft, SPARE_MAX } from './bots.js';

/** The sites hidden in a profile's queue: everyone's, plus its owner's own blocked sites. */
const ownerBlocks = (p) => blockedSites(process.env, getDb().users.get(p.userId)?.blockedSites);

export async function readJson(req, max = 64_000) {
  const body = await new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > max) { reject(new UserError('Request body too large.')); req.destroy(); }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
  if (!body) return {};
  try { return JSON.parse(body); } catch { throw new UserError('Send a JSON body.'); }
}

const json = (res, status, body, headers = {}) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
};

function profileView(full, { withStats = true } = {}) {
  // the cleared jobs' keys stay on the server: only how many
  const { clearedKeys, ...p } = full;
  p.clearedCount = Math.ceil((clearedKeys?.length || 0) / 2);
  if (!withStats) return p;
  const counts = {};
  const blocked = ownerBlocks(p);
  for (const m of getDb().matches.filter((x) => x.profileId === p.id && !hiddenMatch(x, blocked))) counts[m.status] = (counts[m.status] || 0) + 1;
  return { ...p, counts, scheduleText: scheduleText(p.auto) };
}

/**
 * Handle account/profile/admin routes. Returns true when the route was handled.
 * ctx: { user, ip, secure, cache, rateLimited(key) }
 */
export async function handleApi(req, res, url, ctx) {
  const { pathname } = url;
  const m = req.method;
  const { user } = ctx;
  const seg = pathname.split('/').filter(Boolean); // ['api', ...]

  try {
    // ------------------------------------------------------------ Google sign-in / Gmail connection (redirects)
    if (await handleGoogle(req, res, url, ctx)) return true;

    // ------------------------------------------------------------ auth (no login needed)
    if (pathname === '/api/auth/register' && m === 'POST') {
      if (ctx.rateLimited(`register:${ctx.ip}`)) return json(res, 429, { error: 'Too many requests — wait a minute.' }), true;
      const u = register(await readJson(req));
      return json(res, 201, { ok: true, status: u.status, message: 'Thanks! Your account is waiting for approval. You can log in once it is approved.' }), true;
    }
    if (pathname === '/api/auth/login' && m === 'POST') {
      const u = login(await readJson(req), ctx.ip);
      const s = createSession(u);
      return json(res, 200, { user: publicUser(u) }, { 'Set-Cookie': sessionCookie(s.value, s.maxAge, ctx.secure) }), true;
    }
    if (pathname === '/api/auth/logout' && m === 'POST') {
      const body = await readJson(req);
      if (user && body.everywhere) logoutEverywhere(user);
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie('', 0, ctx.secure) }), true;
    }

    // ------------------------------------------------------------ everything below needs an approved account
    const isAccountRoute = pathname === '/api/me' || pathname.startsWith('/api/me/')
      || pathname.startsWith('/api/profiles') || pathname.startsWith('/api/matches/') || pathname.startsWith('/api/admin/')
      || pathname === '/api/resume/parse' || pathname === '/api/gmail' || pathname.startsWith('/api/gmail/')
      || pathname === '/api/shared' || pathname.startsWith('/api/shared/') || pathname === '/api/shares' || pathname.startsWith('/api/shares/')
      || pathname === '/api/logo' || pathname === '/api/bots' || pathname.startsWith('/api/bots/');
    if (!isAccountRoute) return false;
    if (!user) return json(res, 401, { error: 'Please log in.' }), true;

    if (pathname === '/api/me' && m === 'GET') {
      return json(res, 200, { user: publicUser(user), limits: { maxProfiles: user.maxProfiles || MAX_PROFILES() } }), true;
    }
    if (pathname === '/api/me/password' && m === 'POST') {
      const { current, next } = await readJson(req);
      const u = changePassword(user, current, next);
      const s = createSession(u); // stay logged in here; other sessions end
      return json(res, 200, { ok: true }, { 'Set-Cookie': sessionCookie(s.value, s.maxAge, ctx.secure) }), true;
    }
    if (pathname === '/api/me/token' && m === 'POST') {
      return json(res, 201, { token: createApiToken(user), note: 'Copy it now; it will not be shown again.' }), true;
    }
    if (pathname === '/api/me/token' && m === 'DELETE') {
      getDb().users.update(user.id, { apiTokenHash: null, apiTokenCreatedAt: null });
      return json(res, 200, { ok: true }), true;
    }

    // ------------------------------------------------------------ the customer's own search API keys
    if (pathname === '/api/me/keys' && m === 'GET') return json(res, 200, { keys: keysView(await refreshQuotas(user)) }), true;
    if (pathname === '/api/me/keys' && m === 'PUT') {
      return json(res, 200, { keys: keysView(saveKeys(user, await readJson(req, 4000))) }), true;
    }
    if (pathname === '/api/me/keys/test' && m === 'POST') {
      if (ctx.rateLimited(`keytest:${user.id}`, 6)) return json(res, 429, { error: 'Too many tests — wait a minute.' }), true;
      const { service } = await readJson(req);
      const r = await testKey(user, String(service || ''));
      return json(res, 200, { ...r, keys: keysView(getDb().users.get(user.id)) }), true;
    }

    // ------------------------------------------------------------ job sites this account never searches
    // the Apify job actors a "Search now" can run (key-apis.js APIFY_JOB_ACTORS, as the server offers them)
    if (pathname === '/api/me/apify-actors' && m === 'GET') {
      const pid = url.searchParams.get('profile');
      const prof = pid ? getDb().profiles.get(pid) : null;
      if (pid && (!prof || !canAccess(user, prof))) return json(res, 404, { error: 'No such profile.' }), true;
      const own = Boolean(userKeys(user).APIFY_TOKEN);
      return json(res, 200, {
        actors: apifyActorList(),
        token: Boolean(apiKey(withUserKeys({}, user), 'APIFY_TOKEN')), ownToken: own,
        perActor: Math.min(Math.max(Number(process.env.APIFY_JOBS_LIMIT) || 100, 10), 1000), // "Search now" is deep
        picked: Array.isArray(prof?.searchActors) ? prof.searchActors : null,
      }), true;
    }
    if (pathname === '/api/me/blocked-sites' && m === 'GET') {
      return json(res, 200, { sites: user.blockedSites || [], known: KNOWN_SITES, always: blockedSites(process.env), max: MAX_BLOCKED }), true;
    }
    if (pathname === '/api/me/blocked-sites' && m === 'PUT') {
      const { sites } = await readJson(req, 20_000);
      const r = cleanBlockedSites(sites);
      if (r.bad.length) throw new UserError(`Not a job site: ${r.bad.slice(0, 3).join(', ')} (use a name like LinkedIn or a domain like dice.com).`);
      const u = getDb().users.update(user.id, { blockedSites: r.sites });
      return json(res, 200, { sites: u.blockedSites }), true;
    }

    // ------------------------------------------------------------ JobLink Shared: every member's paid finds
    if (pathname === '/api/me/shared' && m === 'PUT') {
      const b = await readJson(req);
      const cur = user.shared || {};
      const next = { ...cur };
      for (const k of ['share', 'use', 'saveCredits']) if (typeof b[k] === 'boolean') next[k] = b[k];
      const u = getDb().users.update(user.id, { shared: next });
      return json(res, 200, { settings: sharedPrefs(u) }), true;
    }
    if (pathname === '/api/shared/seen' && m === 'POST') {
      getDb().users.update(user.id, { shared: { ...(user.shared || {}), seenAt: new Date().toISOString() } });
      return json(res, 200, { ok: true }), true;
    }
    // Overview charts: found / applied per day, week, month or year (?unit=, count=, offset= minutes east of UTC for
    // the person's midnight) and where the jobs came from (the profiles the member sees)
    // a company's icon for the job cards (src/logos.js): ?d=<its own domain>; 404 = none (the card shows initials)
    if (pathname === '/api/logo' && m === 'GET') {
      const icon = await companyIcon(url.searchParams.get('d'));
      if (!icon) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, max-age=86400' });
        res.end('No icon');
        return true;
      }
      res.writeHead(200, { 'Content-Type': icon.type, 'Content-Length': icon.body.length, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
      res.end(icon.body);
      return true;
    }
    // ------------------------------------------------------------ bots (bots.js): the job seeker (Kit 🦊) and its desktop fox
    if (pathname.startsWith('/api/bots') && isFoxToken(req.headers.authorization)) foxSeen.set(user.id, Date.now());
    if (pathname === '/api/bots' && m === 'GET') {
      const fresh = getDb().users.get(user.id) || user;
      const seen = foxSeen.get(user.id) || 0;
      return json(res, 200, {
        now: new Date().toISOString(), bots: botsOf(fresh).map((b) => ({ ...botView(b), left: choresLeft(fresh, b) })), spareMax: SPARE_MAX, roles: BOT_ROLES, everyHours: EVERY_HOURS, minMinutes: MIN_MINUTES, maxMinutes: MAX_MINUTES, maxBots: MAX_BOTS,
        fox: { hasToken: Boolean(fresh.foxTokenHash), createdAt: fresh.foxTokenCreatedAt || null, connected: Date.now() - seen < 45_000, seenAt: seen ? new Date(seen).toISOString() : null },
        profiles: getDb().profiles.filter((p) => p.userId === user.id).map((p) => ({ id: p.id, label: p.label, auto: Boolean(p.auto?.enabled) })),
      }), true;
    }
    if (pathname === '/api/bots/status' && m === 'GET') return json(res, 200, botStatus(getDb().users.get(user.id) || user)), true;
    // live: the same status as server-sent events, whenever it changes (checked every second; a comment every 15 s keeps
    // the line open). Not on Vercel (a function can't stay open): the fox asks /api/bots/status there.
    if (pathname === '/api/bots/stream' && m === 'GET') {
      if (process.env.VERCEL) return json(res, 404, { error: 'No live stream here: ask /api/bots/status.' }), true;
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
      res.write('retry: 3000\n\n');
      let last = '';
      const fox = isFoxToken(req.headers.authorization);
      const send = () => {
        const u = getDb().users.get(user.id);
        if (!u || u.status !== 'approved' || (fox && !u.foxTokenHash)) { res.end(); return; }
        if (fox) foxSeen.set(user.id, Date.now());
        const { now, ...st } = botStatus(u);
        const body = JSON.stringify(st);
        if (body !== last) { last = body; res.write(`event: status\ndata: ${JSON.stringify({ now, ...st })}\n\n`); }
      };
      send();
      const every = setInterval(send, 1000);
      const ping = setInterval(() => res.write(': ping\n\n'), 15_000);
      const stop = () => { clearInterval(every); clearInterval(ping); };
      req.on('close', stop);
      res.on('close', stop);
      return true;
    }
    if (pathname === '/api/bots/seen' && m === 'POST') {
      const body = await readJson(req);
      markSeen(getDb().users.get(user.id) || user, String(body.id || ''));
      return json(res, 200, { ok: true }), true;
    }
    if (pathname === '/api/bots/fox-token' && m === 'POST') {
      return json(res, 201, { token: createFoxToken(user), note: 'Paste it into the desktop fox now; it will not be shown again.' }), true;
    }
    if (pathname === '/api/bots/fox-token' && m === 'DELETE') {
      getDb().users.update(user.id, { foxTokenHash: null, foxTokenCreatedAt: null });
      return json(res, 200, { ok: true }), true;
    }
    if (pathname === '/api/bots' && m === 'POST') {
      const bot = createBot(getDb().users.get(user.id) || user, await readJson(req));
      return json(res, 201, { bot: botView(bot) }), true;
    }
    {
      const bm = pathname.match(/^\/api\/bots\/([\w-]{8,64})(\/run|\/chores)?$/);
      if (bm) {
        const fresh = getDb().users.get(user.id) || user;
        if (!botsOf(fresh).some((b) => b.id === bm[1])) return json(res, 404, { error: 'No such bot.' }), true;
        // spare time now: older jobs' missing descriptions and apply links
        if (bm[2] === '/chores' && m === 'POST') {
          if (ctx.rateLimited(`botchores:${user.id}`, 4)) return json(res, 429, { error: 'Too many — wait a minute.' }), true;
          if (process.env.VERCEL) {
            const r = await botChores(user.id, bm[1], { deadline: Date.now() + 50_000 });
            return json(res, 200, { started: Boolean(r && !r.busy), busy: Boolean(r?.busy), chores: r?.busy ? null : r }), true;
          }
          const started = choresSoon(user.id, bm[1]);
          return json(res, 202, { started, busy: !started }), true;
        }
        if (bm[2] === '/run' && m === 'POST') {
          if (ctx.rateLimited(`botrun:${user.id}`, 6)) return json(res, 429, { error: 'Too many runs — wait a minute.' }), true;
          // Vercel: the run happens inside this request (≤ 50 s); a local server runs it in the background
          if (process.env.VERCEL) {
            const r = await runBot(user.id, bm[1], { reason: 'manual', deadline: Date.now() + 50_000, cache: ctx.cache, waitMs: 25_000 });
            return json(res, 200, { started: !r.busy, busy: Boolean(r.busy), run: r.busy ? null : r }), true;
          }
          const started = runBotSoon(user.id, bm[1], { reason: 'manual', cache: ctx.cache });
          return json(res, 202, { started, busy: !started }), true;
        }
        if (!bm[2] && m === 'PUT') return json(res, 200, { bot: botView(updateBot(fresh, bm[1], await readJson(req))) }), true;
        if (!bm[2] && m === 'DELETE') return json(res, 200, { ok: deleteBot(fresh, bm[1]) }), true;
      }
    }
    if (pathname === '/api/me/activity' && m === 'GET') {
      const ids = new Set(profilesFor(user).map((p) => p.id));
      const q = url.searchParams;
      return json(res, 200, activity(getDb().matches.filter((x) => ids.has(x.profileId)), {
        unit: q.get('unit') || 'week', count: q.get('count') || q.get('weeks') || undefined, offset: Number(q.get('offset')) || 0,
      })), true;
    }
    if (pathname === '/api/shared/summary' && m === 'GET') {
      return json(res, 200, sharedSummary(user)), true;
    }
    if (pathname === '/api/shared' && m === 'GET') {
      return json(res, 200, sharedList(user, url.searchParams)), true;
    }
    if (pathname === '/api/shared' && m === 'DELETE') {
      if (user.role !== 'admin') return json(res, 403, { error: 'Only an admin can clear the shared links.' }), true;
      const n = getDb().shared.removeWhere(() => true);
      return json(res, 200, { removed: n }), true;
    }

    // ------------------------------------------------------------ share links: one live link others open and sync
    const keyOf = (known) => (j) => known.has(normalizeUrl(j.url)) || known.has(`${j.title}|${j.company || ''}`.toLowerCase().replace(/\s+/g, ' '));
    if (pathname === '/api/shares' && m === 'GET') {
      return json(res, 200, { shares: ownShares(user), following: followedShares(user, keyOf(knownKeys(user))) }), true;
    }
    if (pathname === '/api/shares' && m === 'POST') {
      if (ctx.rateLimited(`share:${user.id}`, 20)) return json(res, 429, { error: 'Too many share links: wait a minute.' }), true;
      const b = await readJson(req);
      pruneShares();
      const s = createShare(user, { profileId: b.profileId, found: cleanFound(b) });
      return json(res, 201, { share: ownShares(user).find((x) => x.id === s.id) }), true;
    }
    if (seg[1] === 'shares' && seg[2] && seg[2] !== 'sync' && seg.length === 3 && m === 'DELETE') {
      const s = getDb().shares.get(seg[2]);
      if (!s || (s.ownerId !== user.id && user.role !== 'admin')) return json(res, 404, { error: 'No such share link.' }), true;
      getDb().shares.update(s.id, { revoked: true });
      return json(res, 200, { ok: true }), true;
    }
    // sync: follow a link into one of my profiles (and add its new jobs now); sync again; stop
    if (pathname === '/api/shares/sync' && m === 'POST') {
      if (ctx.rateLimited(`import:${user.id}`, 20)) return json(res, 429, { error: 'Too many syncs: wait a minute.' }), true;
      const b = await readJson(req);
      if (b.all === true || b.token && !b.profileId) {
        const results = syncFollowed(getDb().users.get(user.id), { token: b.all ? '' : String(b.token || '') });
        return json(res, 200, { results, added: results.reduce((n, r) => n + (r.added || 0), 0) }), true;
      }
      const r = followShare(user, b.link || b.token, b.profileId);
      return json(res, 200, r), true;
    }
    if (pathname === '/api/shares/sync' && m === 'DELETE') {
      const token = String(url.searchParams.get('token') || '');
      getDb().users.update(user.id, { syncs: (user.syncs || []).filter((f) => f.token !== token) });
      return json(res, 200, { ok: true }), true;
    }
    // opening a share link (any approved member): the owner's current jobs, each marked when it's already theirs
    if (seg[1] === 'shares' && seg[2] === 'view' && seg[3] && seg.length === 4 && m === 'GET') {
      const s = shareByToken(seg[3]);
      if (!s) return json(res, 404, { error: 'This share link doesn\'t work any more: its owner turned it off.' }), true;
      if (s.ownerId !== user.id) getDb().shares.update(s.id, { views: (s.views || 0) + 1 });
      const have = keyOf(knownKeys(user));
      const links = shareJobs(s).map((j, i) => ({ i, ...j, have: have(j) }));
      const following = (user.syncs || []).find((f) => f.token === s.token) || null;
      return json(res, 200, { title: s.title, found: foundText(s.found), from: s.ownerName, mine: s.ownerId === user.id, createdAt: s.createdAt, links, following }), true;
    }
    // add only some of a link's jobs (picked on its page)
    if (seg[1] === 'shares' && seg[2] === 'view' && seg[3] && seg[4] === 'import' && m === 'POST') {
      if (ctx.rateLimited(`import:${user.id}`, 20)) return json(res, 429, { error: 'Too many imports: wait a minute.' }), true;
      const s = shareByToken(seg[3]);
      if (!s) return json(res, 404, { error: 'This share link doesn\'t work any more: its owner turned it off.' }), true;
      const b = await readJson(req);
      const p = getDb().profiles.get(String(b.profileId || ''));
      if (!p || !canAccess(user, p)) return json(res, 404, { error: 'No such profile.' }), true;
      const want = Array.isArray(b.items) ? new Set(b.items.map(Number)) : null;
      const jobs = shareJobs(s).filter((_, i) => !want || want.has(i)).map((j) => importedJob(j)).filter(Boolean)
        .map((j) => ({ ...j, source: 'share', id: `share:${s.id}:${j.id}` }));
      const r = importJobs(user, p, jobs, { reason: 'share' });
      if (r.added && s.ownerId !== user.id) getDb().shares.update(s.id, { adds: (s.adds || 0) + r.added });
      return json(res, 200, { added: r.added, duplicates: r.duplicates, blocked: r.blocked }), true;
    }

    // ------------------------------------------------------------ export the member's job links (JSON / CSV)
    const exp = pathname.match(/^\/api\/me\/links\.(json|csv)$/);
    if (exp && m === 'GET') {
      const { profiles, matches } = getDb();
      const own = profilesFor(user);
      const pid = url.searchParams.get('profile') || '';
      const chosen = pid ? own.filter((p) => p.id === pid) : own;
      if (pid && !chosen.length) return json(res, 404, { error: 'No such profile.' }), true;
      const ids = new Set(chosen.map((p) => p.id));
      // ?status=new,applied,interview (any of them; none = every job)
      const want = new Set(String(url.searchParams.get('status') || '').split(',').map((x) => x.trim()).filter((x) => MATCH_STATUSES.includes(x)));
      const rows = exportRows(matches.filter((x) => ids.has(x.profileId) && (!want.size || want.has(x.status))), new Map(chosen.map((p) => [p.id, p])));
      const body = Buffer.from(exp[1] === 'json' ? exportJson(rows) : `\uFEFF${exportCsv(rows)}`);
      const name = `job-links${pid ? `-${String(profiles.get(pid)?.label || 'profile').replace(/[^\w-]+/g, '-').slice(0, 40)}` : ''}-${new Date().toISOString().slice(0, 10)}.${exp[1]}`;
      res.writeHead(200, {
        'Content-Type': exp[1] === 'json' ? 'application/json; charset=utf-8' : 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${name}"`, 'Content-Length': body.length, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
      });
      res.end(body);
      return true;
    }

    if (pathname === '/api/me/google' && m === 'DELETE') {
      if (!user.passwordHash) throw new UserError('Set a password first (Change password), or you could not log in any more.');
      getDb().users.update(user.id, { googleSub: null, googleEmail: null });
      return json(res, 200, { ok: true }), true;
    }

    // ------------------------------------------------------------ Gmail job-alert import
    if (pathname === '/api/gmail' && m === 'GET') {
      return json(res, 200, { configured: googleConfigured(), signin: googleSignin(), ...gmailView(user) }), true;
    }
    if (pathname === '/api/gmail' && m === 'PUT') {
      const body = await readJson(req);
      const pick = {};
      if (body.profileId !== undefined) pick.profileId = body.profileId;
      if (body.trackReplies !== undefined) pick.trackReplies = body.trackReplies;
      return json(res, 200, gmailView(setGmailSettings(user, pick))), true;
    }
    if (pathname === '/api/gmail/replies' && m === 'GET') {
      const only = url.searchParams.get('profileId') || '';
      const mine = userMatches(user).filter((x) => !only || x.profileId === only);
      const recent = mine.flatMap((x) => (x.replies || []).map((r) => ({
        ...r, matchId: x.id, profileId: x.profileId, status: x.status, statusBy: x.statusBy?.replyId === r.id,
        job: { title: x.job.title, company: x.job.company, url: x.job.url },
      }))).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 60);
      const g = getDb().users.get(user.id).gmail;
      return json(res, 200, {
        connected: Boolean(g), trackReplies: g ? g.trackReplies !== false : false, recent,
        unmatched: g?.unmatched || [], stats: replyStats(mine), lastSyncAt: g?.lastReplySyncAt || null,
      }), true;
    }
    const replyRoute = pathname.match(/^\/api\/gmail\/replies\/([\w-]{1,100})(\/link)?$/);
    if (replyRoute && ((replyRoute[2] && m === 'POST') || (!replyRoute[2] && m === 'DELETE'))) {
      const db = getDb();
      const g = user.gmail;
      const reply = (g?.unmatched || []).find((r) => r.id === replyRoute[1]);
      if (!reply) return json(res, 404, { error: 'No such reply.' }), true;
      let item = null;
      if (replyRoute[2]) {
        const { matchId } = await readJson(req);
        item = db.matches.get(String(matchId || ''));
        if (!item || !canAccess(user, db.profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
        const patch = replyPatch(item, reply, { trusted: true }); // the person says which job it is about
        if (patch) item = db.matches.update(item.id, patch);
      }
      db.users.update(user.id, { gmail: { ...g, unmatched: g.unmatched.filter((r) => r.id !== reply.id) } });
      return json(res, 200, { ok: true, match: item }), true;
    }
    // connect with a Google app password (IMAP, read only): no Google OAuth client needed on the server
    if (pathname === '/api/gmail/imap' && m === 'POST') {
      if (ctx.rateLimited(`gmail-imap:${user.id}`, 5)) return json(res, 429, { error: 'Too many tries: wait a minute.' }), true;
      const body = await readJson(req, 2000);
      try {
        const saved = await connectGmailImap(user, body);
        return json(res, 200, { configured: googleConfigured(), signin: googleSignin(), ...gmailView(saved) }), true;
      } catch (e) {
        if (e instanceof GmailError) return json(res, 400, { error: e.message }), true;
        throw e;
      }
    }
    if (pathname === '/api/gmail/sync' && m === 'POST') {
      if (ctx.rateLimited(`gmail:${user.id}`, 6)) return json(res, 429, { error: 'Too many imports — wait a minute.' }), true;
      const r = await syncGmail(user.id, { reason: 'manual' });
      if (r.busy) return json(res, 409, { error: 'An import is already running.' }), true;
      return json(res, 200, { sync: r, gmail: gmailView(getDb().users.get(user.id)) }), true;
    }
    if (pathname === '/api/gmail' && m === 'DELETE') {
      await disconnectGmail(user);
      return json(res, 200, { ok: true }), true;
    }

    // ------------------------------------------------------------ tailor
    if (pathname === '/api/me/tailor' && m === 'GET') return json(res, 200, tailorView(user)), true;
    if (pathname === '/api/me/tailor' && m === 'PUT') {
      const skillRule = (u) => { const t = tailorSettings(u); return `${addedSkillLimit(t)}|${t.addMost}`; };
      const before = skillRule(user);
      const saved = saveTailorSettings(user, await readJson(req, 40000));
      // a new number of added skills (or "almost all"): the prepared jobs' resumes and checks follow it right away (free, no AI)
      let rechecked = null;
      if (skillRule(saved) !== before) {
        rechecked = { jobs: 0, changed: 0 };
        for (const p of getDb().profiles.filter((x) => x.userId === user.id)) {
          const r = recheckProfile(saved, p);
          rechecked.jobs += r.matches.length;
          rechecked.changed += r.changed;
        }
      }
      return json(res, 200, { ...tailorView(saved), ...(rechecked && { rechecked }) }), true;
    }
    // the autofill browser extension (extension/): the queued job for the application page it is on, and what to fill
    if (pathname === '/api/me/autofill' && m === 'GET') {
      if (ctx.rateLimited(`autofill:${user.id}`, 60)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const pageUrl = url.searchParams.get('url') || '';
      const found = findMatchForUrl(user, pageUrl, url.searchParams.get('match') || '');
      // a 🤖 run's job that repeats one applied to (another link, a reworded title, the same description): skipped
      if (found && url.searchParams.get('match') && found.match.status === 'new') {
        const [twin] = skipAppliedTwins(user.id, { ids: [found.match.id] });
        if (twin) found.match = twin;
      }
      if (found) return json(res, 200, autofillData(getDb().profiles.get(found.match.profileId), found.match, found.guess)), true;
      // not a job in the queue: still filled, from the profile used last (its resume, standard and saved answers)
      const p = !url.searchParams.get('match') && fillProfile(user, url.searchParams.get('profile') || '');
      if (!p) return json(res, 404, { error: 'This page isn\'t a job in your Job Collector queue, and you have no profile to fill it from. Add a profile, or open the job from Review & apply first.' }), true;
      return json(res, 200, pageData(p, pageMatch(p, pageUrl, url.searchParams.get('title') || ''))), true;
    }
    if (pathname === '/api/me/autofill/learn' && m === 'POST') {
      if (ctx.rateLimited(`learn:${user.id}`, 60)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, 200_000);
      const { match, profile } = extMatch(user, body) || {};
      if (!match) return json(res, 404, { error: 'No such job in your queue.' }), true;
      const { learned, saved } = learnAnswers(profile, body.answers, match.job.company || '');
      if (saved) getDb().profiles.update(profile.id, { learnedAnswers: learned });
      return json(res, 200, { saved, total: learned.length, learned: learned.map(({ q, label, kind, value, company }) => ({ q, label, kind, value, company })) }), true;
    }
    if (pathname === '/api/me/autofill/answer' && m === 'POST') {
      if (ctx.rateLimited(`answer:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, 200_000);
      const { match, profile } = extMatch(user, body) || {};
      if (!match) return json(res, 404, { error: 'No such job in your queue.' }), true;
      const r = await answerQuestions(user, profile, match, body.questions);
      if (!match.page) getDb().matches.update(match.id, { formAnswers: r.formAnswers });
      return json(res, 200, { answers: r.answers, engine: r.engine, why: r.why, who: r.who, model: r.model }), true;
    }
    if (pathname === '/api/me/tailor/models' && m === 'GET') {
      if (ctx.rateLimited(`models:${user.id}`, 20)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      return json(res, 200, await listModels(user, url.searchParams.get('provider') || '')), true;
    }
    if (pathname === '/api/me/tailor/test' && m === 'POST') {
      if (ctx.rateLimited(`tailortest:${user.id}`, 6)) return json(res, 429, { error: 'Too many checks: wait a minute.' }), true;
      const r = await testTailor(user);
      return json(res, 200, { ...r, ...tailorView(getDb().users.get(user.id)) }), true;
    }

    // ------------------------------------------------------------ resume -> skills (nothing is stored)
    if (pathname === '/api/resume/parse' && m === 'POST') {
      if (ctx.rateLimited(`resume:${user.id}`, 20)) return json(res, 429, { error: 'Too many uploads — wait a minute.' }), true;
      const body = await readJson(req, Math.ceil(MAX_UPLOAD * 4 / 3) + 4096);
      let text;
      if (typeof body.text === 'string' && body.text.trim()) text = body.text.slice(0, 60_000);
      else if (typeof body.data === 'string' && body.data) {
        const buf = Buffer.from(body.data.replace(/^data:[^,]*,/, ''), 'base64');
        try {
          text = resumeText(buf, String(body.filename || ''));
        } catch (e) {
          if (e instanceof ResumeError) throw new UserError(e.message);
          throw new UserError('Could not read this file. Try another format (PDF, .docx or .txt) or paste the text.');
        }
      } else throw new UserError('Upload a resume file or paste its text.');
      const r = readResume(text);
      if (!r.skills.length) throw new UserError('No technical skills found in this resume. Check the file, or type your skills in.');
      // what an applicant system would trip over in this file's text (shown under the upload)
      return json(res, 200, { ...r, readability: resumeReadability(text) }), true;
    }

    // ------------------------------------------------------------ profiles
    const { profiles, matches, users } = getDb();
    if (pathname === '/api/profiles' && m === 'GET') {
      return json(res, 200, { profiles: profilesFor(user).map((p) => profileView(p)) }), true;
    }
    if (pathname === '/api/profiles' && m === 'POST') {
      const limit = user.maxProfiles || MAX_PROFILES();
      if (user.role !== 'admin' && profiles.filter((p) => p.userId === user.id).length >= limit) {
        throw new UserError(`You can have up to ${limit} profiles.`);
      }
      const v = validateProfile(await readJson(req));
      // a weekly schedule waits for its first day and time; "every N hours" runs at the next scheduler pass
      const p = profiles.insert({ userId: user.id, ...v, ...(v.auto.enabled && v.auto.mode === 'weekly' && { nextRunAt: nextRun(v.auto, Date.now()) }) });
      return json(res, 201, { profile: profileView(p) }), true;
    }
    if (seg[1] === 'profiles' && seg[2]) {
      const p = profiles.get(seg[2]);
      if (!canAccess(user, p)) return json(res, 404, { error: 'No such profile.' }), true;
      if (seg.length === 3 && m === 'GET') return json(res, 200, { profile: profileView(p) }), true;
      // the profile's resume as a file (laid out like the tailored ones, for no job in particular): the autofill
      // extension attaches it on application pages that aren't in the queue
      const baseFile = seg.length === 4 && seg[3].match(/^resume\.(pdf|docx|txt)$/);
      if (baseFile && m === 'GET') {
        if (!String(p.resumeText || '').trim()) return json(res, 404, { error: 'This profile has no resume: add it in the profile editor.' }), true;
        const { changes, ownSkills, ...doc } = resumeRules(p, { title: '', description: '' }, { matchedSkills: [] });
        const kind = baseFile[1];
        const body = kind === 'pdf' ? resumePdf(doc) : kind === 'docx' ? resumeDocx(doc) : Buffer.from(`${resumePlainText(doc)}\n`);
        res.writeHead(200, {
          'Content-Type': { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8' }[kind],
          'Content-Disposition': `attachment; filename="${resumeFileName(p, null, kind)}"`, 'Content-Length': body.length,
          'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
        });
        res.end(body);
        return true;
      }
      // import job links into this profile's queue: a file (JSON / CSV) or picked JobLink Shared links; never a job the
      // member already has in any profile
      if (seg[3] === 'import' && m === 'POST') {
        if (ctx.rateLimited(`import:${user.id}`, 20)) return json(res, 429, { error: 'Too many imports: wait a minute.' }), true;
        const body = await readJson(req, 3_000_000);
        let jobs;
        let invalid = 0;
        if (Array.isArray(body.sharedIds)) {
          const want = new Set(body.sharedIds.map(String).slice(0, 1000));
          jobs = sharedLinks().filter((s) => want.has(s.id)).map((s) => ({ ...sharedAsJob(s), source: 'shared' }));
        } else {
          ({ jobs, invalid } = parseLinks(body.text));
        }
        const r = importJobs(user, p, jobs, { reason: Array.isArray(body.sharedIds) ? 'shared' : 'import' });
        return json(res, 200, { added: r.added, duplicates: r.duplicates, blocked: r.blocked, invalid, total: jobs.length + invalid }), true;
      }
      if (seg.length === 3 && m === 'PUT') {
        const { userId, id, createdAt, lastRun, lastRunAt, nextRunAt, ...input } = await readJson(req);
        const next = validateProfile(input, p);
        // Turning autopilot on (or changing its interval) schedules a run right away; a weekly schedule waits for its
        // first day and time.
        const patch = { ...next };
        // the extension's saved form answers, edited in the profile editor (left out = kept as they are)
        if (input.learnedAnswers !== undefined) patch.learnedAnswers = cleanLearned(input.learnedAnswers);
        const when = (a) => JSON.stringify([a?.mode || 'every', a?.mode === 'weekly' ? [a.days, a.times, a.tz] : a?.everyHours]);
        if (next.auto.enabled && (!p.auto?.enabled || when(next.auto) !== when(p.auto))) {
          patch.nextRunAt = next.auto.mode === 'weekly' ? nextRun(next.auto, Date.now()) : null;
        }
        const saved = profiles.update(p.id, patch);
        // the queued jobs' fit and "Before you apply" checks follow the profile as saved (skills, resume, years…);
        // only the jobs whose result changed are written
        const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
        for (const x of matches.filter((y) => y.profileId === p.id && y.status === 'new')) {
          const job = refitJob(saved, x);
          const check = x.check && applyCheck(saved, { ...x, job });
          const fitSame = same([job.missingSkills, job.matchedSkills], [x.job.missingSkills, x.job.matchedSkills]);
          const checkSame = !check || same({ ...check, at: 0 }, { ...x.check, at: 0 });
          const ats = atsUpdate(saved, { ...x, job }); // a new resume: a new score
          const fitted = withAtsFit(job, ats !== undefined ? ats : x.ats); // the fit shown = the ATS match
          const fitSame2 = fitSame && fitted.fit === x.job.fit;
          if (!fitSame2 || !checkSame || ats !== undefined) matches.update(x.id, { job: fitted, ...(check && !checkSame && { check }), ...(ats !== undefined && { ats }) });
        }
        return json(res, 200, { profile: profileView(saved) }), true;
      }
      if (seg.length === 3 && m === 'DELETE') return json(res, 200, { ok: true, ...deleteProfile(p) }), true;
      if (seg[3] === 'skill-notes' && seg.length === 4 && m === 'POST') {
        if (ctx.rateLimited(`notes:${user.id}`, 6)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
        const body = await readJson(req);
        return json(res, 200, await skillNotes(user, p, { skills: Array.isArray(body.skills) ? body.skills : [] })), true;
      }
      if (seg[3] === 'run' && m === 'POST') {
        if (ctx.rateLimited(`run:${user.id}`, 6)) return json(res, 429, { error: 'Too many manual runs — wait a minute.' }), true;
        // the Apify actors ticked in the "Search now" picker: saved on the profile (scheduled runs use them too)
        const body = await readJson(req).catch(() => ({}));
        const actors = cleanActorKeys(body?.actors);
        if (actors) profiles.update(p.id, { searchActors: actors });
        const r = await runProfile(p.id, { cache: ctx.cache, waitMs: 50_000, reason: 'manual', ...(actors && { actors }) });
        if (r.busy) return json(res, 409, { error: 'This profile is already running.' }), true;
        return json(res, 200, { run: r }), true;
      }
      // look up the company links of this profile's LinkedIn jobs (new / saved) not looked up yet (or `ids`, again)
      if (seg[3] === 'company-links' && m === 'POST') {
        const body = await readJson(req).catch(() => ({}));
        // { resolve: true }: the page asks while lookups are pending (Vercel has no background work between requests:
        // without this they waited for the daily cron); a local server is already on them, in the background
        if (body?.resolve) {
          if (ctx.rateLimited(`clinks-go:${user.id}`, 10)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
          const pending = matches.filter((x) => x.profileId === p.id && x.companyLink?.state === 'pending' && x.status === 'new').map((x) => x.id);
          if (pending.length) {
            if (process.env.VERCEL) await resolveCompanyLinks({ ids: pending, deadline: Date.now() + 45_000, max: 12 });
            else resolveSoon();
          }
          const still = matches.filter((x) => x.profileId === p.id && x.companyLink?.state === 'pending' && x.status === 'new').length;
          return json(res, 200, { pending: still }), true;
        }
        if (ctx.rateLimited(`clinks:${user.id}`, 6)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
        const ids = Array.isArray(body.ids) ? new Set(body.ids.map(String)) : null;
        const list = matches.filter((x) => x.profileId === p.id && x.status === 'new' && linkSite(x.job)
          && (ids ? ids.has(x.id) && x.companyLink?.state !== 'found' : !x.companyLink && !x.job.companyUrl)).slice(0, 100);
        for (const x of list) matches.update(x.id, { companyLink: { state: 'pending', from: linkSite(x.job), at: new Date().toISOString() } });
        if (list.length) {
          if (process.env.VERCEL) await resolveCompanyLinks({ ids: list.map((x) => x.id), deadline: Date.now() + 45_000, max: 12 });
          else resolveSoon();
        }
        return json(res, 200, { queued: list.length }), true;
      }
      if ((seg[3] === 'matches' || seg[3] === 'matches.csv') && m === 'GET') {
        const csv = seg[3] === 'matches.csv';
        const status = url.searchParams.get('status');
        const limit = Math.min(Number(url.searchParams.get('limit')) || (csv ? 5000 : 200), csv ? 5000 : 1000);
        const params = Object.fromEntries(url.searchParams);
        const blocked = ownerBlocks(p);
        // New never list a job that repeats one applied to (moved to Skipped, `dupOf` says which)
        if (!csv && (!status || /new|saved/.test(status))) skipAppliedTwins(p.userId, { profileId: p.id });
        const stage = matches.filter((x) => x.profileId === p.id && (!status || status.split(',').includes(x.status)) && !hiddenMatch(x, blocked));
        // Filters and sort (default: newest run first; within a run, the search's best-first order).
        const filtered = sortMatches(filterMatches(stage, params), params.sort);
        // pages (Review & apply): ?page=2&perPage=20; without page, the first `limit` jobs
        const perPage = Math.min(Math.max(Number(url.searchParams.get('perPage')) || 20, 5), 2000); // "All" = 2000
        const pages = Math.max(1, Math.ceil(filtered.length / perPage));
        const page = !csv && url.searchParams.has('page') ? Math.min(Math.max(Math.floor(Number(url.searchParams.get('page'))) || 1, 1), pages) : 0;
        const list = page ? filtered.slice((page - 1) * perPage, page * perPage) : filtered.slice(0, limit);
        if (csv) {
          const slug = (t) => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
          const name = ['jobs', slug(p.label) || 'profile', status ? slug(status) : 'all', ...(hasFilters(params) ? ['filtered'] : []), new Date().toISOString().slice(0, 10)].join('-');
          res.writeHead(200, {
            'Content-Type': 'text/csv; charset=utf-8', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
            'Content-Disposition': `attachment; filename="${name}.csv"`,
          });
          res.end(matchesToCsv(list));
          return true;
        }
        return json(res, 200, {
          profile: { id: p.id, label: p.label }, count: list.length, matched: filtered.length, total: stage.length,
          ...(page && { page, pages, perPage }),
          facets: facets(stage), matches: list,
        }), true;
      }
      // Clear jobs (Review & apply): remove the jobs of a stage still to apply to (new / saved / skipped; '' = all three)
      // that match the list's filters. Never applied ones or Track. keepOut (default) remembers them so later searches
      // don't queue them again; dryRun only counts.
      if (seg[3] === 'clear' && seg.length === 4 && m === 'POST') {
        const body = await readJson(req);
        const asked = String(body.status || '');
        if (asked && !CLEARABLE_STATUSES.includes(asked)) throw new UserError(`Only ${CLEARABLE_STATUSES.join(', ')} jobs can be cleared.`);
        const statuses = asked ? [asked] : CLEARABLE_STATUSES;
        const blocked = ownerBlocks(p);
        const stage = matches.filter((x) => x.profileId === p.id && statuses.includes(x.status) && !x.appliedAt && !hiddenMatch(x, blocked));
        const filters = Object.fromEntries(['q', 'platform', 'work', 'minFit', 'salary', 'since', 'posted', 'link']
          .filter((k) => body[k] !== undefined && body[k] !== '').map((k) => [k, Array.isArray(body[k]) ? body[k].join(',') : String(body[k])]));
        const list = filterMatches(stage, filters);
        const byStatus = {};
        for (const x of list) byStatus[x.status] = (byStatus[x.status] || 0) + 1;
        if (body.dryRun === true) return json(res, 200, { count: list.length, total: stage.length, byStatus }), true;
        const keepOut = body.keepOut !== false;
        const gone = new Set(list.map((x) => x.id));
        matches.removeWhere((x) => gone.has(x.id));
        const saved = keepOut && list.length ? profiles.update(p.id, { clearedKeys: withCleared(p, list) }) : p;
        return json(res, 200, { cleared: list.length, byStatus, keptOut: keepOut, profile: profileView(saved) }), true;
      }
      // Let jobs cleared earlier come back in searches
      if (seg[3] === 'cleared' && seg.length === 4 && m === 'DELETE') {
        return json(res, 200, { profile: profileView(profiles.update(p.id, { clearedKeys: [] })) }), true;
      }
      // ⚡ Auto apply → skip jobs (one, the ticked ones, or every job with the same alert): this profile's jobs still to
      // apply to become "skipped", remembering the status before (`skippedFrom`); undo puts it back
      if (seg[3] === 'skip' && seg.length === 4 && m === 'POST') {
        const { ids, undo } = await readJson(req, 200_000);
        if (!Array.isArray(ids)) throw new UserError('ids: [id] expected.');
        const done = [];
        for (const id of [...new Set(ids.map(String))].slice(0, 1000)) {
          const item = matches.get(id);
          if (!item || item.profileId !== p.id) continue;
          if (undo === true) {
            if (item.status !== 'skipped') continue;
            matches.update(id, { status: 'new', skippedFrom: null });
          } else {
            if (item.status !== 'new' || item.appliedAt) continue;
            matches.update(id, { status: 'skipped', skippedFrom: item.status, statusBy: null });
          }
          done.push(id);
        }
        return json(res, 200, { ids: done, status: undo === true ? 'restored' : 'skipped' }), true;
      }
      // ⚡ Auto apply → Apply: jobs the person applied to (a run that didn't hear the site's confirmation, or by hand)
      // marked applied at once (new / saved / skipped -> applied), or undone right after
      if (seg[3] === 'applied' && seg.length === 4 && m === 'POST') {
        const { ids, undo } = await readJson(req, 200_000);
        if (!Array.isArray(ids)) throw new UserError('ids: [id] expected.');
        const done = [];
        for (const id of [...new Set(ids.map(String))].slice(0, 1000)) {
          const item = matches.get(id);
          if (!item || item.profileId !== p.id) continue;
          if (undo === true) {
            if (item.status !== 'applied' || !item.appliedFrom) continue;
            matches.update(id, { status: statusOf(item.appliedFrom), appliedFrom: null, ...(item.appliedAt === item.markedAt && { appliedAt: null }), markedAt: null });
          } else {
            if (!['new', 'skipped'].includes(item.status)) continue;
            const at = new Date().toISOString();
            matches.update(id, { status: 'applied', appliedFrom: item.status, statusBy: null, markedAt: at, ...(!item.appliedAt && { appliedAt: at }) });
          }
          done.push(id);
        }
        // the same job queued again (another link / profile): out of New, never sent twice
        const twins = undo === true ? [] : skipAppliedTwins(p.userId);
        return json(res, 200, { ids: done, status: undo === true ? 'restored' : 'applied', twins: twins.map((x) => x.id) }), true;
      }
      // ATS match scores (= the jobs' fit) for jobs that have none yet or an outdated one (queued before it existed, a
      // resume changed): free, no AI. { ids? } = only those jobs, else every new/saved one. -> { matches: [{ id, ats, fit }] }
      if (seg[3] === 'ats' && seg.length === 4 && m === 'POST') {
        if (ctx.rateLimited(`ats:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
        const body = await readJson(req);
        const only = Array.isArray(body.ids) ? new Set(body.ids.slice(0, 1000).map(String)) : null;
        const out = [];
        for (const x of matches.filter((y) => y.profileId === p.id && (only ? only.has(y.id) : y.status === 'new'))) {
          const ats = atsUpdate(p, x);
          if (ats === undefined) continue;
          const job = withAtsFit(x.job, ats);
          matches.update(x.id, { ats, ...(job !== x.job && { job }) });
          out.push({ id: x.id, ats, fit: job.fit ?? null });
        }
        return json(res, 200, { matches: out }), true;
      }
      // settings changed (Tailor's number of added skills, the profile…): the prepared jobs checked again, free
      if (seg[3] === 'recheck' && seg.length === 4 && m === 'POST') {
        if (ctx.rateLimited(`recheck:${user.id}`, 30)) return json(res, 429, { error: 'Too many re-checks: wait a minute.' }), true;
        return json(res, 200, recheckProfile(user, p)), true;
      }
      // the same "check first" reason confirmed on many jobs at once; only this profile's jobs still to apply to
      if (seg[3] === 'confirm' && seg.length === 4 && m === 'POST') {
        const { items } = await readJson(req, 200_000);
        if (!Array.isArray(items)) throw new UserError('items: [{ id, kinds }] expected.');
        const out = [];
        for (const it of items.slice(0, 1000)) {
          const x = matches.get(String(it?.id || ''));
          if (!x || x.profileId !== p.id || x.status !== 'new') continue;
          const saved = matches.update(x.id, confirmPatch(x, it.kinds, []));
          out.push({ id: saved.id, check: saved.check, confirmed: saved.confirmed });
        }
        return json(res, 200, { matches: out, ready: out.filter((x) => x.check?.level === 'ready').length }), true;
      }
      if (seg[3] === 'jobs' && seg[4] === 'parse' && seg.length === 5 && m === 'POST') {
        if (ctx.rateLimited(`tailor:${user.id}`, TAILOR_PER_MIN())) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
        const body = await readJson(req, MAX_DESCRIPTION * 4 + 4000);
        return json(res, 200, await parseJob(user, p, { text: body.text, url: body.url })), true;
      }
      if (seg[3] === 'jobs' && seg.length === 4 && m === 'POST') {
        const body = await readJson(req, MAX_DESCRIPTION * 4 + 8000);
        const f = addJobFields(body);
        const description = cleanDescription(body.description);
        const job = jobFromFields(f, description);
        const fit = jobFit(job, candidateFrom({ stack: p.skills || [], knownSkills: p.knownSkills || [], years: p.yearsExperience ?? null }));
        Object.assign(job, { matched: [], fit: fit.fit, matchedSkills: fit.matchedSkills, missingSkills: fit.missingSkills, fitNotes: fit.notes });
        const { added } = queueJobs(p, [job], { reason: 'added' });
        if (!added.length) {
          const dup = matches.find((x) => x.profileId === p.id && (x.urlKey === normalizeUrl(job.url) || x.titleKey === `${job.title}|${job.company}`.toLowerCase().replace(/\s+/g, ' ')));
          return json(res, 409, { error: `This job is already in the queue (${dup ? dup.status : 'known'}).`, match: dup || null }), true;
        }
        let item = matches.update(added[0].id, { description });
        let note = '';
        if (body.tailor && description.length >= 40) {
          if (ctx.rateLimited(`tailor:${user.id}`, TAILOR_PER_MIN())) note = 'Added. Tailoring waits: too many requests this minute.';
          else ({ item, note } = await applyTailor(user, p, item, {}));
        }
        return json(res, 201, { match: item, note }), true;
      }
    }

    // ⚡ Auto apply, one job at a time (the page loops and shows the progress): full description, tailored letter
    // (+ resume), then the "before you apply" check. Never submits anything: the person applies on the job site.
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'prepare' && m === 'POST') {
      let item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      const body = await readJson(req, MAX_DESCRIPTION * 4 + 4000);
      const pasted = typeof body.description === 'string' ? body.description : '';
      const resume = body.resume !== false && Boolean(String(p.resumeText || '').trim());
      // only a snippet so far: look for the full description first (company board, Google for Jobs); a job tailored
      // from its snippet earlier is tailored again when it turns up
      let foundNow = false;
      if (!pasted.trim() && String(item.description || '').length < 300) {
        const d = await loadDescription(item, { user, profile: p });
        foundNow = !d.why && d.from !== 'stored';
        item = matches.update(item.id, { descWhy: d.why || null });
      }
      // no form the extension can submit (a Himalayas / job-board link): the same job on the company's own board
      if (!autoFormOf(item.job)) { await findCompanyForm(item); item = matches.get(item.id); }
      const need = !item.tailored || (resume && !item.resume) || body.again === true || Boolean(pasted.trim()) || foundNow;
      let note = '';
      let tailored = false;
      if (need) {
        if (ctx.rateLimited(`tailor:${user.id}`, TAILOR_PER_MIN())) return json(res, 429, { error: 'Tailor limit reached for this minute.', retryIn: 20 }), true;
        try {
          const r = await applyTailor(user, p, item, { description: pasted, resume });
          item = r.item;
          note = r.note;
          tailored = true;
        } catch (e) {
          if (!(e instanceof UserError)) throw e;
          // no description: the check says so (paste it); any other reason is kept on the job
          const noDesc = /description/i.test(e.message);
          item = matches.update(item.id, { tailorError: noDesc ? null : e.message, descWhy: noDesc ? e.message : null });
          const why = noDesc ? null : e.message;
          note = why || '';
        }
      }
      // a Greenhouse form: its questions, answered in advance; the required ones left over go into the check
      try {
        const pre = await preflightForm(user, p, item);
        if (pre && !pre.error) item = matches.update(item.id, { formQuestions: pre.formQuestions, formGaps: pre.formGaps, formAnswers: pre.formAnswers });
      } catch (e) { console.warn(`[prepare] form questions for ${item.id}: ${e.message}`); }
      const check = applyCheck(p, item);
      const ats = atsUpdate(p, item); // jobs tailored earlier get theirs here
      const job = withAtsFit(item.job, ats !== undefined ? ats : item.ats);
      item = matches.update(item.id, { check, ...(ats !== undefined && { ats }), ...(job !== item.job && { job }) });
      return json(res, 200, { match: item, check, tailored, note }), true;
    }

    // ✍ the person's answers to a job's form questions (the check's 'questions' warning): saved answers from now on;
    // every other job of the profile whose form asks the same question is checked again
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'answers' && m === 'POST') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      if (ctx.rateLimited(`answers:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, 200_000);
      const r = answerGaps(p, item, body.answers);
      if (!r.saved) return json(res, 400, { error: 'Nothing to save: answer at least one of the questions.' }), true;
      profiles.update(p.id, { learnedAnswers: r.learned });
      matches.update(item.id, { formAnswers: r.formAnswers });
      const fresh = profiles.get(p.id);
      const out = [];
      for (const job of matches.filter((x) => x.profileId === p.id && x.formGaps?.length && x.status === 'new').slice(0, 300)) {
        try {
          const pre = await preflightForm(user, fresh, job);
          if (!pre || pre.error) continue;
          let u = matches.update(job.id, { formQuestions: pre.formQuestions, formGaps: pre.formGaps, formAnswers: pre.formAnswers });
          if (u.check) u = matches.update(job.id, { check: applyCheck(fresh, u) });
          out.push({ id: u.id, check: u.check, confirmed: u.confirmed || {}, formGaps: u.formGaps });
        } catch (e) { console.warn(`[answers] ${job.id}: ${e.message}`); }
      }
      return json(res, 200, { saved: r.saved, matches: out }), true;
    }

    // 🤖 a form the extension can submit: the same job on the company's own Greenhouse / Lever / Ashby / Workable board
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'form' && m === 'POST') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      if (ctx.rateLimited(`form:${user.id}`, 120)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req).catch(() => ({}));
      // paid: also Google for Jobs (one SerpApi request), when the free board lookup found nothing
      const r = await findCompanyForm(item, { paid: body?.paid === true, user, profile: p });
      return json(res, 200, { ...r, match: matches.get(item.id) }), true;
    }

    // LinkedIn job -> the company's own application link (company-link.js: board, Apify career sites, OpenAI web
    // search with the link checked); LinkedIn's page is never read
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'company-link' && m === 'POST') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      if (!linkSite(item.job)) return json(res, 400, { error: 'Only LinkedIn, Indeed and Glassdoor jobs are looked up this way.' }), true;
      if (ctx.rateLimited(`clink:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      await resolveCompanyLinks({ ids: [item.id], deadline: Date.now() + 55_000, max: 1 });
      const cur = matches.get(item.id);
      return json(res, 200, { companyLink: cur?.companyLink || null, match: cur }), true;
    }

    // the job's full description: stored, its company board's API, the same posting on the company's own board, or
    // Google for Jobs with a SerpApi key (never read from LinkedIn/Indeed/…); what is found is saved
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'description' && m === 'POST') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      if (ctx.rateLimited(`desc:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const r = await loadDescription(item, { user, profile: p });
      return json(res, 200, { ...r, match: matches.get(item.id) }), true;
    }
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'tailor' && m === 'POST') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      if (ctx.rateLimited(`tailor:${user.id}`, TAILOR_PER_MIN())) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, MAX_DESCRIPTION * 4 + 4000);
      const r = await applyTailor(user, p, item, {
        description: typeof body.description === 'string' ? body.description : '',
        resume: typeof body.resume === 'boolean' ? body.resume : undefined,
      });
      return json(res, 200, { match: r.item, note: r.note }), true;
    }
    // the tailored resume as a file: /api/matches/:id/resume.pdf | .docx | .txt
    const resumeFile = seg[1] === 'matches' && seg[2] && seg.length === 4 && seg[3].match(/^resume\.(pdf|docx|txt)$/);
    if (resumeFile && m === 'GET') {
      let item = matches.get(seg[2]);
      if (!item || !canAccess(user, profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
      if (!item.resume?.doc) return json(res, 404, { error: 'This job has no tailored resume yet: click ✨ Tailor on it.' }), true;
      // made by older built-in rules: made again in the current layout (the same skills added)
      const fresh = refreshedRulesResume(item, profiles.get(item.profileId));
      if (fresh) {
        const ats = atsUpdate(profiles.get(item.profileId), { ...item, resume: fresh });
        item = matches.update(item.id, { resume: fresh, ...(ats !== undefined && { ats, job: withAtsFit(item.job, ats) }) });
      }
      const kind = resumeFile[1];
      const doc = { name: profiles.get(item.profileId).fullName, ...item.resume.doc };
      const file = resumeFileName(profiles.get(item.profileId), item, kind); // the name of the resume they uploaded
      const body = kind === 'pdf' ? resumePdf(doc) : kind === 'docx' ? resumeDocx(doc) : Buffer.from(`${resumePlainText(doc)}\n`);
      res.writeHead(200, {
        'Content-Type': { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8' }[kind],
        'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      });
      res.end(body);
      return true;
    }

    // the tailored cover letter as a file to upload: /api/matches/:id/cover-letter.pdf | .docx | .txt
    const letterFile = seg[1] === 'matches' && seg[2] && seg.length === 4 && seg[3].match(/^cover-letter\.(pdf|docx|txt)$/);
    if (letterFile && m === 'GET') {
      const item = matches.get(seg[2]);
      const p = item && profiles.get(item.profileId);
      if (!item || !canAccess(user, p)) return json(res, 404, { error: 'No such match.' }), true;
      const text = String(item.packet?.coverLetter || '').trim();
      if (!text) return json(res, 404, { error: 'This job has no cover letter yet: click ✨ Tailor on it.' }), true;
      const kind = letterFile[1];
      const letter = { name: p.fullName || '', contact: item.resume?.doc?.contact?.length ? item.resume.doc.contact : [p.location, p.email, p.phone, p.links?.linkedin].filter(Boolean), text };
      const body = kind === 'pdf' ? letterPdf(letter) : kind === 'docx' ? letterDocx(letter) : Buffer.from(letterPlainText(letter));
      res.writeHead(200, {
        'Content-Type': { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8' }[kind],
        'Content-Disposition': `attachment; filename="${coverLetterFileName(p, item, kind)}"`, 'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      });
      res.end(body);
      return true;
    }

    // a reply put on the wrong job: back to the unmatched list, and the status it set is undone
    if (seg[1] === 'matches' && seg[2] && seg[3] === 'replies' && seg[4] && seg[5] === 'unlink' && m === 'POST') {
      const item = matches.get(seg[2]);
      if (!item || !canAccess(user, profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
      const r = unlinkPatch(item, seg[4]);
      if (!r) return json(res, 404, { error: 'No such reply.' }), true;
      const saved = matches.update(item.id, r.patch);
      const g = users.get(user.id).gmail;
      if (g) users.update(user.id, { gmail: { ...g, unmatched: [r.reply, ...(g.unmatched || []).filter((x) => x.id !== r.reply.id)].slice(0, 50) } });
      return json(res, 200, { match: saved }), true;
    }

    // ------------------------------------------------------------ queue items
    if (seg[1] === 'matches' && seg[2] && m === 'PATCH') {
      const item = matches.get(seg[2]);
      if (!item || !canAccess(user, profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
      const body = await readJson(req, 20_000);
      const { note, coverLetter, opened, confirm, unconfirm, from } = body;
      const status = body.status === undefined ? undefined : statusOf(body.status); // 'saved' (an old page) = New
      const patch = {};
      // "check first" reasons the person confirmed for this job (or takes back): the check's level follows
      if (Array.isArray(confirm) || Array.isArray(unconfirm)) Object.assign(patch, confirmPatch(item, confirm, unconfirm));
      if (opened === true) patch.openedAt = new Date().toISOString(); // the autofill extension looks for this job
      if (coverLetter !== undefined) {
        const letter = String(coverLetter).replace(/\r/g, '').trim().slice(0, 6000);
        if (!letter) throw new UserError('The cover letter is empty.');
        patch.packet = { ...item.packet, coverLetter: letter };
      }
      // `from`: change the status only when it is one of these now (the extension's "applied" can arrive late or twice:
      // it never takes a job back from Interview, Offer…)
      if (status !== undefined && !(Array.isArray(from) && !from.includes(item.status))) {
        if (!MATCH_STATUSES.includes(status)) throw new UserError(`Status must be one of ${MATCH_STATUSES.join(', ')}.`);
        patch.status = status;
        if (status !== item.status) patch.statusBy = null; // set by hand: not a reply's any more
        if (status === 'applied' && !item.appliedAt) patch.appliedAt = new Date().toISOString();
      }
      if (note !== undefined) patch.note = String(note).slice(0, 2000);
      const saved = matches.update(item.id, patch);
      // applied: the same job queued again (another link, another profile) leaves New, never sent twice
      const twins = patch.status && APPLIED_STATUSES.has(patch.status) && !APPLIED_STATUSES.has(item.status) ? skipAppliedTwins(item.userId) : [];
      return json(res, 200, { match: saved, ...(twins.length && { twins: twins.map((x) => x.id) }) }), true;
    }

    // ------------------------------------------------------------ admin
    if (seg[1] === 'admin') {
      if (user.role !== 'admin') return json(res, 403, { error: 'Admins only.' }), true;
      if (pathname === '/api/admin/users' && m === 'GET') {
        const status = url.searchParams.get('status');
        const list = users.filter((u) => !status || u.status === status)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
          .map((u) => ({ ...publicUser(u), profiles: profiles.filter((p) => p.userId === u.id).length }));
        return json(res, 200, { users: list }), true;
      }
      if (seg[2] === 'users' && seg[3] && m === 'PATCH') {
        const body = await readJson(req);
        let u = users.get(seg[3]);
        if (!u) return json(res, 404, { error: 'No such user.' }), true;
        if (body.status) u = setStatus(u.id, body.status, user);
        if (body.maxProfiles !== undefined) {
          const n = Number(body.maxProfiles);
          if (!(n >= 1 && n <= 100)) throw new UserError('maxProfiles must be 1–100.');
          u = users.update(u.id, { maxProfiles: n });
        }
        return json(res, 200, { user: publicUser(u) }), true;
      }
      // Storage clean-up: jobs, share links and synced links of profiles that no longer exist
      if (pathname === '/api/admin/cleanup' && (m === 'GET' || m === 'POST')) {
        return json(res, 200, { ...cleanOrphans({ dryRun: m === 'GET' }), done: m === 'POST' }), true;
      }
      if (pathname === '/api/admin/overview' && m === 'GET') {
        const all = users.all();
        return json(res, 200, {
          users: { total: all.length, pending: all.filter((u) => u.status === 'pending').length, approved: all.filter((u) => u.status === 'approved').length },
          profiles: { total: profiles.all().length, autopilot: profiles.filter((p) => p.auto?.enabled).length },
          matches: MATCH_STATUSES.reduce((o, s) => ({ ...o, [s]: matches.filter((x) => x.status === s).length }), {}),
          storage: storageMode(),
          setup: setupWarnings(),
        }), true;
      }
    }
    return json(res, 404, { error: 'Unknown endpoint' }), true;
  } catch (e) {
    if (e instanceof AuthError) return json(res, e.status, { error: e.message }), true;
    if (e instanceof UserError || e instanceof GmailError) return json(res, 400, { error: e.message }), true;
    throw e;
  }
}

// ---------------------------------------------------------------- tailor helpers

const WORK = ['remote', 'hybrid', 'onsite'];
const TAILOR_PER_MIN = () => Number(process.env.TAILOR_PER_MIN) || 10; // Tailor calls (Claude costs money) per user per minute
const text = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** Check the Add job form. */
function addJobFields(b = {}) {
  const title = text(b.title, 150);
  if (!title) throw new UserError('Enter the job title.');
  let url = text(b.url, 1000);
  try {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
    url = u.href;
  } catch {
    throw new UserError('Enter the job\'s link (https://…), so you can open it from the queue.');
  }
  const money = (v) => {
    if (v === '' || v == null) return null;
    const n = Number(String(v).replace(/[$,\s]/g, '').replace(/k$/i, '000'));
    if (!(n >= 1000 && n <= 2_000_000)) throw new UserError('Salary must be a yearly amount, e.g. 120000.');
    return Math.round(n);
  };
  let salaryMin = money(b.salaryMin);
  let salaryMax = money(b.salaryMax);
  if (salaryMin != null && salaryMax != null && salaryMin > salaryMax) [salaryMin, salaryMax] = [salaryMax, salaryMin];
  const skills = (Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(','))
    .map((s) => text(s, 40)).filter(Boolean).slice(0, 30);
  return {
    title, url, company: text(b.company, 120), location: text(b.location, 120),
    workType: WORK.includes(b.workType) ? b.workType : 'onsite',
    salaryMin: salaryMin ?? salaryMax, salaryMax: salaryMax ?? salaryMin, salaryText: text(b.salaryText, 80),
    skills, platform: platformOf(url),
  };
}

/** Tailor a queued job and save the result on it: { item, note }. */
async function applyTailor(user, profile, item, { description, resume }) {
  const r = await tailorMatch(user, profile, item, { description, resume });
  return { item: saveTailored(item, r), note: r.note };
}

const KIND = /^[a-z]{2,20}$/;
/** { confirmed, check } after confirming / taking back "check first" reasons on one job. */
function confirmPatch(item, confirm = [], unconfirm = []) {
  const now = new Date().toISOString();
  const confirmed = { ...item.confirmed };
  for (const k of (Array.isArray(confirm) ? confirm : []).slice(0, 20)) if (typeof k === 'string' && KIND.test(k) && !confirmed[k]) confirmed[k] = now;
  for (const k of (Array.isArray(unconfirm) ? unconfirm : []).slice(0, 20)) if (typeof k === 'string') delete confirmed[k];
  return { confirmed, ...(item.check && { check: withConfirmed(item.check, confirmed) }) };
}

/**
 * A profile deleted with everything that only made sense with it, so nothing of it stays in storage (Redis on Vercel
 * gets HDELs for each): its jobs, its share links (people syncing one see "The link was turned off"), the owner's
 * synced links going into it, and the owner's Gmail alert import into it (then off).
 */
function deleteProfile(p) {
  const { users, profiles, matches, shares } = getDb();
  // its applied jobs stay out of later searches after it's gone
  rememberApplied(matches.filter((x) => x.profileId === p.id));
  profiles.remove(p.id);
  const jobs = matches.removeWhere((x) => x.profileId === p.id);
  const links = shares.removeWhere((s) => s.profileId === p.id);
  const owner = users.get(p.userId);
  if (owner) {
    const patch = {};
    if ((owner.syncs || []).some((f) => f.profileId === p.id)) patch.syncs = owner.syncs.filter((f) => f.profileId !== p.id);
    if (owner.gmail?.profileId === p.id) patch.gmail = { ...owner.gmail, profileId: null };
    if (Object.keys(patch).length) users.update(owner.id, patch);
  }
  return { removed: { jobs, shareLinks: links } };
}

/**
 * ⚡ Auto apply → re-check: the profile's prepared jobs (new / saved, with a check) checked again against the settings
 * as they are now: fit from the profile, the tailored resume's added skills under the Tailor setting's number, then the
 * "before you apply" check. Free (no AI, no job-site requests). Only jobs whose result changed are written.
 * { matches: [{ id, check, confirmed, formGaps }], changed, levels: { ready, review, blocked } }
 */
function recheckProfile(user, p) {
  const { matches } = getDb();
  const settings = tailorSettings(user);
  const limit = addedSkillLimit(settings);
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const out = [];
  let changed = 0;
  const levels = { ready: 0, review: 0, blocked: 0 };
  for (const x of matches.filter((y) => y.profileId === p.id && y.status === 'new' && y.check)) {
    const job = refitJob(p, x);
    const resume = withSkillLimit({ ...x, job }, p, limit, { addMost: settings.addMost });
    const next = { ...x, job, ...(resume && { resume }) };
    const check = applyCheck(p, next);
    const patch = {};
    if (!same([job.missingSkills, job.matchedSkills], [x.job.missingSkills, x.job.matchedSkills])) patch.job = job;
    if (resume) patch.resume = resume;
    if (!same({ ...check, at: 0 }, { ...x.check, at: 0 })) patch.check = check;
    const ats = atsUpdate(p, next);
    if (ats !== undefined) patch.ats = ats;
    const fitted = withAtsFit(patch.job || x.job, ats !== undefined ? ats : x.ats); // the fit shown = the ATS match
    if (fitted.fit !== x.job.fit) patch.job = fitted;
    else if (patch.job) patch.job = { ...patch.job, fit: x.job.fit };
    const saved = Object.keys(patch).length ? matches.update(x.id, patch) : x;
    if (patch.resume || patch.check) changed++;
    levels[saved.check.level] = (levels[saved.check.level] || 0) + 1;
    out.push({ id: saved.id, check: saved.check, confirmed: saved.confirmed, ats: saved.ats || null, ...(saved.formGaps && { formGaps: saved.formGaps }) });
  }
  return { matches: out, changed, levels };
}

// ---------------------------------------------------------------- the autofill extension on pages not in the queue
const PAGE_ID = /^profile:(.+)$/;
/** The profile a page that isn't a queued job is filled from: the one asked for, else the one whose jobs were opened last. */
function fillProfile(user, want = '') {
  const own = profilesFor(user).filter((p) => p.userId === user.id);
  const list = own.length ? own : profilesFor(user);
  if (!list.length) return null;
  const asked = want && list.find((p) => p.id === want);
  if (asked) return asked;
  const ids = new Set(list.map((p) => p.id));
  const last = new Map();
  for (const x of getDb().matches.filter((y) => ids.has(y.profileId))) {
    const t = String(x.openedAt || x.appliedAt || '');
    if (t > (last.get(x.profileId) || '')) last.set(x.profileId, t);
  }
  return [...list].sort((a, b) => (last.get(b.id) || '').localeCompare(last.get(a.id) || ''))[0];
}
/** A stand-in queue job for such a page ("profile:<id>"; never saved). */
function pageMatch(profile, pageUrl, pageTitle, company = '') {
  const j = pageJob(pageUrl, pageTitle);
  return { id: `profile:${profile.id}`, profileId: profile.id, status: 'new', page: true, packet: {}, job: { title: j.title, company: String(company || j.company).slice(0, 100), url: pageUrl } };
}
function pageData(profile, match) {
  const d = autofillData(profile, match);
  const hasResume = Boolean(String(profile.resumeText || '').trim());
  return { ...d, page: { profileId: profile.id, label: profile.label || profile.fullName || '' }, match: { ...d.match, hasResume, tailored: false, hasLetter: false } };
}
/** The queued job (or a page's stand-in) an extension request is about, with its profile; null when not the person's. */
function extMatch(user, body) {
  const id = String(body?.matchId || '');
  const pm = id.match(PAGE_ID);
  if (pm) {
    const p = getDb().profiles.get(pm[1]);
    return canAccess(user, p) ? { match: pageMatch(p, String(body.url || ''), String(body.title || ''), String(body.company || '')), profile: p } : null;
  }
  const match = getDb().matches.get(id);
  const profile = match && getDb().profiles.get(match.profileId);
  return match && canAccess(user, profile) ? { match, profile } : null;
}

// ---------------------------------------------------------------- JobLink Shared views
const titleKeyOf = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');
/** urlKey / titleKey of every job the member already has (any profile). */
function knownKeys(user) {
  const known = new Set();
  for (const m of getDb().matches.filter((x) => x.userId === user.id)) {
    known.add(m.urlKey); known.add(m.titleKey);
    const id = boardJobKey(m.job?.url);
    if (id) known.add(id);
  }
  return known;
}
const isKnown = (known, s) => known.has(s.urlKey) || known.has(s.titleKey) || known.has(boardJobKey(s.job?.url) || '-');
/** Shared links that fit at least one of the member's profiles (their searches' filters and blocked sites). */
function fitting(user, list) {
  const ids = new Set();
  for (const p of profilesFor(user)) {
    let opts;
    try { opts = withUserBlocks(searchOptions(p), user); } catch { continue; }
    for (const j of filterJobs(list.map(sharedAsJob), opts)) ids.add(j.id.replace(/^shared:/, ''));
  }
  return ids;
}
/** For the badge and the Overview alert: links shared since the member last looked, and those that fit a profile. */
export function sharedSummary(user) {
  const prefs = sharedPrefs(user);
  const since = prefs.seenAt || new Date(Date.now() - 3 * 86400_000).toISOString();
  const all = sharedLinks();
  const known = knownKeys(user);
  const fresh = all.filter((s) => (s.createdAt || '') > since && !isKnown(known, s));
  return { total: all.length, fresh: fresh.length, fitting: prefs.use ? fitting(user, fresh).size : 0, since, settings: prefs, days: SHARED_DAYS() };
}
/** The pool for Settings → JobLink Shared: q (words), fit=1 (fits a profile), new=1 (since last visit), page. */
export function sharedList(user, q) {
  const prefs = sharedPrefs(user);
  const known = knownKeys(user);
  let list = sharedLinks();
  const since = prefs.seenAt || '';
  if (q.get('new') === '1' && since) list = list.filter((s) => (s.createdAt || '') > since);
  const words = String(q.get('q') || '').toLowerCase().split(/\s+/).filter(Boolean).slice(0, 8);
  if (words.length) list = list.filter((s) => { const t = `${s.job.title} ${s.job.company} ${s.job.location || ''} ${(s.job.tags || []).join(' ')}`.toLowerCase(); return words.every((w) => t.includes(w)); });
  const fits = fitting(user, list);
  if (q.get('fit') === '1') list = list.filter((s) => fits.has(s.id));
  const per = Math.min(Math.max(Number(q.get('perPage')) || 50, 10), 200);
  const pages = Math.max(1, Math.ceil(list.length / per));
  const page = Math.min(Math.max(Number(q.get('page')) || 1, 1), pages);
  const items = list.slice((page - 1) * per, page * per).map((s) => ({
    id: s.id, job: s.job, via: s.source, seen: s.seen || 1, sharedAt: s.createdAt, lastSeenAt: s.lastSeenAt,
    have: isKnown(known, s), fits: fits.has(s.id), isNew: Boolean(since) && (s.createdAt || '') > since,
  }));
  return { items, matched: list.length, total: sharedLinks().length, page, pages, perPage: per, settings: prefs, since, days: SHARED_DAYS() };
}
