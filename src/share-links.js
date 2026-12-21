// Share links: one web link to a member's job links (all their profiles, or one) that other members of this service
// open in their browser and SYNC: the link always shows the owner's current jobs, and syncing adds the ones the
// follower doesn't have yet to a profile of theirs, now and on every later sync (button, or that profile's autopilot
// run). Opening needs an approved account. Only listings are shown (title, company, links, place, pay): never
// statuses, notes, letters, descriptions or the owner's email; the owner's first name is shown. The owner sees opens,
// followers and adds, and can turn the link off.

import { randomBytes } from 'node:crypto';
import { getDb } from './store.js';
import { UserError } from './options.js';
import { importedJob, importJobs } from './link-transfer.js';
import { canAccess } from './profiles.js';

export const MAX_SHARE_LINKS = 500;
export const MAX_ACTIVE_SHARES = 20;
export const MAX_SYNCS = 20;
// the owner's jobs a link shows: everything found except what they skipped or were rejected for
const SHOWN = new Set(['new', 'saved', 'applied', 'interview', 'offer']);
const FIELDS = ['title', 'company', 'url', 'companyUrl', 'location', 'workType', 'salaryMin', 'salaryMax', 'currency', 'salaryText', 'postedAt', 'platform'];

const listing = (j = {}) => {
  const out = {};
  for (const k of FIELDS) if (j[k] != null && j[k] !== '') out[k] = j[k];
  return out;
};
const active = (s, now = Date.now()) => !s.revoked && (!s.expiresAt || Date.parse(s.expiresAt) > now)
  && getDb().users.get(s.ownerId)?.status === 'approved';

/** The owner's link for a scope ('' = all their profiles): the working one, else a new one. */
export function createShare(user, { profileId = '' } = {}) {
  const { shares, profiles } = getDb();
  const pid = String(profileId || '');
  if (pid) {
    const p = profiles.get(pid);
    if (!p || p.userId !== user.id) throw new UserError('No such profile.');
  }
  const same = shares.find((s) => s.ownerId === user.id && (s.profileId || '') === pid && !s.links && active(s));
  if (same) return same;
  if (shares.filter((s) => s.ownerId === user.id && active(s)).length >= MAX_ACTIVE_SHARES) {
    throw new UserError(`You have ${MAX_ACTIVE_SHARES} working share links: turn one off first.`);
  }
  const first = String(user.name || '').trim().split(/\s+/)[0].slice(0, 40) || 'A member';
  return shares.insert({
    token: randomBytes(18).toString('base64url'),
    ownerId: user.id,
    ownerName: first,
    profileId: pid,
    title: pid ? String(profiles.get(pid).label || 'Job links').slice(0, 100) : `${first}'s job links`,
    views: 0,
    adds: 0,
    revoked: false,
  });
}

