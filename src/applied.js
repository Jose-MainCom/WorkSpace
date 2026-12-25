// Jobs already applied to stay out of later searches (2026-12-22 user request: "Don't search job links that you've
// already applied before"). A job counts as applied before when the same person has, in ANY of their profiles (or in
// a profile deleted since: `user.appliedKeys`), a job with the status applied / interview / offer / rejected (or an
// `appliedAt`) that shares one of its keys: a link (the job's own, its company-site copy, any apply link), the exact
// title + company, or the role at that company (`roleKey`: the title's words in any order, "(Remote)"-style notes and
// "Inc."/"LLC" dropped). Searches (Find jobs, "Search now", schedules, Gmail alerts) leave those out.
import { normalizeUrl, boardJobKey } from './normalize.js';
import { titleWords } from './titles.js';
import { getDb } from './store.js';

export const APPLIED_STATUSES = new Set(['applied', 'interview', 'offer', 'rejected']);
export const MAX_APPLIED_KEYS = 6000; // kept on the user for jobs of deleted profiles (newest last)
export const wasApplied = (m) => APPLIED_STATUSES.has(m?.status) || Boolean(m?.appliedAt);

const COMPANY_TAIL = /\b(inc|llc|l\.l\.c|ltd|corp|corporation|co|company|gmbh|plc|limited|group|holdings|technologies)\b\.?/gi;
const NOTE_WORDS = new Set(['remote', 'hybrid', 'onsite', 'site', 'us', 'usa', 'united', 'states', 'anywhere', 'contract', 'fulltime', 'full', 'time']);

