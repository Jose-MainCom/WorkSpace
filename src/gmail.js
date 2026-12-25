// Import job-alert emails (LinkedIn, Indeed, ZipRecruiter, Glassdoor, Dice) from a user's Gmail into
// one of their profiles' apply queues, and track replies to applications (gmail-replies.js: "application
// received", interview, assessment, offer, rejection -> the job's status on the Track board).
//
// - Access: the user connects Gmail once (Google's consent screen, read-only scope). Only the refresh
//   token is kept, encrypted (auth.js seal). Disconnecting revokes it at Google.
//   Or (2026-12-24, no Google OAuth client needed) with a Google app password over IMAP (imap.js, mode 'imap'): read
//   only (EXAMINE, BODY.PEEK), the same Gmail searches (X-GM-RAW), the app password kept sealed like the token;
//   the person can revoke it at myaccount.google.com/apppasswords.
// - Only alert emails are read: a Gmail search for those senders, and then each message must carry
//   Gmail's own DMARC "pass" for that site's domain (fake "job alerts" are a common phishing trick).
//   Email bodies are not stored; only the jobs found in them (replies: sender, subject, date, Gmail's preview).
// - Only links to the site itself count, and they are cleaned (LinkedIn / Indeed: the plain job link).
// - Nothing is ever sent or changed in the mailbox.

import { createHash } from 'node:crypto';
import { getDb } from './store.js';
import { seal, unseal, normEmail } from './auth.js';
import { googlePost, GOOGLE_TOKEN_URL } from './google.js';
import { decodeEntities, detectWorkType, parseSalary, platformOf } from './normalize.js';
import { searchOptions, canAccess } from './profiles.js';
import { jobFit, jobSkills, candidateFrom } from './skills.js';
import { queueJobs } from './autopilot.js';
import { REPLY_QUERY, readReply, findJobForReply, replyPatch } from './gmail-replies.js';
import { openGmail, searchUids, gmailIds, fetchMessages, ImapError } from './imap.js';

export class GmailError extends Error {}

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const FIRST_DAYS = () => Math.min(Math.max(Number(process.env.GMAIL_FIRST_DAYS) || 14, 1), 60);
export const SYNC_HOURS = () => Math.min(Math.max(Number(process.env.GMAIL_SYNC_HOURS) || 3, 1), 48);
const MAX_MESSAGES = 100; // per import
const KEEP_SEEN = 1000;
const REPLY_FIRST_DAYS = () => Math.min(Math.max(Number(process.env.GMAIL_REPLY_DAYS) || 30, 1), 90);
const MAX_REPLY_MESSAGES = 150; // per import
const KEEP_UNMATCHED = 50;

// Alert senders: their domain -> platform name
export const ALERT_SITES = {
  'linkedin.com': 'linkedin', 'indeed.com': 'indeed', 'ziprecruiter.com': 'ziprecruiter', 'glassdoor.com': 'glassdoor', 'dice.com': 'dice',
};
const siteDomain = (site) => Object.keys(ALERT_SITES).find((d) => ALERT_SITES[d] === site);
const inDomain = (host, d) => host === d || host.endsWith(`.${d}`);

// ---------------------------------------------------------------- connection

export function connectGmail(user, tokens, claims) {
  saveConnection(user, normEmail(claims.email), { mode: 'oauth', refresh: seal(tokens.refresh_token) });
  accessTokens.set(user.id, { token: tokens.access_token, exp: Date.now() + (Number(tokens.expires_in || 3600) - 60) * 1000 });
}

/** Connect with a Google app password (IMAP): signs in once to check it, then keeps it sealed. */
export async function connectGmailImap(user, { email, appPassword } = {}) {
  const addr = normEmail(email);
  const pass = String(appPassword || '').replace(/\s+/g, '');
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(addr)) throw new GmailError('Enter your Gmail address.');
  if (!/^[a-z]{16}$/i.test(pass)) throw new GmailError('An app password is 16 letters (Google shows it in 4 groups of 4). Make one at myaccount.google.com/apppasswords: your normal Google password doesn\'t work here.');
  let c;
  try { c = await (connectGmailImap.open || openGmail)(addr, pass); } catch (e) { throw new GmailError(e.message); }
  c.close();
  saveConnection(user, addr, { mode: 'imap', pass: seal(pass) });
  return getDb().users.get(user.id);
}

