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
//   GET    /api/profiles/:id/matches?status=new     -> its apply queue (+ page, perPage -> page, pages; q, platform, work, minFit, salary, since, sort:
//                                                      see queue-filter.js; facets = what the filter menus offer)
//   GET    /api/profiles/:id/matches.csv?status=new -> the same as a CSV download (status may be a list; none = all)
//   PATCH  /api/matches/:id   {status?, note?, coverLetter?}  -> applied / skipped / interview …; edit the letter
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
//   POST   /api/matches/:id/description              -> the job's full description: stored, its board's API, the company's
//                                                      own board (by title), or Google for Jobs (JSearch / SerpApi key)
//   POST   /api/matches/:id/tailor {description?, resume?}  -> tailor the application for this job (+ the resume)
//   GET    /api/matches/:id/resume.pdf|.docx|.txt   -> its tailored resume as a file
//   GET    /api/admin/users?status=pending          -> admin only
//   PATCH  /api/admin/users/:id {status?, maxProfiles?}
//   GET    /api/admin/overview
//   POST   /api/resume/parse  {filename, data (base64)} or {text}  -> skills, years, contact (file not stored)
//   GET    /api/auth/providers                      -> { google } (no login needed)
//   GET    /api/auth/google/start?mode=login|link|gmail, /api/auth/google/callback   (see google.js)
//   GET    /api/me/keys                             -> your own job-search API keys (Serper, SerpApi, JSearch, Adzuna,
//                                                      Brave, ZipRecruiter): set or not, last 4, usage, credits left
//   PUT    /api/me/keys {serper:{key}, adzuna:{appId, appKey}, …}  -> save ("" removes; left out = kept)
//   POST   /api/me/keys/test {service}              -> check the saved key with one small request (+ credits left)
//   DELETE /api/me/google                           -> stop signing in with Google (needs a password)
//   GET    /api/gmail                               -> Gmail job-alert import: status
//   PUT    /api/gmail {profileId}                   -> which profile gets the alert jobs
//   POST   /api/gmail/sync                          -> import now
//   DELETE /api/gmail                               -> disconnect (revokes Google access)

import {
  AuthError, register, login, createSession, sessionCookie, publicUser, changePassword,
  createApiToken, logoutEverywhere, setStatus,
} from './auth.js';
import { getDb, storageMode } from './store.js';
import { UserError } from './options.js';
import { validateProfile, profilesFor, canAccess, MAX_PROFILES, resumeFileName } from './profiles.js';
import { applyCheck } from './apply-check.js';
import { findMatchForUrl, autofillData, learnAnswers, cleanLearned } from './apply-lookup.js';
import { answerQuestions, skillNotes } from './form-answers.js';
import { runProfile, queueJobs, MATCH_STATUSES } from './autopilot.js';
import { resumeText, ResumeError, MAX_UPLOAD } from './resume-text.js';
import { readResume, jobFit, candidateFrom } from './skills.js';
import { handleGoogle, googleConfigured } from './google.js';
import { gmailView, setGmailProfile, syncGmail, disconnectGmail, GmailError } from './gmail.js';
import { matchesToCsv } from './output.js';
import { setupWarnings } from './platform.js';
import { keysView, saveKeys, testKey, refreshQuotas } from './user-keys.js';
import { filterMatches, sortMatches, facets, hasFilters } from './queue-filter.js';
import { parseJob, tailorMatch, saveTailored, tailorView, saveTailorSettings, testTailor, listModels, loadDescription, cleanDescription, jobFromFields, MAX_DESCRIPTION, refreshedRulesResume } from './tailor.js';
import { resumePdf, resumeDocx } from './resume-doc.js';
import { platformOf, normalizeUrl } from './normalize.js';
import { hiddenMatch } from './blocked-sites.js';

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

