// ATS match (2026-12-22 user request: "is the tailored job showing the ats score after the tailored one? … add the ATS
// match score"): how many of a job's important keywords a resume holds, the way keyword checkers (Jobscan-style "ATS
// scores") estimate it. Most applicant tracking systems don't score at all: this is an estimate, shown as
// "before → after" (the uploaded resume, then the tailored one). Pure and free: no AI, no requests.
//
// Keywords: the catalog skills the posting asks for (title 2, tags 2, description 1; "nice to have" ones and the other
// choices of an "X, Y or Z" line the person has one of are left out, as in jobFit), the job title's role words (2), and
// the tailoring's "words to use" that aren't skills yet (1, phrases of ≤ 4 words).

import { jobSkills, optionalSkills, skillInfo, canonicalSkill, detectSkills, requiredYears, yearsOfExperience, sections } from './skills.js';
import { parseExperience } from './resume-parse.js';
import { titleWords } from './titles.js';
import { SKILL_INDEX } from './skills-data.js';

export const ATS_V = 2; // 2: + checks (job title, years, readable resume)
const LEVEL = new Set(['senior', 'junior', 'lead', 'staff', 'principal', 'chief', 'head', 'entry', 'level', 'mid',
  'intern', 'remote', 'hybrid', 'onsite', 'contract', 'contractor', 'temporary', 'part', 'time', 'full', 'us', 'usa',
  '1', '2', '3', '4', '5', 'new', 'grad']);
const MAX_LIST = 12;

