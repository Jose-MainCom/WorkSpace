// Skill detection for resumes and job posts, reading a resume into a profile, and a
// "fit" score for each job against a candidate's skills and experience.

import { SKILLS, SKILL_INDEX } from './skills-data.js';
import { stripHtml } from './normalize.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const byLength = (a, b) => b.length - a.length; // longest alias wins ("react native" before "react")

// One combined regex per kind, so a text is scanned once for all ~180 skills.
const looseAlias = new Map(); // alias (lower) -> skill
const strictAlias = new Map(); // alias (exact case) -> skill
for (const s of SKILLS) {
  for (const a of s.aliases) if (!looseAlias.has(a)) looseAlias.set(a, s);
  for (const a of s.strict) if (!strictAlias.has(a)) strictAlias.set(a, s);
}
const LOOSE_RE = new RegExp(`(^|[^a-z0-9+#.])(${[...looseAlias.keys()].sort(byLength).map(esc).join('|')})(?=$|[^a-z0-9+#])`, 'gi');
// Strict aliases: exact case, and "Go to"/"Go-to" doesn't count as the Go language.
const STRICT_RE = new RegExp(`(^|[^A-Za-z0-9+#.])(${[...strictAlias.keys()].sort(byLength).map(esc).join('|')})(?=$|[^A-Za-z0-9+#])(?![- ]to\\b)`, 'g');

// Skills that are single letters: only trusted inside a resume's skills section.
const SECTION_ONLY = new Set(['c', 'r']);

/** Count each catalog skill in a text. strict=false skips exact-case words (for long free text). */
function scan(text, { strict = true } = {}) {
  const counts = new Map();
  const add = (s) => counts.set(s.name, (counts.get(s.name) || 0) + 1);
  for (const m of String(text || '').matchAll(LOOSE_RE)) add(looseAlias.get(m[2].toLowerCase()));
  if (strict) for (const m of String(text || '').matchAll(STRICT_RE)) add(strictAlias.get(m[2]));
  return counts;
}

/** "React.js" / "reactjs" / "React" -> "react" (catalog name), unknown -> lower-cased input. */
export function canonicalSkill(raw) {
  const k = String(raw || '').trim().toLowerCase();
  return SKILL_INDEX.get(k)?.name || k;
}

export function skillInfo(name) {
  return SKILLS.find((s) => s.name === name) || { name, display: name, category: 'other' };
}

// ---------------------------------------------------------------- resumes

const HEADINGS = /^(summary|profile|about( me)?|objective|(technical |core |key )?skills( & tools| and tools)?|technologies|tech(nical)? stack|tools|core competencies|competencies|(work |professional )?experience|employment( history)?|work history|projects|education|certifications?|awards|publications|languages|interests|volunteer(ing)?|references)\s*:?\s*$/i;

/** Split resume text into { heading -> text } (text before the first heading is "top"). */
export function sections(text) {
  const out = { top: [] };
  let cur = 'top';
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    const h = line.length <= 40 && line.match(HEADINGS);
    if (h) {
      cur = h[1].toLowerCase().replace(/^(technical|core|key) /, '').replace(/ (&|and) tools$/, '')
        .replace(/^(work |professional )/, '').replace(/^employment( history)?$|^work history$/, 'experience')
        .replace(/^(technologies|tech(nical)? stack|tools|core competencies|competencies)$/, 'skills')
        .replace(/^(profile|about( me)?|objective)$/, 'summary');
      out[cur] ||= [];
      continue;
    }
    (out[cur] ||= []).push(line);
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.join('\n').trim()]));
}

/** Detected skills, most important first: [{ name, display, category, count, inSkillsSection }]. */
export function detectSkills(text) {
  const sec = sections(text);
  const all = scan(text);
  const listed = scan(sec.skills || '');
  // A skills section written as "Languages: Java, C, R" is where single letters are trusted.
  const out = [];
  for (const [name, count] of all) {
    if (SECTION_ONLY.has(name) && !listed.has(name)) continue;
    const s = skillInfo(name);
    out.push({ name, display: s.display, category: s.category, count, inSkillsSection: listed.has(name), weight: count + (listed.has(name) ? 3 : 0) });
  }
  return out.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
}

const YEAR_NOW = () => new Date().getFullYear();

