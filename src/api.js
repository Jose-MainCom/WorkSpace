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
//   GET    /api/profiles/:id/matches?status=new     -> its apply queue (+ q, platform, work, minFit, salary, since, sort:
//                                                      see queue-filter.js; facets = what the filter menus offer)
//   GET    /api/profiles/:id/matches.csv?status=new -> the same as a CSV download (status may be a list; none = all)
//   PATCH  /api/matches/:id   {status, note?}       -> applied / skipped / interview …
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
import { validateProfile, profilesFor, canAccess, MAX_PROFILES } from './profiles.js';
import { runProfile, MATCH_STATUSES } from './autopilot.js';
import { resumeText, ResumeError, MAX_UPLOAD } from './resume-text.js';
import { readResume } from './skills.js';
import { handleGoogle, googleConfigured } from './google.js';
import { gmailView, setGmailProfile, syncGmail, disconnectGmail, GmailError } from './gmail.js';
import { matchesToCsv } from './output.js';
import { setupWarnings } from './platform.js';
import { keysView, saveKeys, testKey, refreshQuotas } from './user-keys.js';
import { filterMatches, sortMatches, facets, hasFilters } from './queue-filter.js';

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
  for (const m of getDb().matches.filter((x) => x.profileId === p.id)) counts[m.status] = (counts[m.status] || 0) + 1;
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
        if (next.auto.enabled && (!p.auto?.enabled || next.auto.everyHours !== p.auto?.everyHours)) patch.nextRunAt = null;
        return json(res, 200, { profile: profileView(profiles.update(p.id, patch)) }), true;
      }
      if (seg.length === 3 && m === 'DELETE') {
        profiles.remove(p.id);
        matches.removeWhere((x) => x.profileId === p.id);
        return json(res, 200, { ok: true }), true;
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
        const stage = matches.filter((x) => x.profileId === p.id && (!status || status.split(',').includes(x.status)));
        // Filters and sort (default: newest run first; within a run, the search's best-first order).
        const filtered = sortMatches(filterMatches(stage, params), params.sort);
        const list = filtered.slice(0, limit);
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
          facets: facets(stage), matches: list,
        }), true;
      }
    }

    // ------------------------------------------------------------ queue items
    if (seg[1] === 'matches' && seg[2] && m === 'PATCH') {
      const item = matches.get(seg[2]);
      if (!item || !canAccess(user, profiles.get(item.profileId))) return json(res, 404, { error: 'No such match.' }), true;
      const { status, note } = await readJson(req);
      const patch = {};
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
