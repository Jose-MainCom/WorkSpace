// Share links: a member makes a web link to a set of their job links (a profile's, or all of them) and sends it to other
// members of this service. Opening it needs an approved account; they see the jobs and add the ones they want to their
// own queue (never one they already have). The link holds a copy of the listings taken when it was made (title,
// company, links, place, pay): never statuses, notes, letters, descriptions or the owner's email. The owner sees views
// and adds, and can revoke it; it expires after the days chosen.

import { randomBytes } from 'node:crypto';
import { getDb } from './store.js';
import { UserError } from './options.js';

export const MAX_SHARE_LINKS = 500;
export const MAX_ACTIVE_SHARES = 20;
export const SHARE_DAYS = [1, 7, 30, 90];
const FIELDS = ['title', 'company', 'url', 'companyUrl', 'location', 'workType', 'salaryMin', 'salaryMax', 'currency', 'salaryText', 'postedAt', 'platform'];

const listing = (j = {}) => {
  const out = {};
  for (const k of FIELDS) if (j[k] != null && j[k] !== '') out[k] = j[k];
  return out;
};
const active = (s, now = Date.now()) => !s.revoked && Date.parse(s.expiresAt) > now;

/**
 * A new share link of `matches` (the owner's queued jobs, best first). Returns the stored share.
 * `title` names it for the people who open it; `days` = how long it works.
 */
export function createShare(user, matches, { title = '', days = 30, note = '' } = {}) {
  const { shares } = getDb();
  const mine = shares.filter((s) => s.ownerId === user.id && active(s));
  if (mine.length >= MAX_ACTIVE_SHARES) throw new UserError(`You have ${MAX_ACTIVE_SHARES} working share links: revoke one first.`);
  const seen = new Set();
  const links = [];
  for (const m of matches) {
    const j = listing(m.job);
    if (!j.title || !/^https?:\/\//i.test(String(j.url || ''))) continue;
    const key = `${String(j.url).toLowerCase()}|${`${j.title}|${j.company || ''}`.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    links.push({ ...j, fit: m.job?.fit ?? null });
    if (links.length >= MAX_SHARE_LINKS) break;
  }
  if (!links.length) throw new UserError('No jobs to share: pick a profile with jobs in its queue.');
  const d = SHARE_DAYS.includes(Number(days)) ? Number(days) : 30;
  return shares.insert({
    token: randomBytes(18).toString('base64url'),
    ownerId: user.id,
    ownerName: String(user.name || '').trim().split(/\s+/)[0].slice(0, 40) || 'A member',
    title: String(title || '').replace(/\s+/g, ' ').trim().slice(0, 100) || `${links.length} job links`,
    note: String(note || '').trim().slice(0, 500),
    links,
    expiresAt: new Date(Date.now() + d * 86400_000).toISOString(),
    views: 0,
    adds: 0,
    revoked: false,
  });
}

/** The owner's view of their shares (no links list, newest first). */
export function ownShares(user) {
  return getDb().shares.filter((s) => s.ownerId === user.id)
    .sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''))
    .map((s) => ({
      id: s.id, token: s.token, title: s.title, count: s.links.length, views: s.views || 0, adds: s.adds || 0,
      createdAt: s.createdAt, expiresAt: s.expiresAt, active: active(s), revoked: Boolean(s.revoked),
    }));
}

/** The share behind a token, when it still works; else null. */
export function shareByToken(token) {
  const t = String(token || '');
  if (!/^[\w-]{20,40}$/.test(t)) return null;
  const s = getDb().shares.find((x) => x.token === t);
  return s && active(s) ? s : null;
}

/** Drop shares that expired or were revoked more than 30 days ago (keeps the store small). */
export function pruneShares(now = Date.now()) {
  return getDb().shares.removeWhere((s) => Date.parse(s.expiresAt) < now - 30 * 86400_000);
}