/** Years of experience: an explicit "7+ years" claim, else the span of dated jobs. */
export function yearsOfExperience(text) {
  const sec = sections(text);
  const claim = String((sec.summary || '') + '\n' + (sec.top || '')).match(/(\d{1,2})\+?\s*(?:years|yrs)\b/i);
  if (claim && Number(claim[1]) <= 45) return Number(claim[1]);
  const exp = sec.experience || '';
  if (!exp) return null;
  const now = YEAR_NOW();
  const years = [...exp.matchAll(/\b(19[89]\d|20[0-4]\d)\b/g)].map((m) => Number(m[1])).filter((y) => y <= now);
  if (!years.length) return null;
  const end = /\b(present|current|now|today)\b/i.test(exp) ? now : Math.max(...years);
  return Math.max(0, Math.min(45, end - Math.min(...years)));
}

export function levelFor(years) {
  if (years == null) return null;
  return years < 2 ? 'junior' : years < 5 ? 'mid-level' : years < 8 ? 'senior' : 'staff / principal';
}

/** Everything useful in a resume: skills, experience, contact details, summary. */
export function readResume(text) {
  text = String(text || '').replace(/ /g, ' ').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  const sec = sections(text);
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  const email = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/)?.[0] || '';
  const phone = text.match(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4}\b/)?.[0] || '';
  const url = (re) => {
    const m = text.match(re);
    return m ? (m[0].startsWith('http') ? m[0] : `https://${m[0]}`).replace(/[).,;]+$/, '') : '';
  };
  const linkedin = url(/(?:https?:\/\/)?(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9_-]+\/?/i);
  const github = url(/(?:https?:\/\/)?github\.com\/[A-Za-z0-9_-]+\/?(?![\w/])/i);
  const name = lines.slice(0, 5).find((l) => /^[A-Za-zÀ-ÿ'’.-]+(?: [A-Za-zÀ-ÿ'’.-]+){1,3}$/.test(l) && !HEADINGS.test(l)) || '';
  const location = lines.slice(0, 8).join(' · ').match(/\b([A-Z][a-zA-Z.]+(?: [A-Z][a-zA-Z.]+)*, (?:[A-Z]{2}|[A-Z][a-z]+))\b/)?.[1] || '';
  const summary = (sec.summary || '').split('\n').join(' ').slice(0, 1000);
  const years = yearsOfExperience(text);
  const skills = detectSkills(text);
  return {
    text: text.slice(0, 20000),
    skills,
    topSkills: skills.slice(0, 10).map((s) => s.name),
    years,
    level: levelFor(years),
    contact: { name, email, phone, location, linkedin, github },
    headline: summary.split(/(?<=\.)\s/)[0]?.slice(0, 200) || '',
    summary,
  };
}

// ---------------------------------------------------------------- jobs