/** "Senior React Developer (Remote)" at "Acme, Inc." -> "r:acme|engineer react senior" ('' without a company). */
export function roleKey(job = {}) {
  const company = String(job.company || '').toLowerCase().replace(COMPANY_TAIL, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
  if (!company) return '';
  const words = [...new Set(titleWords(String(job.title || '').replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')).filter((w) => !NOTE_WORDS.has(w)))].sort();
  return words.length ? `r:${company}|${words.join(' ')}` : '';
}
const titleKey = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');

/** Every key a job is known by. */
export function jobKeys(job = {}) {
  const keys = new Set();
  for (const u of [job.url, job.companyUrl, ...(Array.isArray(job.links) ? job.links : []).map((l) => (typeof l === 'string' ? l : l?.url))]) {
    if (u && /^https?:\/\//i.test(u)) {
      keys.add(normalizeUrl(u));
      const id = boardJobKey(u); // the same LinkedIn / Indeed job under another link
      if (id) keys.add(id);
    }
  }
  if (job.title && job.company) keys.add(titleKey(job));
  const role = roleKey(job);
  if (role) keys.add(role);
  return [...keys];
}

/** The keys of every job this person applied to (all profiles, and deleted ones). */
export function appliedKeys(userId) {
  const { matches, users } = getDb();
  const keys = new Set(users.get(userId)?.appliedKeys || []);
  for (const m of matches.filter((x) => x.userId === userId && wasApplied(x))) {
    for (const k of jobKeys(m.job)) keys.add(k);
    if (m.urlKey) keys.add(m.urlKey);
  }
  return keys;
}

export const appliedBefore = (job, keys) => keys.size > 0 && jobKeys(job).some((k) => keys.has(k));

/**
 * Before applied jobs are removed (a profile deleted, an orphan clean-up): their keys kept on their owners so the jobs
 * still stay out of searches. Writes each owner once.
 */
export function rememberApplied(removed) {
  const { users } = getDb();
  const byUser = new Map();
  for (const m of removed) {
    if (!wasApplied(m) || !m.userId) continue;
    const list = byUser.get(m.userId) || [];
    list.push(...jobKeys(m.job));
    byUser.set(m.userId, list);
  }
  for (const [id, keys] of byUser) {
    const u = users.get(id);
    if (!u) continue;
    const fresh = new Set(keys);
    const kept = [...(u.appliedKeys || []).filter((k) => !fresh.has(k)), ...fresh];
    users.update(id, { appliedKeys: kept.slice(-MAX_APPLIED_KEYS) });
  }
}

// ---------------------------------------------------------------- the same job, read closely
// (2026-12-24 user request: "Why is the apply repeated? See the job description and company name deeply to recognize
// if it's the same job you've already applied to, and skip it in auto apply.") The keys above miss a job found twice
// under different links and slightly different titles ("Sr. Software Engineer, React" on LinkedIn, "Senior Software
// Engineer - React (Remote)" on the company's board). `sameJob` compares the company (names without Inc./LLC/…, or the
// same company board), then the title's words (level words must agree: Senior ≠ Junior) with the places not clearly
// apart, or the description itself (4-word runs shared: the same text posted twice is the same job, whatever its title).

const LEVELS = new Set(['senior', 'junior', 'staff', 'principal', 'lead', 'intern', 'head', 'director', 'manager', 'associate', 'entry', 'mid', 'i', 'ii', 'iii', 'iv', '1', '2', '3', '4']);
const PLACE_NOTE = /\b(remote|anywhere|united states|usa|u\.s\.|us)\b/i;

/** "Acme, Inc." -> "acme"; '' when none. */
export function companyKey(name) {
  return String(name || '').toLowerCase().replace(/&amp;/g, '&').replace(/[’']/g, '').replace(COMPANY_TAIL, ' ')
    .replace(/\b(the|software|systems|solutions|labs|tech|technology)\b/g, ' ').replace(/[^a-z0-9]+/g, '').trim();
}
const BOARD_RE = /(?:greenhouse\.io\/(?:embed\/job_app\?for=)?|lever\.co\/|ashbyhq\.com\/|workable\.com\/|smartrecruiters\.com\/|recruitee\.com\/|myworkdayjobs\.com\/(?:[a-z-]+\/)?)([a-z0-9][a-z0-9_-]{1,60})/i;
/** The company board's name in the job's links ("acme" for jobs.lever.co/acme/…), '' when none. */
function boardToken(job) {
  for (const u of [job.companyUrl, job.url, ...(Array.isArray(job.links) ? job.links.map((l) => (typeof l === 'string' ? l : l?.url)) : [])]) {
    const t = String(u || '').match(BOARD_RE)?.[1];
    if (t && !/^(jobs|job|embed|v\d|en|en-us|careers)$/i.test(t)) return t.toLowerCase().replace(/[^a-z0-9]/g, '');
  }
  return '';
}
export const sameCompany = (a, b) => {
  const ka = companyKey(a.company);
  const kb = companyKey(b.company);
  if (ka && kb) return ka === kb;
  const ta = boardToken(a);
  return Boolean(ta) && ta === boardToken(b);
};

const titleSet = (t) => new Set(titleWords(String(t || '').replace(/[[\]()]/g, ' ')).filter((w) => !NOTE_WORDS.has(w)));
/** How alike two titles are (0-1), and whether their level words agree. */
export function titleLikeness(a, b) {
  const A = titleSet(a);
  const B = titleSet(b);
  if (!A.size || !B.size) return { score: 0, levels: true };
  const la = [...A].filter((w) => LEVELS.has(w)).sort().join(' ');
  const lb = [...B].filter((w) => LEVELS.has(w)).sort().join(' ');
  const shared = [...A].filter((w) => B.has(w)).length;
  return { score: shared / (A.size + B.size - shared), levels: la === lb };
}

const textWords = (t) => String(t || '').toLowerCase().replace(/<[^>]+>/g, ' ').replace(/&[a-z#0-9]+;/g, ' ').match(/[a-z0-9+#]+/g) || [];
/** The description's 4-word runs (hashed), from its first 600 words; null when too short to tell. */
export function shingles(text) {
  const w = textWords(text).slice(0, 600);
  if (w.length < 60) return null;
  const out = new Set();
  for (let i = 0; i + 4 <= w.length; i++) out.add(w.slice(i, i + 4).join(' '));
  return out;
}
/** Shared part of two descriptions (0-1: of the shorter one), null when either is too short. */
export function textLikeness(a, b) {
  const A = a instanceof Set ? a : shingles(a);
  const B = b instanceof Set ? b : shingles(b);
  if (!A || !B) return null;
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  let n = 0;
  for (const s of small) if (big.has(s)) n++;
  return n / small.size;
}
const placesApart = (a, b) => {
  const pa = String(a || '').toLowerCase();
  const pb = String(b || '').toLowerCase();
  if (!pa || !pb || PLACE_NOTE.test(pa) || PLACE_NOTE.test(pb)) return false;
  const wa = new Set(pa.match(/[a-z]{3,}/g) || []);
  return !(pb.match(/[a-z]{3,}/g) || []).some((w) => wa.has(w));
};
const descOf = (m) => m.description || m.job?.description || m.job?.snippet || '';

/**
 * Is match `b` the same job as match `a` (any link they share; or the same company and: the same description, or a
 * title alike enough with the same level and places not clearly apart)? Returns '' or why ('link' | 'text' | 'title').
 */
export function sameJob(a, b, cache = new Map()) {
  const ja = a.job || a;
  const jb = b.job || b;
  const ka = new Set(jobKeys(ja));
  if (jobKeys(jb).some((k) => ka.has(k))) return 'link';
  if (!sameCompany(ja, jb)) return '';
  const sh = (m) => { const id = m.id || ''; if (id && cache.has(id)) return cache.get(id); const s = shingles(descOf(m)); if (id) cache.set(id, s); return s; };
  const text = textLikeness(sh(a), sh(b));
  // the same text word for word: the same posting; nearly the same (a company's shared intro and benefits can be
  // most of a short posting): only with a title somewhat alike and the same level
  if (text != null && text >= 0.92) return 'text';
  const t = titleLikeness(ja.title, jb.title);
  if (!t.levels) return '';
  if (text != null && text >= 0.8 && t.score >= 0.25) return 'text';
  if (t.score >= 0.75 && !placesApart(ja.location, jb.location) && (text == null || text >= 0.3)) return 'title';
  if (t.score >= 0.5 && text != null && text >= 0.6) return 'title';
  return '';
}

// One account can manage several candidates (a profile each): only the same candidate's applications count, told by
// the profile's contact email (else its name).
const personOf = (p) => String(p?.email || p?.fullName || p?.id || '').trim().toLowerCase();

/** The jobs this person applied to, by company (for `appliedTwin`); `person`: only that candidate's profiles. */
export function appliedIndex(userId, { person = null } = {}) {
  const { matches, profiles } = getDb();
  const byCo = new Map();
  const ofPerson = person == null ? null : new Set(profiles.filter((p) => p.userId === userId && personOf(p) === person).map((p) => p.id));
  for (const m of matches.filter((x) => x.userId === userId && wasApplied(x) && (!ofPerson || ofPerson.has(x.profileId)))) {
    for (const k of [companyKey(m.job?.company) || '', boardToken(m.job || {}) ? `b:${boardToken(m.job)}` : ''].filter(Boolean)) {
      byCo.set(k, [...(byCo.get(k) || []), m]);
    }
  }
  return { byCo, keys: appliedKeys(userId), cache: new Map() };
}

/** The applied job `m` repeats ({ match, why }), or null. */
export function appliedTwin(m, index) {
  if (!m?.job || wasApplied(m)) return null;
  const pool = new Set([...(index.byCo.get(companyKey(m.job.company)) || []), ...(boardToken(m.job) ? index.byCo.get(`b:${boardToken(m.job)}`) || [] : [])]);
  for (const a of pool) {
    if (a.id === m.id) continue;
    const why = sameJob(a, m, index.cache);
    if (why) return { match: a, why };
  }
  return null;
}

/**
 * Move this person's New jobs that repeat a job they applied to into Skipped (`skippedFrom`, `dupOf` { id,
 * title, company, status, at, why }): ⚡ Auto apply and the extension never send them. Only `profileId`'s jobs, or the
 * `ids`, when given. Returns the jobs moved.
 */
export function skipAppliedTwins(userId, { profileId = '', ids = null } = {}) {
  const { matches } = getDb();
  const want = ids ? new Set(ids) : null;
  const list = matches.filter((x) => x.userId === userId && x.status === 'new' && (!profileId || x.profileId === profileId) && (!want || want.has(x.id)));
  if (!list.length) return [];
  const { profiles } = getDb();
  const indexes = new Map(); // one per candidate
  const moved = [];
  for (const m of list) {
    const person = personOf(profiles.get(m.profileId));
    if (!indexes.has(person)) indexes.set(person, appliedIndex(userId, { person }));
    const index = indexes.get(person);
    if (!index.byCo.size) continue;
    const twin = appliedTwin(m, index);
    if (!twin) continue;
    const a = twin.match;
    moved.push(matches.update(m.id, {
      status: 'skipped', skippedFrom: m.status,
      dupOf: { id: a.id, title: a.job?.title || '', company: a.job?.company || '', status: a.status, at: a.appliedAt || a.updatedAt || '', why: twin.why },
    }));
  }
  return moved;
}
