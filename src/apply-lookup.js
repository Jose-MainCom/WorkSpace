// Autofill (the browser extension in extension/): which queued job an application page belongs to, and what to fill
// in. The extension calls GET /api/me/autofill?url=<page> with the user's API token while the person is on a
// company's application form (Greenhouse, Lever, Ashby, Workable, …).
//
// It fills the form and attaches the tailored resume; the person checks it and clicks Submit. Nothing here submits,
// and the extension doesn't run on LinkedIn, Indeed or ZipRecruiter (their terms forbid automation).

import { normalizeUrl } from './normalize.js';
import { getDb } from './store.js';
import { profilesFor } from './profiles.js';
import { UserError } from './options.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RECENT_MS = 30 * 60_000; // a job opened from the queue in the last 30 minutes is the likely one

/** Keys that identify a job posting in a URL: the URL without "/apply", and job ids in its path or query. */
export function urlKeys(u) {
  const keys = new Set();
  let url;
  try { url = new URL(u); } catch { return keys; }
  url.hash = '';
  url.pathname = url.pathname.replace(/\/(apply|application|applications\/new|confirmation|thank-?you)\/?$/i, '') || '/';
  keys.add(`u:${normalizeUrl(url.href)}`);
  for (const p of ['gh_jid', 'token', 'jk', 'jid', 'job', 'jobId', 'id']) {
    const v = url.searchParams.get(p);
    if (v && /^[\w-]{5,}$/.test(v)) keys.add(`id:${v.toLowerCase()}`);
  }
  for (const seg of url.pathname.split('/').filter(Boolean)) {
    const lead = seg.match(/^(\d{6,})-/)?.[1]; // SmartRecruiters "744000123-title"
    if (/^\d{5,}$/.test(seg) || UUID.test(seg)) keys.add(`id:${seg.toLowerCase()}`);
    else if (lead) keys.add(`id:${lead}`);
    else if (/^[A-Z0-9]{8,12}$/.test(seg) && /\d/.test(seg)) keys.add(`id:${seg.toLowerCase()}`); // Workable shortcodes
  }
  return keys;
}

/**
 * The user's queued job for a page: { match, guess } or null. Exact = same posting URL or job id; otherwise the job
 * opened from the queue most recently (last 30 minutes), marked `guess` (an Indeed link often leads to the company's
 * own form, whose URL is different).
 */
export function findMatchForUrl(user, pageUrl, wantId = '') {
  const { matches } = getDb();
  const mine = new Set(profilesFor(user).map((p) => p.id));
  const list = matches.filter((m) => mine.has(m.profileId) && m.status !== 'skipped');
  const want = urlKeys(pageUrl);
  const same = (m) => [m.job.url, m.job.companyUrl].some((u) => u && [...urlKeys(u)].some((k) => want.has(k)));
  // a 🤖 run asks for its job by id (the same posting can be queued for several candidates)
  const asked = wantId && list.find((m) => m.id === wantId);
  if (asked && same(asked)) return { match: asked, guess: false };
  // several candidates' copies: one still to apply to, the most recently opened first
  const rank = (m) => (['new', 'saved'].includes(m.status) ? 2 : 0) + (m.openedAt ? 1 : 0);
  const hit = list.filter(same).sort((a, b) => rank(b) - rank(a) || String(b.openedAt || '').localeCompare(String(a.openedAt || '')))[0];
  if (hit) return { match: hit, guess: false };
  const recent = list.filter((m) => m.openedAt && Date.now() - Date.parse(m.openedAt) < RECENT_MS)
    .sort((a, b) => b.openedAt.localeCompare(a.openedAt))[0];
  return recent ? { match: recent, guess: true } : null;
}