function saveConnection(user, email, access) {
  const { users, profiles } = getDb();
  const prev = user.gmail?.email === email ? user.gmail : {};
  const firstProfile = profiles.find((p) => p.userId === user.id);
  users.update(user.id, {
    gmail: {
      email,
      ...access,
      connectedAt: new Date().toISOString(),
      status: 'ok',
      error: '',
      profileId: prev.profileId || user.gmail?.profileId || firstProfile?.id || null,
      lastSyncAt: prev.lastSyncAt || null,
      lastSync: prev.lastSync || null,
      seen: prev.seen || [],
      trackReplies: prev.trackReplies ?? true,
      replySeen: prev.replySeen || [],
      unmatched: prev.unmatched || [],
      lastReplySyncAt: prev.lastReplySyncAt || null,
    },
  });
}

/** What the page shows. */
export function gmailView(user) {
  const g = user.gmail;
  if (!g) return { connected: false };
  const { email, status, error, profileId, lastSyncAt, lastSync, connectedAt } = g;
  return {
    connected: true, mode: g.mode === 'imap' ? 'imap' : 'oauth', email, status, error, profileId, lastSyncAt, lastSync, connectedAt, everyHours: SYNC_HOURS(),
    trackReplies: g.trackReplies !== false, unmatched: (g.unmatched || []).length,
  };
}

/** Gmail settings: { profileId?: id | '' (no alert import), trackReplies?: boolean }. */
export function setGmailSettings(user, body = {}) {
  const { users, profiles } = getDb();
  if (!user.gmail) throw new GmailError('Connect Gmail first.');
  const patch = {};
  if ('profileId' in body) {
    const id = String(body.profileId || '');
    if (id) {
      const p = profiles.get(id);
      if (!p || p.userId !== user.id) throw new GmailError('Pick one of your profiles.');
    }
    patch.profileId = id || null;
  }
  if ('trackReplies' in body) patch.trackReplies = Boolean(body.trackReplies);
  return users.update(user.id, { gmail: { ...user.gmail, ...patch } });
}
export const setGmailProfile = (user, profileId) => setGmailSettings(user, { profileId });

const accessTokens = new Map(); // userId -> { token, exp }

async function accessToken(user, { force = false } = {}) {
  const cached = accessTokens.get(user.id);
  if (!force && cached?.token && cached.exp > Date.now()) return cached.token;
  const refresh = unseal(user.gmail?.refresh);
  if (!refresh) {
    markGmail(user.id, { status: 'expired', error: 'Connect Gmail again (the stored access could not be read).' });
    throw new GmailError('Connect Gmail again.');
  }
  try {
    const t = await googlePost(GOOGLE_TOKEN_URL, {
      client_id: process.env.GOOGLE_CLIENT_ID, client_secret: process.env.GOOGLE_CLIENT_SECRET,
      refresh_token: refresh, grant_type: 'refresh_token',
    });
    accessTokens.set(user.id, { token: t.access_token, exp: Date.now() + (Number(t.expires_in || 3600) - 60) * 1000 });
    return t.access_token;
  } catch (e) {
    if (e.code === 'invalid_grant') {
      // Revoked by the user, or (Google project in "Testing") older than 7 days.
      markGmail(user.id, { status: 'expired', error: 'Gmail access ended. Click "Reconnect Gmail" (Google ends test-mode access after 7 days).' });
      throw new GmailError('Gmail access ended: reconnect Gmail.');
    }
    throw e;
  }
}

function markGmail(userId, patch) {
  const { users } = getDb();
  const u = users.get(userId);
  if (u?.gmail) users.update(userId, { gmail: { ...u.gmail, ...patch } });
}

export async function disconnectGmail(user) {
  const refresh = user.gmail?.mode === 'imap' ? '' : unseal(user.gmail?.refresh);
  accessTokens.delete(user.id);
  getDb().users.update(user.id, { gmail: null });
  if (refresh) {
    try { await googlePost('https://oauth2.googleapis.com/revoke', { token: refresh }); } catch { /* already gone */ }
  }
}

