// Autofill (the browser extension in extension/): which queued job an application page belongs to, and what to fill
// in. The extension calls GET /api/me/autofill?url=<page> with the user's API token while the person is on a
// company's application form (Greenhouse, Lever, Ashby, Workable, …).
//
// It fills the form and attaches the tailored resume; the person checks it and clicks Submit. Nothing here submits,
// and the extension doesn't run on LinkedIn, Indeed or ZipRecruiter (their terms forbid automation).

import { normalizeUrl, platformOf, countriesIn } from './normalize.js';
import { REGIONS } from './options.js';
import { sections } from './skills.js';
import { parseExperience, parseEducation } from './resume-parse.js';
import { getDb } from './store.js';
import { profilesFor, resumeFileName, coverLetterFileName } from './profiles.js';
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
  const rank = (m) => (m.status === 'new' ? 2 : 0) + (m.openedAt ? 1 : 0);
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

// "How did you hear about this job?": the site it was found on (a company board = their careers site)
const HEARD = {
  linkedin: 'LinkedIn', indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', glassdoor: 'Glassdoor', jobright: 'Jobright', lensa: 'Lensa',
  dice: 'Dice', builtin: 'Built In', wellfound: 'Wellfound', himalayas: 'Himalayas', remoteok: 'RemoteOK', remotive: 'Remotive',
  jobicy: 'Jobicy', arbeitnow: 'Arbeitnow', adzuna: 'Adzuna', themuse: 'The Muse',
};
const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** Whether the resume names the company (then "Have you worked for us before?" is left for the person). */
function workedAt(profile, company) {
  const c = String(company || '').toLowerCase().replace(/[,.]?\s+(inc|llc|ltd|corp|corporation|co|gmbh|plc)\.?$/, '').trim();
  return c.length >= 2 && new RegExp(`(^|[^\\p{L}\\p{N}])${reEsc(c)}($|[^\\p{L}\\p{N}])`, 'u').test(String(profile.resumeText || '').toLowerCase());
}
/** "yes" = a U.S. person for export rules (citizen, permanent resident, asylee / refugee), "no" = a visa, '' = unknown. */
export function usPerson(workAuthorization) {
  const s = String(workAuthorization || '');
  if (/not an? (u\.?s\.? )?citizen|non-?citizen/i.test(s)) return /green card|permanent resident/i.test(s) ? 'yes' : '';
  if (/citizen|green card|permanent resident|asylee|refugee/i.test(s)) return 'yes';
  if (/h-?1b|\bf-?1\b|\bopt\b|\bvisa\b|\btn\b|\bl-?1\b|\bead\b|\bo-?1\b/i.test(s)) return 'no';
  return '';
}