export const MAX_LEARNED = 200;
const KINDS = new Set(['text', 'select', 'radio']);
// never stored, even if a client sends them (same list as extension/fill.js NEVER_LEARN + the personal questions)
const NEVER_LEARN = /password|passcode|captcha|verification code|one[- ]time|\botp\b|passport (number|no\b|#|id)|licen[cs]e (number|no\b|#)|\bbank\b|routing|account number|card number|credit card|\biban\b|tax (id|number)|\bssn\b|social security|national (id|insurance)|date of birth|birth ?date|signature|gender|\brace\b|ethnic|hispanic|latino|veteran|disabilit|pronoun|sexual orientation|transgender|\bage\b|criminal|convicted/i;

/**
 * A question's wording for matching saved answers: lower case, no punctuation, no "required" / "*", the company's
 * name as {company}. The same function is in extension/fill.js.
 */
export function normQuestion(text, company = '') {
  let t = String(text || '').toLowerCase();
  const c = String(company || '').toLowerCase().trim();
  if (c.length >= 2) t = t.split(c).join(' {company} ');
  return t.replace(/\((required|optional)\)|\b(required|optional)\b|\*/g, ' ')
    .replace(/[^\p{L}\p{N}{}+#]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** A profile's saved form answers, cleaned (also used when the profile editor saves an edited list). */
export function cleanLearned(list) {
  const out = new Map();
  for (const a of Array.isArray(list) ? list : []) {
    const label = String(a?.label || a?.q || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    const value = String(a?.value ?? '').trim().slice(0, 3000);
    const q = normQuestion(a?.q || label, a?.q ? '' : a?.company);
    if (!q || q.length < 2 || !value || NEVER_LEARN.test(label)) continue;
    out.set(q, {
      q, label, value, kind: KINDS.has(a.kind) ? a.kind : 'text',
      company: String(a.company || '').slice(0, 100), at: Date.parse(a.at) ? new Date(a.at).toISOString() : new Date().toISOString(),
    });
  }
  return [...out.values()].sort((x, y) => y.at.localeCompare(x.at)).slice(0, MAX_LEARNED);
}

/**
 * Add the answers the person typed on an application form (sent by the extension) to the profile's saved answers.
 * A newer answer to the same question replaces the old one. Returns { learned, saved }.
 */
export function learnAnswers(profile, answers, company = '') {
  if (!Array.isArray(answers)) throw new UserError('Send answers as a list.');
  const at = new Date().toISOString();
  const fresh = cleanLearned(answers.slice(0, 50).map((a) => ({
    q: normQuestion(a?.label, company), label: a?.label, value: a?.value, kind: a?.kind, company, at,
  })));
  const freshQ = new Set(fresh.map((a) => a.q));
  const learned = cleanLearned([...fresh, ...(profile.learnedAnswers || []).filter((a) => !freshQ.has(a.q))]);
  return { learned, saved: fresh.length };
}

/** "Yes" / "No" / '' from a profile answer such as "Yes, US citizen" or "No sponsorship needed". */
export function yesNo(v) {
  const s = String(v || '').trim();
  if (!s) return '';
  if (/^(no|n|false)\b|\bnot\b|^none/i.test(s)) return 'no';
  if (/^(yes|y|true)\b|authori[sz]ed|citizen|green card|permanent resident/i.test(s)) return 'yes';
  return '';
}

/** What the extension fills in, from the profile and the job's tailored packet. */
export function autofillData(profile, match, guess = false) {
  const name = String(profile.fullName || '').trim().split(/\s+/);
  const job = match.resume?.doc?.experience?.[0] || {};
  const a = profile.answers || {};
  return {
    guess,
    match: {
      id: match.id, title: match.job.title, company: match.job.company || '', url: match.job.url, status: match.status,
      check: match.check || null, hasResume: Boolean(match.resume?.doc), tailored: Boolean(match.tailored),
      resumeFile: `${String(profile.fullName || 'Resume').replace(/[^\w]+/g, '-')}-Resume${match.job.company ? `-${match.job.company.replace(/[^\w]+/g, '-')}` : ''}.pdf`,
    },
    fields: {
      fullName: profile.fullName || '',
      firstName: name[0] || '',
      lastName: name.length > 1 ? name.slice(1).join(' ') : '',
      email: profile.email || '',
      phone: profile.phone || '',
      location: profile.location || '',
      city: String(profile.location || '').split(',')[0].trim(),
      linkedin: profile.links?.linkedin || '',
      github: profile.links?.github || '',
      portfolio: profile.links?.portfolio || '',
      currentTitle: job.title || '',
      currentCompany: job.company || '',
      yearsExperience: profile.yearsExperience != null ? String(profile.yearsExperience) : '',
      salary: a.salaryExpectation || '',
      notice: a.noticePeriod || '',
      workAuthorization: yesNo(a.workAuthorization),
      sponsorship: yesNo(a.needsSponsorship),
      relocate: yesNo(a.willingToRelocate),
      coverLetter: match.packet?.coverLetter || '',
      whyThisJob: match.tailored?.whyThisJob || '',
    },
    // what the person typed into forms before (the extension fills the same questions with them)
    learned: (profile.learnedAnswers || []).map(({ q, label, kind, value, company }) => ({ q, label, kind, value, company })),
  };
}