function profileView(p, { withStats = true } = {}) {
  if (!withStats) return p;
  const counts = {};
  for (const m of getDb().matches.filter((x) => x.profileId === p.id && !hiddenMatch(x))) counts[m.status] = (counts[m.status] || 0) + 1;
  return { ...p, counts };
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
      || pathname === '/api/resume/parse' || pathname === '/api/gmail' || pathname.startsWith('/api/gmail/');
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

    if (pathname === '/api/me/google' && m === 'DELETE') {
      if (!user.passwordHash) throw new UserError('Set a password first (Change password), or you could not log in any more.');
      getDb().users.update(user.id, { googleSub: null, googleEmail: null });
      return json(res, 200, { ok: true }), true;
    }

    // ------------------------------------------------------------ Gmail job-alert import
    if (pathname === '/api/gmail' && m === 'GET') {
      return json(res, 200, { configured: googleConfigured(), ...gmailView(user) }), true;
    }
    if (pathname === '/api/gmail' && m === 'PUT') {
      const { profileId } = await readJson(req);
      return json(res, 200, gmailView(setGmailProfile(user, String(profileId || '')))), true;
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
      return json(res, 200, tailorView(saveTailorSettings(user, await readJson(req, 8000)))), true;
    }
    // the autofill browser extension (extension/): the queued job for the application page it is on, and what to fill
    if (pathname === '/api/me/autofill' && m === 'GET') {
      if (ctx.rateLimited(`autofill:${user.id}`, 60)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const found = findMatchForUrl(user, url.searchParams.get('url') || '', url.searchParams.get('match') || '');
      if (!found) return json(res, 404, { error: 'This page isn\'t a job in your Job Collector queue. Open the job from Review & apply (Open job, or ▶ Apply one by one) first.' }), true;
      return json(res, 200, autofillData(getDb().profiles.get(found.match.profileId), found.match, found.guess)), true;
    }
    if (pathname === '/api/me/autofill/learn' && m === 'POST') {
      if (ctx.rateLimited(`learn:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, 200_000);
      const match = getDb().matches.get(String(body.matchId || ''));
      const profile = match && getDb().profiles.get(match.profileId);
      if (!match || !canAccess(user, profile)) return json(res, 404, { error: 'No such job in your queue.' }), true;
      const { learned, saved } = learnAnswers(profile, body.answers, match.job.company || '');
      if (saved) getDb().profiles.update(profile.id, { learnedAnswers: learned });
      return json(res, 200, { saved, total: learned.length, learned: learned.map(({ q, label, kind, value, company }) => ({ q, label, kind, value, company })) }), true;
    }
    if (pathname === '/api/me/autofill/answer' && m === 'POST') {
      if (ctx.rateLimited(`answer:${user.id}`, 30)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
      const body = await readJson(req, 200_000);
      const match = getDb().matches.get(String(body.matchId || ''));
      const profile = match && getDb().profiles.get(match.profileId);
      if (!match || !canAccess(user, profile)) return json(res, 404, { error: 'No such job in your queue.' }), true;
      const r = await answerQuestions(user, profile, match, body.questions);
      getDb().matches.update(match.id, { formAnswers: r.formAnswers });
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
      return json(res, 200, r), true;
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
      const p = profiles.insert({ userId: user.id, ...validateProfile(await readJson(req)) });
      return json(res, 201, { profile: profileView(p) }), true;
    }
    if (seg[1] === 'profiles' && seg[2]) {
      const p = profiles.get(seg[2]);
      if (!canAccess(user, p)) return json(res, 404, { error: 'No such profile.' }), true;
      if (seg.length === 3 && m === 'GET') return json(res, 200, { profile: profileView(p) }), true;
      if (seg.length === 3 && m === 'PUT') {
        const { userId, id, createdAt, lastRun, lastRunAt, nextRunAt, ...input } = await readJson(req);
        const next = validateProfile(input, p);
        // Turning autopilot on (or changing its interval) schedules a run right away.
        const patch = { ...next };
        // the extension's saved form answers, edited in the profile editor (left out = kept as they are)
        if (input.learnedAnswers !== undefined) patch.learnedAnswers = cleanLearned(input.learnedAnswers);
        if (next.auto.enabled && (!p.auto?.enabled || next.auto.everyHours !== p.auto?.everyHours)) patch.nextRunAt = null;
        return json(res, 200, { profile: profileView(profiles.update(p.id, patch)) }), true;
      }
      if (seg.length === 3 && m === 'DELETE') {
        profiles.remove(p.id);
        matches.removeWhere((x) => x.profileId === p.id);
        return json(res, 200, { ok: true }), true;
      }
      if (seg[3] === 'skill-notes' && seg.length === 4 && m === 'POST') {
        if (ctx.rateLimited(`notes:${user.id}`, 6)) return json(res, 429, { error: 'Too many requests: wait a minute.' }), true;
        const body = await readJson(req);
        return json(res, 200, await skillNotes(user, p, { skills: Array.isArray(body.skills) ? body.skills : [] })), true;
      }
      if (seg[3] === 'run' && m === 'POST') {
        if (ctx.rateLimited(`run:${user.id}`, 6)) return json(res, 429, { error: 'Too many manual runs — wait a minute.' }), true;
        const r = await runProfile(p.id, { cache: ctx.cache, waitMs: 50_000, reason: 'manual' });
        if (r.busy) return json(res, 409, { error: 'This profile is already running.' }), true;
        return json(res, 200, { run: r }), true;
      }
      if ((seg[3] === 'matches' || seg[3] === 'matches.csv') && m === 'GET') {
        const csv = seg[3] === 'matches.csv';
        const status = url.searchParams.get('status');
        const limit = Math.min(Number(url.searchParams.get('limit')) || (csv ? 5000 : 200), csv ? 5000 : 1000);
        const params = Object.fromEntries(url.searchParams);
        const stage = matches.filter((x) => x.profileId === p.id && (!status || status.split(',').includes(x.status)) && !hiddenMatch(x));
        // Filters and sort (default: newest run first; within a run, the search's best-first order).
        const filtered = sortMatches(filterMatches(stage, params), params.sort);
        // pages (Review & apply): ?page=2&perPage=20; without page, the first `limit` jobs
        const perPage = Math.min(Math.max(Number(url.searchParams.get('perPage')) || 20, 5), 100);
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
      const check = applyCheck(p, item);
      item = matches.update(item.id, { check });
      return json(res, 200, { match: item, check, tailored, note }), true;
    }

    // the job's full description: stored, its company board's API, the same posting on the company's own board, or
    // Google for Jobs with a JSearch / SerpApi key (never read from LinkedIn/Indeed/…); what is found is saved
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
      if (fresh) item = matches.update(item.id, { resume: fresh });
      const kind = resumeFile[1];
      const doc = { name: profiles.get(item.profileId).fullName, ...item.resume.doc };
      const file = resumeFileName(profiles.get(item.profileId), item, kind); // the name of the resume they uploaded
      const body = kind === 'pdf' ? resumePdf(doc) : kind === 'docx' ? resumeDocx(doc) : Buffer.from(`${item.resume.text}\n`);
      res.writeHead(200, {
        'Content-Type': { pdf: 'application/pdf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', txt: 'text/plain; charset=utf-8' }[kind],
        'Content-Disposition': `attachment; filename="${file}"`, 'Content-Length': body.length,
        'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
      });
      res.end(body);
      return true;
    }

    // ------------------------------------------------------------ queue items
    if (seg[1] === 'matches' && seg[2] && m === 'PATCH') {
      const item = matches.get(seg[2]);
      if (!item || !canAccess(user, profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
      const { status, note, coverLetter, opened } = await readJson(req, 20_000);
      const patch = {};
      if (opened === true) patch.openedAt = new Date().toISOString(); // the autofill extension looks for this job
      if (coverLetter !== undefined) {
        const letter = String(coverLetter).replace(/\r/g, '').trim().slice(0, 6000);
        if (!letter) throw new UserError('The cover letter is empty.');
        patch.packet = { ...item.packet, coverLetter: letter };
      }
      if (status !== undefined) {
        if (!MATCH_STATUSES.includes(status)) throw new UserError(`Status must be one of ${MATCH_STATUSES.join(', ')}.`);
        patch.status = status;
        if (status === 'applied' && !item.appliedAt) patch.appliedAt = new Date().toISOString();
      }
      if (note !== undefined) patch.note = String(note).slice(0, 2000);
      return json(res, 200, { match: matches.update(item.id, patch) }), true;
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