/** The role part of a job title: "Sr. Backend Engineer (Remote) - Payments" -> words [backend, engineer]. */
export function roleWords(title) {
  const head = String(title || '').split(/\s[-–—|:]\s|\(|\[|,/)[0];
  return titleWords(head).filter((w) => !LEVEL.has(w));
}

// ---------------------------------------------------------------- checks beyond keywords

const ROLE_LINE = /\b(engineer|developer|programmer|architect|lead|manager|director|consultant|analyst|scientist|designer|specialist|administrator|devops|sre|tester|qa)\b/i;
/** The job titles a resume shows: the title line under the name, then each job's title. */
export function resumeTitles(text) {
  const out = [];
  const top = sections(text).top || '';
  for (const raw of top.split('\n').slice(0, 6)) {
    const l = raw.replace(/\s+/g, ' ').trim();
    if (!l || l.length > 70 || /@|\d{3}|https?:|www\.|linkedin/i.test(l) || /[.!?]$/.test(l)) continue;
    if (ROLE_LINE.test(l)) { out.push(l.split(/\s+[|•·]\s+/)[0]); break; }
  }
  for (const j of parseExperience(text)) if (j.title && ROLE_LINE.test(j.title)) out.push(j.title);
  // header lines the parser didn't take apart: "Senior Software Engineer — Brightwave Health — 2021 – Present"
  for (const raw of String(sections(text).experience || '').split('\n')) {
    const l = raw.replace(/\s+/g, ' ').trim();
    if (!l || l.length > 140 || /^[•*\-–·▪◦●]/.test(l) || /[.!?;]$/.test(l) || !ROLE_LINE.test(l)) continue;
    const title = l.split(/\s+[—–|@]\s+|\s+-\s+|,\s+|\s+at\s+|\s*\(/)[0].trim();
    if (ROLE_LINE.test(title) && title.split(' ').length <= 6) out.push(title);
  }
  const seen = new Set();
  return out.filter((t) => !seen.has(t.toLowerCase()) && seen.add(t.toLowerCase())).slice(0, 8);
}

/**
 * Why an uploaded resume might not read cleanly in an applicant system (the text we got from the file is what they
 * get too): [reason]. Empty = fine.
 */
export function resumeReadability(text) {
  const t = String(text || '');
  const issues = [];
  const letters = (t.match(/[A-Za-z]/g) || []).length;
  if (letters < 300) {
    issues.push('Very little text came out of the file: it may be a scanned image or a picture of text, which applicant systems can\'t read. Save it as a text PDF or a Word file.');
    return issues;
  }
  const odd = (t.match(/\uFFFD|[\uE000-\uF8FF]|\(cid:\d+\)|[\u0000-\u0008\u000E-\u001F]/g) || []).length;
  if (odd >= 5 || odd / t.length > 0.003) issues.push('Some characters come out garbled (special fonts, icons or symbols): use a standard font and plain bullets.');
  if ((t.match(/\b(?:[A-Za-z] ){4,}[A-Za-z]\b/g) || []).length >= 2) issues.push('Some words come out with spaces between the letters ("E x p e r i e n c e"): letter-spaced headings; write them normally.');
  if ((t.match(/\b[A-Za-z]{24,}\b/g) || []).length >= 3) issues.push('Some words run together without spaces: text boxes or a design template; a plain layout reads better.');
  const sec = sections(t);
  if (!sec.experience && !sec.skills) issues.push('No standard section headings found ("Experience", "Skills", "Education"): systems use them to tell the parts apart.');
  if (!/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) issues.push('No email address in the text (in a header, footer or picture?): put your contact details in the body.');
  return issues;
}

/**
 * The checks next to the score: [{ kind: title | years | readable, ok, text }]. title = the job's role among the
 * resume's own job titles; years = the years the job asks for against the profile's (else the resume's dates);
 * readable = the uploaded resume's text (resumeReadability).
 */
export function atsChecks(profile = {}, job = {}, description = '') {
  const original = String(profile.resumeText || '');
  const out = [];
  if (!original.trim()) return out;
  const role = roleWords(job.title);
  const titles = resumeTitles(original);
  if (role.length && titles.length) {
    const label = String(job.title).split(/\s[-–—|:]\s|\(|\[|,/)[0].trim().replace(/^((senior|sr\.?|junior|jr\.?|lead|staff|principal)\s+)+/i, '');
    const same = titles.find((t) => { const w = new Set(titleWords(t)); return role.every((x) => w.has(x)); });
    const list = titles.slice(0, 3).map((t) => `"${t}"`).join(', ');
    out.push(same
      ? { kind: 'title', ok: true, text: `Job title: your resume shows "${same}", the same role as "${label}".` }
      : { kind: 'title', ok: false, text: `Job title: the job is "${label}"; your resume's titles are ${list}. Recruiters often search by title: if your work fits, use the job's words in your headline or summary (only if true).` });
  }
  const req = requiredYears({ title: job.title || '', description });
  if (req) {
    const have = profile.yearsExperience ?? yearsOfExperience(original);
    const where = profile.yearsExperience != null ? 'your profile says' : 'your resume shows';
    out.push(have == null
      ? { kind: 'years', ok: false, text: `Experience: the job asks for ${req}+ years, and no years can be counted from your resume. Give each job a start and end date ("Jan 2020 – Present").` }
      : have >= req
        ? { kind: 'years', ok: true, text: `Experience: the job asks for ${req}+ years; you have ${have}.` }
        : { kind: 'years', ok: false, text: `Experience: the job asks for ${req}+ years; ${where} ${have}. Some systems filter on this.` });
  }
  const issues = resumeReadability(original);
  out.push(issues.length
    ? { kind: 'readable', ok: false, text: `Your uploaded resume may not read cleanly: ${issues.join(' ')} Fix the file and upload it to the profile again (the tailored files are made from its text).` }
    : { kind: 'readable', ok: true, text: 'Your uploaded resume reads cleanly as text: its sections and contact details come through.' });
  return out;
}

/** The keywords a job asks for: [{ key, label, weight, kind: skill | title | phrase, words? }]. */
export function atsKeywords(job = {}, description = '', { have = new Set(), extra = [] } = {}) {
  const out = [];
  const seen = new Set();
  const optional = optionalSkills(description, { skills: have });
  for (const [name, w] of jobSkills({ ...job, description })) {
    if (w === 1 && optional.has(name)) continue;
    seen.add(name);
    out.push({ key: name, label: skillInfo(name).display, weight: w > 1 ? 2 : 1, kind: 'skill' });
  }
  const role = roleWords(job.title);
  if (role.length && role.length <= 6) {
    // shown without the level ("Senior", "Sr.", "Lead"…): the role is what's looked for
    const label = String(job.title).split(/\s[-–—|:]\s|\(|\[|,/)[0].trim().replace(/^((senior|sr\.?|junior|jr\.?|lead|staff|principal)\s+)+/i, '');
    out.push({ key: `title:${role.join(' ')}`, label, weight: 2, kind: 'title', words: role });
  }
  for (const raw of extra.slice(0, 15)) {
    const text = String(raw || '').trim();
    if (!text || text.length > 40) continue;
    const name = canonicalSkill(text);
    if (SKILL_INDEX.get(text.toLowerCase())) {
      if (!seen.has(name)) { seen.add(name); out.push({ key: name, label: skillInfo(name).display, weight: 1, kind: 'skill' }); }
      continue;
    }
    const words = titleWords(text);
    const key = `phrase:${words.join(' ')}`;
    if (!words.length || words.length > 4 || seen.has(key)) continue;
    seen.add(key);
    out.push({ key, label: text, weight: 1, kind: 'phrase', words });
  }
  return out;
}

/** One resume against the keywords: { score 0-100, found: [label], missing: [label], foundKeys: Set }. */
export function scoreText(keywords, text) {
  const skills = new Set(detectSkills(String(text || '')).map((s) => s.name));
  const words = titleWords(text);
  const joined = ` ${words.join(' ')} `;
  // the role counts when one title holds all its words (a line, or a part of one between | • · —), not words strewn
  // over the page: "Software Engineer | React, TypeScript" is no "React Developer"
  const lines = String(text || '').split('\n').flatMap((l) => l.split(/\s*[|•·—–]\s*/))
    .filter((l) => l.trim().split(/\s+/).length <= 8 && !/[.!?]\s*$/.test(l)) // titles, not sentences
    .map((l) => new Set(titleWords(l)));
  let total = 0;
  let got = 0;
  const found = [];
  const missing = [];
  const foundKeys = new Set();
  for (const k of keywords) {
    const has = k.kind === 'skill' ? skills.has(k.key)
      : k.kind === 'title' ? lines.some((l) => k.words.every((w) => l.has(w)))
        : joined.includes(` ${k.words.join(' ')} `);
    total += k.weight;
    if (has) { got += k.weight; found.push(k); foundKeys.add(k.key); } else missing.push(k);
  }
  const order = (a, b) => b.weight - a.weight;
  return {
    score: total ? Math.round((100 * got) / total) : null,
    found: found.sort(order).map((k) => k.label),
    missing: missing.sort(order).map((k) => k.label),
    foundKeys,
  };
}

// a short fingerprint of what the score was worked out from (redone when the description or a resume changes)
function sigOf(...parts) {
  let h = 0x811c9dc5;
  for (const p of parts) {
    const s = String(p ?? '');
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    h = Math.imul(h ^ 0x1f, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

const inputs = (profile, match) => ({
  description: String(match.description || match.job?.description || ''),
  original: String(profile?.resumeText || ''),
  tailored: String(match.resume?.text || ''),
  extra: Array.isArray(match.tailored?.keywords) ? match.tailored.keywords : [],
});

/**
 * A job's ATS match: { v, sig, before, after, found, missing, gained, keywords, at } or null (no resume or nothing to
 * look for). before = the profile's resume, after = the tailored resume (null until there is one); found / missing
 * from the tailored resume when there is one; gained = keywords the tailoring added.
 */
export function atsFor(profile, match) {
  const { description, original, tailored, extra } = inputs(profile, match);
  if (!original.trim() && !tailored.trim()) return null;
  const have = new Set(detectSkills(original).map((s) => s.name));
  const keywords = atsKeywords(match.job || {}, description, { have, extra });
  if (!keywords.length) return null;
  const before = original.trim() ? scoreText(keywords, original) : null;
  const after = tailored.trim() ? scoreText(keywords, tailored) : null;
  const last = after || before;
  return {
    v: ATS_V,
    sig: sigOf(ATS_V, description, original, tailored, match.job?.title, extra.join('|'), profile?.yearsExperience),
    before: before?.score ?? null,
    after: after?.score ?? null,
    found: last.found.slice(0, MAX_LIST),
    missing: last.missing.slice(0, MAX_LIST),
    gained: after && before ? keywords.filter((k) => after.foundKeys.has(k.key) && !before.foundKeys.has(k.key)).map((k) => k.label).slice(0, MAX_LIST) : [],
    keywords: keywords.length,
    checks: atsChecks(profile, match.job || {}, description),
    at: new Date().toISOString(),
  };
}

/** The ATS match to save when the stored one is missing or out of date, else undefined (nothing to write). */
export function atsUpdate(profile, match) {
  const { description, original, tailored, extra } = inputs(profile, match);
  const sig = sigOf(ATS_V, description, original, tailored, match.job?.title, extra.join('|'), profile?.yearsExperience);
  if (match.ats && match.ats.v === ATS_V && match.ats.sig === sig) return undefined;
  const ats = atsFor(profile, match);
  return ats || match.ats ? ats : undefined; // nothing before, nothing now: no write
}