/** Skills a job asks for: name -> weight (3 title, 2 tags, 1 description). */
export function jobSkills(job) {
  const w = new Map();
  const put = (counts, weight) => { for (const name of counts.keys()) if ((w.get(name) || 0) < weight) w.set(name, weight); };
  put(scan(stripHtml(job.description || ''), { strict: false }), 1);
  // board categories ("C++-Engineer", "Backend-Developer" on Himalayas) aren't skills the job asks for
  const tags = (job.tags || []).filter((t) => !/^[\w#+./ ]+-(engineers?|developers?|specialists?|architects?|managers?|designers?|analysts?|scientists?|leads?|consultants?|administrators?)$/i.test(String(t)));
  put(scan(tags.join(' , ')), 2);
  put(scan(job.title || ''), 3);
  for (const n of SECTION_ONLY) if (w.get(n) < 3) w.delete(n); // "C"/"R" only from the title
  return w;
}

const SENIOR = /\b(senior|sr\.?)\b/i;
const STAFF = /\b(staff|principal|lead|architect|head of|director)\b/i;
const JUNIOR = /\b(intern|internship|junior|jr\.?|entry[- ]level|graduate|new grad|apprentice)\b/i;

/** Years a job asks for, from "5+ years of experience" or the title level. */
export function requiredYears(job) {
  const m = stripHtml(job.description || '').match(/(\d{1,2})\s*\+?\s*(?:-\s*\d{1,2}\s*)?(?:years|yrs)\b[^.\n]{0,40}?\bexperience/i);
  const fromText = m && Number(m[1]) <= 20 ? Number(m[1]) : null;
  const fromTitle = STAFF.test(job.title) ? 8 : SENIOR.test(job.title) ? 5 : null;
  return Math.max(fromText ?? 0, fromTitle ?? 0) || null;
}

/**
 * How well a job fits a candidate: { fit (0–100), matchedSkills, missingSkills, notes }.
 * candidate: { skills: Set of catalog names, years: number|null }
 */
// "Nice to have" / "bonus" / "a plus" lines, or the lines under such a heading: skills there aren't required
const NICE = /nice[- ]to[- ]haves?|\bbonus\b|\b(is |are |would be )?a (big |huge )?plus\b|\bpreferred\b|\bdesir(ed|able)\b|good[- ]to[- ]have|\bideally\b|\boptional\b|not required|familiarity with|exposure to|extra credit|\bpluses\b/i;
const HEADING = (line) => line.length <= 60 && (/:\s*$/.test(line) || !/[.,;]/.test(line)) && line.split(' ').length <= 8;

/**
 * Description-only skills the candidate doesn't need to show: the ones in "nice to have" lines (or under such a
 * heading), and the alternatives on a line that offers a choice ("React, Angular or Vue") when they have one of them.
 */
export function optionalSkills(description, candidate) {
  const out = new Set();
  let nice = false;
  // the description's own lines (HTML blocks become lines), then its sentences
  const text = String(description || '').replace(/<\s*(br|li|p|h\d|div|tr)\b[^>]*>|<\/\s*(p|li|h\d|div|ul|ol|tr)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&amp;|&#\d+;/g, ' ');
  for (const raw of text.split(/\n+|(?<=[.;!?])\s+(?=[A-Z])/)) {
    const bullet = /^\s*[•*\-–·▪◦●]/.test(raw);
    const line = raw.replace(/^[\s•*\-–·▪◦●]+/, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (!bullet && HEADING(line)) { nice = NICE.test(line); if (nice) continue; }
    const names = [...scan(line, { strict: false }).keys()];
    if (!names.length) continue;
    if (nice || NICE.test(line)) { for (const n of names) out.add(n); continue; }
    if (names.length >= 2 && names.length <= 6 && /\bor\b|\w\s*\/\s*\w|\bany of\b|\bone of\b|\bsimilar\b|\bequivalent\b/i.test(line) && names.some((n) => candidate.skills.has(n))) {
      for (const n of names) out.add(n);
    }
  }
  return out;
}

// How much a posting needs each skill (2026-12-25 user request: "fill in almost all skills the job description needs;
// not the 1-2 that aren't important for the role"): title 6, tags 3, then each description line naming it: 2 in a
// requirements part or a "must / required / strong / N years" line, 1 elsewhere, 0.25 in a nice-to-have line
// (description part ≤ 6). Below MINOR_SKILL (one plain mention, or only nice-to-have) a skill is minor.
export const MINOR_SKILL = 1.5;
const REQ_HEAD = /requirement|qualifications?|must[- ]haves?|what you('ll)? (need|bring)|who you are|you (have|bring|will have|should have)|about you|what we('re| are)? looking for|minimum|basic qualifications|skills|tech(nical)? stack|our stack/i;
const STRONG = /must|required|require[sd]?|strong|proficien|expert|deep|solid|extensive|proven|\d+\+?\s*(years|yrs)/i;
export function skillImportance(job = {}, description = job.description || '') {
  const score = new Map();
  const add = (name, n) => score.set(name, (score.get(name) || 0) + n);
  const desc = new Map();
  const plain = new Set(); // named outside nice-to-have lines
  let part = '';
  const text = String(description || '').replace(/<\s*(br|li|p|h\d|div|tr)\b[^>]*>|<\/\s*(p|li|h\d|div|ul|ol|tr)\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ').replace(/&nbsp;|&amp;|&#\d+;/g, ' ');
  for (const raw of text.split(/\n+|(?<=[.;!?])\s+(?=[A-Z])/)) {
    const bullet = /^\s*[•*\-–·▪◦●]/.test(raw);
    const line = raw.replace(/^[\s•*\-–·▪◦●]+/, '').replace(/\s+/g, ' ').trim();
    if (!line) continue;
    if (!bullet && HEADING(line)) { part = NICE.test(line) ? 'nice' : REQ_HEAD.test(line) ? 'req' : 'other'; if (!scan(line, { strict: false }).size) continue; }
    const w = part === 'nice' || NICE.test(line) ? 0.25 : part === 'req' || STRONG.test(line) ? 2 : 1;
    for (const name of scan(line, { strict: false }).keys()) { desc.set(name, (desc.get(name) || 0) + w); if (w > 0.25) plain.add(name); }
  }
  for (const [name, n] of desc) add(name, Math.min(n, 6));
  // tags are often the description's skills read again: one the description names only as nice-to-have stays minor
  for (const [name, w] of jobSkills({ ...job, description: '' })) add(name, w === 3 ? 6 : w === 2 && (plain.has(name) || !desc.has(name)) ? 3 : 0);
  return score;
}

// a skill name, not a sentence ("OAuth, OpenID Connect, or JWT" -> its parts; "10+ years of experience", "Hiring and
// leading technical teams", "Monitoring tools" aren't skills)
const NOT_SKILL_WORD = /^(experience|experienced|years?|ability|abilities|knowledge|understanding|familiarity|exposure|background|skills?|leading|leadership|working|owning|ownership|hands-on|strong|excellent|proven|communication|management|workflows?|tools?|practices|domain|economics|plus|etc|and|with|of|in|for|the|a|an|to|such|as|or|similar|other|including|related|based|data|systems?|platforms?|frameworks?|concepts?|principles?|methodolog(y|ies)|environments?)$/i;
export function skillTerms(raw) {
  const out = [];
  // "SaaS post-sales economics (renewals, churn, GRR, NDR)": the brackets explain a phrase that isn't a skill
  let s = String(raw || '');
  const lead = s.split('(')[0];
  if (s.includes('(') && lead.trim() && !skillTerms(lead).length) s = lead;
  const pieces = s.split(/\s*(?:,|;|\band\/or\b|\bor\b|\band\b|\(|\)|\s\/\s)\s*/i).filter((x) => x.trim());
  for (const piece of pieces) {
    const t = piece.replace(/^(e\.g\.|such as|like|including)\s+/i, '').replace(/[.:]+$/, '').trim();
    if (!t) continue;
    if (SKILL_INDEX.get(t.toLowerCase())) { out.push(skillInfo(canonicalSkill(t)).display); continue; }
    const words = t.split(/\s+/);
    if (t.length > 32 || words.length > 3 || /\d+\+?\s*(years?|yrs)/i.test(t)) continue;
    if (words.some((w) => NOT_SKILL_WORD.test(w))) continue;
    // one ordinary word split out of a sentence ("Hiring" from "Hiring and leading teams") isn't a product name
    if (pieces.length > 1 && words.length === 1 && /^[A-Z][a-z]+$/.test(t)) continue;
    // a product / technology name: each word capitalised or tech-like (PySpark, Azure Databricks, Unity Catalog, C#)
    if (words.every((w) => /^[A-Z0-9]/.test(w) || /[A-Z0-9.#+]/.test(w.slice(1)))) out.push(t);
  }
  return [...new Set(out)];
}

export function jobFit(job, candidate) {
  const wanted = jobSkills(job);
  const optional = optionalSkills(job.description, candidate);
  let total = 0;
  let got = 0;
  const matched = [];
  const missing = [];
  for (const [name, w] of wanted) {
    const has = candidate.skills.has(name);
    if (!has && w === 1 && optional.has(name)) continue; // a "nice to have", or another choice of one they have
    total += w;
    if (has) { got += w; matched.push([name, w]); } else missing.push([name, w]);
  }
  let coverage = total ? got / total : (job.matched?.length ? 0.5 : 0);
  // A job naming one of your top skills in its title is a strong signal.
  if (job.title && [...wanted].some(([n, w]) => w === 3 && candidate.skills.has(n))) coverage = Math.min(1, coverage + 0.1);

  let factor = 1;
  const notes = [];
  const years = candidate.years;
  if (years != null) {
    const req = requiredYears(job);
    if (req && years < req) {
      factor *= req - years >= 3 ? 0.6 : 0.85;
      notes.push(`asks for ${req}+ years`);
    }
    if (JUNIOR.test(job.title || '') && years >= 5) {
      factor *= 0.75;
      notes.push('junior-level role');
    }
  }
  const order = (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]);
  return {
    fit: Math.round(100 * coverage * factor),
    matchedSkills: matched.sort(order).map(([n]) => skillInfo(n).display),
    missingSkills: missing.sort(order).slice(0, 6).map(([n]) => skillInfo(n).display),
    notes,
  };
}

/** Candidate for jobFit from search options. */
export function candidateFrom({ stack = [], knownSkills = [], years = null }) {
  return { skills: new Set([...stack, ...knownSkills].map(canonicalSkill)), years };
}