/** The jobs a link shows now: the owner's current ones (newest first), or the copy an older link was made with. */
export function shareJobs(s) {
  if (Array.isArray(s.links)) return s.links;
  const { matches, profiles } = getDb();
  const own = new Set(profiles.filter((p) => p.userId === s.ownerId && (!s.profileId || p.id === s.profileId)).map((p) => p.id));
  const seen = new Set();
  const out = [];
  for (const m of matches.filter((x) => own.has(x.profileId) && SHOWN.has(x.status)).sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))) {
    const j = listing(m.job);
    if (!j.title || !/^https?:\/\//i.test(String(j.url || ''))) continue;
    const key = `${String(j.url).toLowerCase()}|${`${j.title}|${j.company || ''}`.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(j);
    if (out.length >= MAX_SHARE_LINKS) break;
  }
  return out;
}

/** The share behind a token (a whole share link pasted works too), when it still works; else null. */
export function shareByToken(token) {
  const t = String(token || '').trim().replace(/^.*#share\//, '').replace(/[?#].*$/, '');
  if (!/^[\w-]{20,40}$/.test(t)) return null;
  const s = getDb().shares.find((x) => x.token === t);
  return s && active(s) ? s : null;
}

/** The owner's links, with how many members sync each. */
export function ownShares(user) {
  const followers = new Map();
  for (const u of getDb().users.all()) for (const f of u.syncs || []) followers.set(f.token, (followers.get(f.token) || 0) + 1);
  const { profiles } = getDb();
  return getDb().shares.filter((s) => s.ownerId === user.id && !s.revoked)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .map((s) => ({
      id: s.id, token: s.token, title: s.title, scope: s.profileId ? (profiles.get(s.profileId)?.label || 'a profile') : 'All my profiles',
      count: shareJobs(s).length, views: s.views || 0, adds: s.adds || 0, followers: followers.get(s.token) || 0,
      createdAt: s.createdAt, active: active(s),
    }));
}

/** Drop links turned off or expired more than 30 days ago (keeps the store small). */
export function pruneShares(now = Date.now()) {
  return getDb().shares.removeWhere((s) => (s.expiresAt && Date.parse(s.expiresAt) < now - 30 * 86400_000)
    || (s.revoked && Date.parse(s.updatedAt) < now - 30 * 86400_000));
}

/**
 * Add a link's jobs the member doesn't have yet to their profile (never one they have in any profile).
 * Returns { added, duplicates, blocked }; counts the adds on the link.
 */
export function syncShare(user, s, profile, { reason = 'share' } = {}) {
  const jobs = shareJobs(s).map((j) => importedJob(j)).filter(Boolean).map((j) => ({ ...j, source: 'share', id: `share:${s.id}:${j.id}` }));
  const r = importJobs(user, profile, jobs, { reason });
  if (r.added && s.ownerId !== user.id) getDb().shares.update(s.id, { adds: (s.adds || 0) + r.added });
  return { added: r.added, duplicates: r.duplicates, blocked: r.blocked };
}

/** Start syncing a link into a profile (or change the profile), and sync it now. */
export function followShare(user, token, profileId) {
  const s = shareByToken(token);
  if (!s) throw new UserError('That share link doesn\'t work: check it, or ask for a new one (its owner may have turned it off).');
  if (s.ownerId === user.id) throw new UserError('That is your own share link: send it to other members to sync.');
  const { users, profiles } = getDb();
  const p = profiles.get(String(profileId || ''));
  if (!p || !canAccess(user, p)) throw new UserError('Pick one of your profiles to sync the jobs into.');
  const list = (user.syncs || []).filter((f) => f.token !== s.token);
  if (list.length >= MAX_SYNCS) throw new UserError(`You sync ${MAX_SYNCS} links already: stop one first.`);
  const r = syncShare(user, s, p);
  users.update(user.id, { syncs: [...list, { token: s.token, profileId: p.id, since: new Date().toISOString(), lastSyncAt: new Date().toISOString(), lastAdded: r.added }] });
  return { ...r, token: s.token };
}

/** Sync one followed link (or every one, or those going into `profileId`). Returns [{ token, added, duplicates, error }]. */
export function syncFollowed(user, { token = '', profileId = '' } = {}) {
  const { users, profiles } = getDb();
  const out = [];
  const next = [];
  for (const f of user.syncs || []) {
    if ((token && f.token !== token) || (profileId && f.profileId !== profileId)) { next.push(f); continue; }
    const s = shareByToken(f.token);
    const p = profiles.get(f.profileId);
    if (!s) { out.push({ token: f.token, error: 'The link was turned off.' }); next.push(f); continue; }
    if (!p || !canAccess(user, p)) { out.push({ token: f.token, error: 'The profile it synced into is gone: pick another.' }); next.push(f); continue; }
    const r = syncShare(user, s, p);
    out.push({ token: f.token, ...r });
    next.push({ ...f, lastSyncAt: new Date().toISOString(), lastAdded: r.added });
  }
  if (out.length) users.update(user.id, { syncs: next });
  return out;
}

/** The links a member syncs, with how many jobs each has that they don't. */
export function followedShares(user, knownKey) {
  const { profiles } = getDb();
  return (user.syncs || []).map((f) => {
    const s = shareByToken(f.token);
    const jobs = s ? shareJobs(s) : [];
    return {
      token: f.token, title: s?.title || 'Turned off', from: s?.ownerName || '', active: Boolean(s), count: jobs.length,
      fresh: jobs.filter((j) => !knownKey(j)).length, profileId: f.profileId, profile: profiles.get(f.profileId)?.label || '',
      lastSyncAt: f.lastSyncAt, lastAdded: f.lastAdded || 0,
    };
  });
}