// Education for the form (School / Degree / Discipline): degree levels as application forms list them
const LEVELS = [
  [/\b(ph\.?\s?d|doctor of philosophy|doctorate)\b/i, "Doctor of Philosophy (Ph.D.)"],
  [/\b(m\.?b\.?a|master of business administration)\b/i, 'Master of Business Administration (M.B.A.)'],
  [/\b(master'?s?|m\.?\s?s\.?c?|m\.?\s?a\.?|m\.?\s?eng|meng)\b/i, "Master's Degree"],
  [/\b(bachelor'?s?|b\.?\s?s\.?c?|b\.?\s?a\.?|b\.?\s?eng|beng|b\.?\s?tech)\b/i, "Bachelor's Degree"],
  [/\b(associate'?s?|a\.?\s?a\.?s?)\b/i, "Associate's Degree"],
  [/\b(high school|ged|diploma)\b/i, 'High School'],
];
export const degreeLevel = (d) => LEVELS.find(([re]) => re.test(String(d || '')))?.[1] || '';
/** "B.S. in Computer Science" / "Bachelor of Science, Computer Science" / "BS Computer Science" -> "Computer Science". */
export function disciplineOf(d) {
  const s = String(d || '').replace(/\s+/g, ' ').trim();
  let m = s.match(/\b(?:in|major(?:ing)? in)\s+(.+)$/i) || s.match(/,\s*([^,]+)$/);
  if (!m) m = s.match(/^(?:(?:bachelor|master|associate)'?s?(?: of (?:science|arts|engineering|technology))?|b\.?\s?s\.?c?|b\.?\s?a|m\.?\s?s\.?c?|m\.?\s?a|b\.?\s?eng|m\.?\s?eng|b\.?\s?tech|ph\.?\s?d)\.?\s+(.+)$/i);
  const out = m ? m[1].replace(/\s*\(.*?\)\s*$/, '').replace(/[.;]+$/, '').trim() : '';
  return out && !/^(of\b|(science|arts|engineering)$)/i.test(out) ? out.slice(0, 80) : '';
}

/** What the extension fills in, from the profile and the job's tailored packet. */
export function autofillData(profile, match, guess = false) {
  const name = String(profile.fullName || '').trim().split(/\s+/);
  // the latest job and degree: from the tailored resume, else from the profile's resume text
  const sec = match.resume?.doc ? null : sections(String(profile.resumeText || ''));
  const job = match.resume?.doc?.experience?.[0] || (sec && parseExperience(sec.experience || '')[0]) || {};
  const edu = match.resume?.doc?.education?.[0] || (sections(String(profile.resumeText || '')).education && parseEducation(sections(String(profile.resumeText || '')).education)[0]) || {};
  const years = String(edu.dates || '').match(/\b(19|20)\d{2}\b/g) || [];
  const a = profile.answers || {};
  const us = usPerson(a.workAuthorization);
  const cc = countriesIn(profile.location)[0] || (profile.country && profile.country !== 'any' ? profile.country : '');
  const platform = match.job.platform || platformOf(match.job.url || '');
  // the answers worked out for this job's form before (src/form-preflight.js, the extension's ✨ answers); the
  // person's own saved answers come after them, so they win
  const prepared = Object.entries(match.formAnswers || {})
    .filter(([, v]) => v && v.source !== 'none' && String(v.value || '').trim())
    .map(([q, v]) => ({ q, label: q, kind: 'text', value: String(v.value), company: match.job.company || '' }));
  return {
    guess,
    match: {
      id: match.id, title: match.job.title, company: match.job.company || '', url: match.job.url, status: match.status,
      check: match.check || null, hasResume: Boolean(match.resume?.doc), tailored: Boolean(match.tailored),
      resumeFile: resumeFileName(profile, match, 'pdf'), coverLetterFile: coverLetterFileName(profile, match, 'pdf'),
      hasLetter: Boolean(String(match.packet?.coverLetter || '').trim()),
      ...(match.dupOf && { dupOf: { title: match.dupOf.title, company: match.dupOf.company, status: match.dupOf.status } }),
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
      // office days (hybrid / onsite roles): from the work types the profile takes; '' when unknown
      onsite: Array.isArray(profile.workTypes) && profile.workTypes.length ? (profile.workTypes.some((w) => w === 'hybrid' || w === 'onsite') ? 'Yes' : 'No') : '',
      formerEmployee: match.job.company && !workedAt(profile, match.job.company) ? 'no' : '',
      usPerson: us,
      exportAffected: us === 'yes' ? 'no' : '', // the deemed export rule is about foreign nationals
      heardFrom: String(a.heardFrom || '').trim() || HEARD[platform] || 'Company website',
      country: REGIONS[cc] && cc !== 'any' ? REGIONS[cc] : '',
      countryCode: cc && cc !== 'any' && cc.length === 2 ? cc.toUpperCase() : '',
      ...placeParts(profile.location),
      acknowledgePolicies: yesNo(a.acknowledgePolicies),
      preferredName: String(a.preferredName || '').trim(),
      pronouns: String(a.pronouns || '').trim(),
      address: String(a.address || '').trim(),
      postalCode: String(a.postalCode || '').trim(),
      over18: yesNo(a.over18),
      // voluntary self-identification: only the questions the person answered in the profile (else left for them)
      eeo: { ...(profile.eeo || {}) },
      school: String(edu.school || '').slice(0, 120),
      degree: degreeLevel(edu.degree), // "Bachelor's Degree", as forms list it
      degreeName: String(edu.degree || '').slice(0, 120), // as the resume writes it
      discipline: disciplineOf(edu.degree),
      eduStartYear: years.length > 1 ? years[0] : '',
      gradYear: /present|current|now/i.test(edu.dates || '') ? '' : years.at(-1) || '',
      coverLetter: match.packet?.coverLetter || '',
      whyThisJob: match.tailored?.whyThisJob || '',
    },
    // what the person typed into forms before (the extension fills the same questions with them)
    learned: [...prepared, ...(profile.learnedAnswers || []).map(({ q, label, kind, value, company }) => ({ q, label, kind, value, company }))],
  };
}

// ATS hosts whose first path part is the company ("jobs.lever.co/acme/…"), and those where the subdomain is
const PATH_COMPANY = /^(boards|job-boards)\.greenhouse\.io$|^jobs\.lever\.co$|^jobs\.ashbyhq\.com$|^apply\.workable\.com$|^jobs\.smartrecruiters\.com$|^jobs\.jobvite\.com$|^ats\.rippling\.com$/i;
const SUB_COMPANY = /^([a-z0-9-]+)\.(recruitee\.com|bamboohr\.com|breezy\.hr|applytojob\.com|teamtailor\.com|pinpointhq\.com|myworkdayjobs\.com|wd\d+\.myworkdayjobs\.com|jobvite\.com)$/i;
const words = (slug) => String(slug || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()).trim();

/**
 * A page that isn't a job in the queue: its job title and company, read from the page's title and address
 * ("Job Application for Senior Engineer at Acme", "Acme - Senior Engineer", jobs.lever.co/acme/…).
 */
export function pageJob(pageUrl, pageTitle = '') {
  let title = String(pageTitle || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  let company = '';
  const m = title.match(/^job application for (.+?) at (.+)$/i) || title.match(/^(.+?) (?:at|@) (.+?)(?: \| .*)?$/i);
  if (m) [title, company] = [m[1], m[2]];
  else {
    const parts = title.split(/\s+[|–—-]\s+/);
    if (parts.length > 1) {
      // "Acme - Senior Engineer" (Lever) or "Senior Engineer | Acme Careers"
      const t = parts.findIndex((p) => /engineer|developer|manager|designer|analyst|scientist|lead|architect|specialist|consultant/i.test(p));
      if (t >= 0) { company = parts.filter((_, i) => i !== t)[0] || ''; title = parts[t]; }
    }
  }
  try {
    const u = new URL(pageUrl);
    const host = u.hostname.replace(/^www\./, '');
    const first = u.pathname.split('/').filter(Boolean)[0] || '';
    const fromUrl = PATH_COMPANY.test(host) ? (first === 'embed' ? u.searchParams.get('for') : first) : (host.match(SUB_COMPANY)?.[1] || '');
    if (!company && fromUrl) company = words(fromUrl);
    if (!company && !PATH_COMPANY.test(host)) company = words(host.split('.').slice(-2)[0]); // careers.acme.com
  } catch { /* not a web address */ }
  return { title: title.replace(/\s*\|.*$/, '').trim().slice(0, 140), company: company.replace(/\s*(careers|jobs)$/i, '').trim().slice(0, 100) };
}

// US states and Canadian provinces, for "State" / "Province" lists that want the full name (or the code)
const US_STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming', PR: 'Puerto Rico' };
const CA_PROVINCES = { AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba', NB: 'New Brunswick', NL: 'Newfoundland and Labrador', NS: 'Nova Scotia', NT: 'Northwest Territories', NU: 'Nunavut', ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec', SK: 'Saskatchewan', YT: 'Yukon' };
/** "Denver, CO" / "Austin, Texas, United States" -> { city, state: 'Colorado', stateCode: 'CO' } (state '' when unknown). */
export function placeParts(location) {
  const parts = String(location || '').split(',').map((x) => x.trim()).filter(Boolean);
  const city = parts[0] || '';
  for (const p of parts.slice(1)) {
    const code = p.toUpperCase();
    const named = (map) => Object.entries(map).find(([, n]) => n.toLowerCase() === p.toLowerCase());
    if (US_STATES[code]) return { city, state: US_STATES[code], stateCode: code };
    if (CA_PROVINCES[code]) return { city, state: CA_PROVINCES[code], stateCode: code };
    const hit = named(US_STATES) || named(CA_PROVINCES);
    if (hit) return { city, state: hit[1], stateCode: hit[0] };
  }
  return { city, state: '', stateCode: '' };
}