async function gmailGet(user, path) {
  for (let attempt = 0; ; attempt++) {
    const token = await accessToken(user, { force: attempt > 0 });
    const res = await fetch(`${GMAIL_API}${path}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' }, signal: AbortSignal.timeout(20000) });
    if (res.status === 401 && attempt === 0) continue; // access token expired early: refresh once
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (res.status === 403 && /insufficient|scope/i.test(JSON.stringify(data))) {
        markGmail(user.id, { status: 'expired', error: 'Gmail read access is missing: reconnect Gmail and allow reading email.' });
      }
      throw new GmailError(`Gmail: ${data.error?.message || `HTTP ${res.status}`}`);
    }
    return data;
  }
}

// ---------------------------------------------------------------- reading alert emails

const header = (msg, name) => (msg.payload?.headers || []).filter((h) => h.name.toLowerCase() === name.toLowerCase()).map((h) => h.value);

/**
 * The job site an email really comes from, or null. The From domain must be a job site's, and Gmail's
 * own Authentication-Results (the first one, added by mx.google.com) must say DMARC passed for it.
 */
export function alertSite(msg) {
  const from = header(msg, 'From')[0] || '';
  const addr = (from.match(/<([^>]+)>/)?.[1] || from).trim().toLowerCase();
  const domain = addr.split('@')[1] || '';
  const base = Object.keys(ALERT_SITES).find((d) => inDomain(domain, d));
  if (!base) return null;
  const auth = header(msg, 'Authentication-Results')[0] || '';
  if (!/^\s*mx\.google\.com\s*;/i.test(auth)) return null;
  const m = auth.match(/\bdmarc=pass\b[^;]*?header\.from=([\w.-]+)/i);
  if (!m || !inDomain(m[1].toLowerCase(), base) || !inDomain(domain, m[1].toLowerCase())) return null;
  return ALERT_SITES[base];
}

/** The HTML (or plain-text) body of a Gmail API message. */
export function messageBody(msg) {
  let html = '';
  let text = '';
  const walk = (part) => {
    if (!part) return;
    const data = part.body?.data ? Buffer.from(part.body.data, 'base64url').toString('utf8') : '';
    if (part.mimeType === 'text/html' && data && !html) html = data;
    else if (part.mimeType === 'text/plain' && data && !text) text = data;
    for (const p of part.parts || []) walk(p);
  };
  walk(msg.payload);
  return html || text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/(https?:\/\/[^\s<>"]+)/g, '<a href="$1">$1</a>').replace(/\n/g, '<br>');
}

const NOT_A_JOB_PATH = /unsubscribe|settings|preferences|privacy|help|login|signin|sign-in|feedback|\/alerts?\/(manage|edit|delete)|jobs\/search|\/q-|\/jobs\/?$|mypreferences/i;

/** A link to one job on `site`, cleaned: { key, url } or null. */
export function jobLink(href, site) {
  let u;
  try { u = new URL(decodeEntities(href)); } catch { return null; }
  const host = u.hostname.toLowerCase();
  if (!/^https?:$/.test(u.protocol) || !inDomain(host, siteDomain(site))) return null;
  if (NOT_A_JOB_PATH.test(u.pathname)) return null;
  if (site === 'linkedin') {
    const id = u.pathname.match(/\/jobs\/view\/(?:[^/]*?-)?(\d{6,})/)?.[1];
    return id ? { key: `linkedin:${id}`, url: `https://www.linkedin.com/jobs/view/${id}` } : null;
  }
  if (site === 'indeed') {
    const jk = u.searchParams.get('jk') || u.searchParams.get('vjk');
    if (jk && /^[\w-]{6,40}$/.test(jk)) return { key: `indeed:${jk}`, url: `https://www.indeed.com/viewjob?jk=${jk}` };
    // Click-tracking links (cts.indeed.com, engage.indeed.com…): kept as they are; they open the job.
    if (/^(cts|engage|click|email)\./.test(host) && u.pathname.length > 8) return { key: `indeed:${hash(u.href)}`, url: u.href };
    return null;
  }
  if (site === 'ziprecruiter') {
    if (!/\/(k|km|ekm|c|jobs|job|ojob|ek|jz)\/|jid=|lvk=/i.test(u.pathname + u.search) && !/^(click|email|t)\./.test(host)) return null;
    const jid = u.searchParams.get('jid') || u.searchParams.get('lvk');
    return { key: `ziprecruiter:${jid || hash(u.origin + u.pathname)}`, url: u.href };
  }
  if (site === 'glassdoor' && /job-listing|joblisting|partner\/jobListing/i.test(u.pathname + u.search)) {
    return { key: `glassdoor:${u.searchParams.get('jl') || hash(u.origin + u.pathname)}`, url: u.href };
  }
  if (site === 'dice' && /\/job-detail\/[\w-]+/.test(u.pathname)) {
    return { key: `dice:${u.pathname.split('/')[2]}`, url: `https://www.dice.com${u.pathname}` };
  }
  return null;
}
const hash = (s) => createHash('sha256').update(s).digest('hex').slice(0, 16);

const BLOCK = /<\/?(?:p|div|tr|td|th|table|li|ul|ol|h[1-6]|br|section|article|center)\b[^>]*>/gi;
const textOf = (html) => decodeEntities(String(html).replace(BLOCK, '\n').replace(/<[^>]+>/g, ' '))
  .split('\n').map((l) => l.replace(/[\s‌​ ]+/g, ' ').trim()).filter(Boolean);

const NOT_TITLE = /^(view|apply|see|show|more|search|unsubscribe|manage|settings|help|privacy|learn|get the app|update|edit|save|easy apply|new|promoted|actively recruiting|be an early applicant|\d+ (new )?jobs?|jobs? (for|in|like|you)|view (all|job|jobs|more|similar)|see (all|more|jobs)|linkedin|indeed|ziprecruiter|glassdoor|dice)\b/i;
const looksLikeTitle = (t) => t.length >= 3 && t.length <= 120 && /[a-z]/i.test(t) && !NOT_TITLE.test(t) && !/@|https?:/.test(t);
const NOISE = /(\bago\b|^new$|easy apply|actively recruiting|promoted|applicants?|alum|connections?|^be an early|^view|^apply|^save|^\d+ (school|company)|^your (job )?alert|response insights|^★|^\d(\.\d)? ?★|^rating)/i;
const looksLikePlace = (s) => /, ?[A-Z]{2}\b|\b(remote|hybrid|on-?site|united states|usa)\b/i.test(s);

/**
 * Jobs listed in one alert email: [{ title, company, location, url, key, salaryText }].
 * Works on the common layout of these emails: a link with the job title, then the company and the
 * place as text ("Acme · Austin, TX (Remote)", or one per line). Best effort: layouts change.
 */
export function jobsFromAlert(html, site) {
  const clean = String(html || '').replace(/<(head|style|script|title)\b[\s\S]*?<\/\1>/gi, '').replace(/<!--[\s\S]*?-->/g, '');
  const parts = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let last = 0;
  let m;
  while ((m = re.exec(clean))) {
    for (const t of textOf(clean.slice(last, m.index))) parts.push({ text: t });
    const href = m[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    parts.push({ href: href ? (href[1] ?? href[2] ?? href[3]) : '', text: textOf(m[2]).join(' ') });
    last = re.lastIndex;
  }
  for (const t of textOf(clean.slice(last))) parts.push({ text: t });

  const jobs = new Map();
  parts.forEach((part, i) => {
    if (part.href === undefined) return;
    const link = jobLink(part.href, site);
    if (!link) return;
    const job = jobs.get(link.key) || { key: link.key, url: link.url, title: '', company: '', location: '', salaryText: '' };
    jobs.set(link.key, job);
    if (job.title || !looksLikeTitle(part.text)) return;
    job.title = part.text;
    // The lines after the title, up to the next job: company, place, pay
    const lines = [];
    for (let k = i + 1; k < parts.length && lines.length < 5; k++) {
      const p = parts[k];
      if (p.href !== undefined) {
        const other = jobLink(p.href, site);
        if (other && other.key !== link.key) break;
        if (!p.text || other) continue;
      }
      if (p.text) lines.push(p.text);
    }
    for (const line of lines) {
      if (/[$£€]\s?\d/.test(line) && !job.salaryText) { job.salaryText = line; continue; }
      if (NOISE.test(line) || line === job.title) continue;
      const bits = line.split(/\s+[·•|]\s+/).map((x) => x.trim()).filter(Boolean);
      if (bits.length >= 2 && !job.company) { [job.company, job.location] = [bits[0], bits.slice(1).join(', ')]; continue; }
      if (!job.company && !looksLikePlace(line)) job.company = line;
      else if (!job.location && looksLikePlace(line)) job.location = line;
    }
  });
  return [...jobs.values()].filter((j) => j.title);
}

// ---------------------------------------------------------------- import

const running = new Set();

/**
 * The mailbox to read: { list(q, seen, max) -> ids newest first, get(id) -> Gmail API message, close() }. Gmail's API
 * (OAuth), or IMAP with an app password (one connection for the whole import; messages fetched 20 at a time).
 */
async function openMailbox(user) {
  if (user.gmail?.mode !== 'imap') {
    return { list: (q, seen, max) => listIds(user, q, seen, max), get: (id) => gmailGet(user, `/messages/${id}?format=full`), close() {} };
  }
  const pass = unseal(user.gmail.pass);
  if (!pass) {
    markGmail(user.id, { status: 'expired', error: 'Connect Gmail again (the stored app password could not be read).' });
    throw new GmailError('Connect Gmail again.');
  }
  let c;
  try { c = await (connectGmailImap.open || openGmail)(user.gmail.email, pass); } catch (e) {
    if (e instanceof ImapError && e.auth) markGmail(user.id, { status: 'expired', error: e.message });
    throw new GmailError(e.message);
  }
  const uidOf = new Map(); // id -> uid
  const idOf = new Map(); // uid -> id
  const cache = new Map();
  let queue = [];
  return {
    async list(q, seen, max) {
      const uids = (await searchUids(c, q)).slice(-Math.max(max * 3, 300));
      const ids = await gmailIds(c, uids);
      const out = [];
      for (const uid of uids.reverse()) {
        const id = ids.get(uid);
        if (!id || seen.has(id) || out.includes(id)) continue;
        uidOf.set(id, uid);
        idOf.set(uid, id);
        out.push(id);
        if (out.length >= max) break;
      }
      queue.push(...out.filter((id) => !cache.has(id) && !queue.includes(id)));
      return out;
    },
    async get(id) {
      if (!cache.has(id)) {
        const batch = [id, ...queue.filter((x) => x !== id && !cache.has(x))].slice(0, 20);
        queue = queue.filter((x) => !batch.includes(x));
        const got = await fetchMessages(c, batch.map((x) => uidOf.get(x)).filter(Boolean));
        for (const [uid, msg] of got) cache.set(idOf.get(uid) || msg.id, msg);
      }
      const msg = cache.get(id) || { id, payload: { headers: [] } };
      cache.delete(id); // read once
      return msg;
    },
    close() { c.close(); },
  };
}

/** Message ids for a Gmail search, newest first, skipping `seen` ones (at most `max`). */
async function listIds(user, q, seen, max) {
  const ids = [];
  let pageToken = '';
  do {
    const qs = new URLSearchParams({ q, maxResults: '50', ...(pageToken && { pageToken }) });
    const list = await gmailGet(user, `/messages?${qs}`);
    for (const m of list.messages || []) if (!seen.has(m.id) && !ids.includes(m.id)) ids.push(m.id);
    pageToken = list.nextPageToken || '';
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}
const sinceFor = (lastAt, firstDays) => (lastAt
  ? `after:${Math.floor(Date.parse(lastAt) / 1000) - 2 * 3600}` // 2h overlap; seen ids stop repeats
  : `newer_than:${firstDays}d`);

/**
 * Read new alert emails and queue their jobs in the user's chosen profile (when one is chosen), and read replies to
 * applications (when reply tracking is on). Returns { at, reason, messages, alerts, jobs, added, profileId,
 * replies: { messages, recognized, matched, updated, unmatched } }.
 */
export async function syncGmail(userId, { reason = 'manual' } = {}) {
  const { users, profiles } = getDb();
  let user = users.get(userId);
  if (!user?.gmail) throw new GmailError('Connect Gmail first.');
  const chosen = user.gmail.profileId ? profiles.get(user.gmail.profileId) : null;
  const profile = chosen && canAccess(user, chosen) && chosen.userId === user.id ? chosen : null;
  const repliesOn = user.gmail.trackReplies !== false;
  if (!profile && !repliesOn) throw new GmailError('Pick the profile that gets your alert jobs, or turn on reply tracking.');
  if (running.has(userId)) return { busy: true };
  running.add(userId);
  const startedAt = new Date().toISOString();
  let mb = null;
  try {
    mb = await openMailbox(user);
    const fetched = new Map(); // one download per message, even when both searches find it
    const getMessage = async (id) => {
      if (!fetched.has(id)) fetched.set(id, await mb.get(id));
      return fetched.get(id);
    };
    const list = (q, seen, max) => mb.list(q, seen, max);
    const summary = { at: startedAt, reason };
    const seen = new Set(user.gmail.seen || []);
    if (profile) Object.assign(summary, await importAlerts(user, profile, seen, getMessage, startedAt, list));
    const replySeen = new Set(user.gmail.replySeen || []);
    let unmatched = user.gmail.unmatched || [];
    if (repliesOn) {
      const r = await importReplies(user, replySeen, getMessage, list);
      summary.replies = r.summary;
      unmatched = [...r.unmatched, ...unmatched.filter((x) => !r.unmatched.some((y) => y.id === x.id))]
        .sort((a, b) => b.at.localeCompare(a.at)).slice(0, KEEP_UNMATCHED);
    }
    user = users.get(userId);
    users.update(userId, {
      gmail: {
        ...user.gmail, status: 'ok', error: '', lastSyncAt: startedAt, lastSync: summary, seen: [...seen].slice(-KEEP_SEEN),
        ...(repliesOn && { lastReplySyncAt: startedAt, replySeen: [...replySeen].slice(-KEEP_SEEN), unmatched }),
      },
    });
    return summary;
  } catch (e) {
    const u = users.get(userId);
    if (u?.gmail) users.update(userId, { gmail: { ...u.gmail, lastSync: { at: startedAt, reason, error: e.message } } });
    throw e;
  } finally {
    mb?.close();
    running.delete(userId);
  }
}

async function importAlerts(user, profile, seen, getMessage, startedAt, list) {
  const q = `from:(${Object.keys(ALERT_SITES).join(' OR ')}) ${sinceFor(user.gmail.lastSyncAt, FIRST_DAYS())}`;
  const ids = await list(q, seen, MAX_MESSAGES);
  const opts = searchOptions(profile);
  const candidate = candidateFrom(opts);
  const exclude = opts.exclude.map((w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i'));
  const found = [];
  let alerts = 0;
  for (const id of ids) {
    const msg = await getMessage(id);
    seen.add(id);
    const site = alertSite(msg);
    if (!site) continue;
    alerts++;
    const postedAt = msg.internalDate ? new Date(Number(msg.internalDate)).toISOString() : startedAt;
    for (const a of jobsFromAlert(messageBody(msg), site)) {
      if (exclude.some((r) => r.test(a.title))) continue;
      const pay = a.salaryText ? parseSalary(a.salaryText) : { min: null, max: null };
      const job = {
        source: 'gmail',
        id: `gmail:${a.key}`,
        title: a.title,
        company: a.company,
        url: a.url,
        platform: platformOf(a.url) || site,
        location: a.location,
        workType: detectWorkType({ title: a.title, location: a.location }),
        tags: [],
        salaryMin: pay.min, salaryMax: pay.max, salaryText: a.salaryText,
        postedAt,
        description: '',
        via: `${site} alert`,
      };
      // The site picked these for you; the title alone rarely names skills, so fit may be unknown.
      if (jobSkills(job).size) Object.assign(job, (({ fit, matchedSkills, missingSkills, notes }) => ({ fit, matchedSkills, missingSkills, fitNotes: notes }))(jobFit(job, candidate)));
      if (opts.minFit && job.fit != null && job.fit < opts.minFit) continue;
      found.push(job);
    }
  }
  // Newest emails first; within the same fit band, as the emails listed them.
  found.sort((a, b) => Math.floor((b.fit ?? 50) / 10) - Math.floor((a.fit ?? 50) / 10) || b.postedAt.localeCompare(a.postedAt));
  const { added } = queueJobs(profile, found, { runAt: startedAt, reason: 'gmail' });
  return { messages: ids.length, alerts, jobs: found.length, added: added.length, profileId: profile.id };
}

/** The user's queued jobs across their profiles (the ones a reply can be about). */
export function userMatches(user) {
  const { profiles, matches } = getDb();
  const mine = new Set(profiles.filter((p) => p.userId === user.id).map((p) => p.id));
  return matches.filter((m) => mine.has(m.profileId));
}

/** What replies to applications say: each recognized reply goes on its job (and may move its status). */
async function importReplies(user, seen, getMessage, list) {
  const { matches } = getDb();
  const ids = await list(`${REPLY_QUERY} ${sinceFor(user.gmail.lastReplySyncAt, REPLY_FIRST_DAYS())}`, seen, MAX_REPLY_MESSAGES);
  const pool = userMatches(user);
  const own = String(user.gmail.email || '').toLowerCase();
  const summary = { messages: ids.length, recognized: 0, matched: 0, updated: 0, unmatched: 0 };
  const unmatched = [];
  for (const id of ids.reverse()) { // oldest first: statuses move in the order things happened
    const msg = await getMessage(id);
    seen.add(id);
    const reply = readReply(msg, messageBody(msg));
    if (reply.address === own) continue; // the user's own message in a thread
    if (reply.kind === 'other' && alertSite(msg)) continue; // job-alert digests
    const hit = findJobForReply(reply, pool);
    if (!hit) {
      if (reply.kind !== 'other') {
        summary.recognized++;
        summary.unmatched++;
        const { text, ...keep } = reply;
        unmatched.push(keep);
      }
      continue;
    }
    if (reply.kind !== 'other') summary.recognized++;
    const patch = replyPatch(hit.match, reply);
    if (!patch) continue;
    summary.matched++;
    if (patch.status) summary.updated++;
    const saved = matches.update(hit.match.id, patch);
    pool[pool.indexOf(hit.match)] = saved; // later replies see the new status
  }
  return { summary, unmatched };
}

/** Users whose Gmail import is due (approved, connected and working, a profile chosen or replies tracked). */
export function dueGmailUsers(now = Date.now()) {
  return getDb().users.filter((u) => u.status === 'approved' && u.gmail?.status === 'ok' && (u.gmail.profileId || u.gmail.trackReplies !== false)
    && (!u.gmail.lastSyncAt || now - Date.parse(u.gmail.lastSyncAt) >= SYNC_HOURS() * 3600_000)
    && !(u.gmail.lastSync?.error && now - Date.parse(u.gmail.lastSync.at) < 3600_000)); // failed: retry after an hour
}

let gmailBusy = false;
/** One pass: import every due user's alerts (stops starting new ones after `deadline`). Returns how many ran. */
export async function gmailPass({ deadline = Infinity } = {}) {
  if (gmailBusy) return 0;
  const oauth = Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
  gmailBusy = true;
  let n = 0;
  try {
    for (const u of dueGmailUsers()) {
      if (u.gmail.mode !== 'imap' && !oauth) continue; // connected with Google: needs the OAuth client
      if (Date.now() >= deadline) break;
      try {
        const r = await syncGmail(u.id, { reason: 'schedule' });
        if (!r.busy) {
          n++;
          console.log(`[gmail] user ${u.id}: ${r.alerts ?? '-'} alert emails, ${r.jobs ?? '-'} jobs, ${r.added ?? '-'} new; replies ${r.replies ? `${r.replies.matched} matched, ${r.replies.updated} moved` : 'off'}`);
        }
      } catch (e) {
        console.error(`[gmail] user ${u.id}: ${e.message}`);
      }
    }
  } finally {
    gmailBusy = false;
  }
  return n;
}

/** Import due users' alerts every few minutes (each user every GMAIL_SYNC_HOURS). Returns a stop function. */
export function startGmailSync({ everyMs = 10 * 60_000 } = {}) {
  const pass = () => gmailPass();
  const timer = setInterval(() => { pass().catch(() => {}); }, everyMs);
  timer.unref?.();
  setTimeout(() => pass().catch(() => {}), 60_000).unref?.();
  return () => clearInterval(timer);
}
