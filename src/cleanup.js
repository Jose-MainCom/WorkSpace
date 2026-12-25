// Storage clean-up: data left behind by profiles that no longer exist (2026-12-22 user request: "clear the data from
// Redis of already removed profiles"). Before that day a deleted profile's share links and the "Sync a link" entries
// going into it stayed; a run finishing in another instance could also write a job into a profile deleted meanwhile.
// Admin → Storage clean-up shows what is there and removes it; the daily cron removes it too. Gmail settings are left
// alone. With Redis every removed item is an HDEL (store.js persistDb).
import { getDb } from './store.js';
import { rememberApplied } from './applied.js';

// a job written moments ago may belong to a profile another instance has just created: leave it for later
export const GRACE_MS = 10 * 60_000;

const size = (x) => Buffer.byteLength(JSON.stringify(x));

/** Jobs still in the old "Saved" stage (removed 2026-12-24) go back to New, with their own earlier states too. Returns how many. */
export function savedToNew() {
  const { matches } = getDb();
  let n = 0;
  for (const x of matches.filter((y) => y.status === 'saved' || y.skippedFrom === 'saved' || y.appliedFrom === 'saved')) {
    matches.update(x.id, {
      ...(x.status === 'saved' && { status: 'new' }),
      ...(x.skippedFrom === 'saved' && { skippedFrom: 'new' }),
      ...(x.appliedFrom === 'saved' && { appliedFrom: 'new' }),
    });
    n++;
  }
  return n;
}

/** What a clean-up would remove (dryRun) or removed: { jobs, shareLinks, syncs, bytes }. */
export function cleanOrphans({ dryRun = false, now = Date.now() } = {}) {
  const { users, profiles, matches, shares } = getDb();
  const alive = (id) => Boolean(id && profiles.get(id));
  const old = (x) => now - Date.parse(x.updatedAt || x.createdAt || 0) > GRACE_MS;

  const jobs = matches.filter((x) => !alive(x.profileId) && old(x));
  const links = shares.filter((s) => s.profileId && !alive(s.profileId));
  const syncs = users.filter((u) => (u.syncs || []).some((f) => !alive(f.profileId)));
  const out = {
    jobs: jobs.length,
    shareLinks: links.length,
    syncs: syncs.reduce((n, u) => n + u.syncs.filter((f) => !alive(f.profileId)).length, 0),
    bytes: [...jobs, ...links].reduce((n, x) => n + size(x), 0),
  };
  if (dryRun) return out;

  const gone = new Set(jobs.map((x) => x.id));
  rememberApplied(jobs); // applied ones still stay out of searches
  if (gone.size) matches.removeWhere((x) => gone.has(x.id));
  const dead = new Set(links.map((s) => s.id));
  if (dead.size) shares.removeWhere((s) => dead.has(s.id));
  for (const u of syncs) users.update(u.id, { syncs: u.syncs.filter((f) => alive(f.profileId)) });
  return out;
}
