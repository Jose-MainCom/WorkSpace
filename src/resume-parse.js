// Resume text -> the structured parts of a resume (experience, education, skill groups), for the built-in rules'
// tailored resume. Heuristics for the common layouts:
//   Senior Software Engineer, Birch Payments (2021 – present)        Senior Software Engineer | Birch | Austin, TX
//   Birch Payments — Austin, TX                Jan 2021 – Present    Senior Software Engineer
//   • Built …                                                          - Built …
// Nothing is invented: every word comes from the resume.

import { skillInfo, canonicalSkill } from './skills.js';

const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const DATE = `(?:${MONTH}\\s+\\d{4}|\\d{1,2}/\\d{4}|(?:19|20)\\d{2})`;
const RANGE = new RegExp(`${DATE}\\s*(?:[-–—]|to)\\s*(?:${DATE}|present|current|now|today)|${DATE}`, 'i');
const BULLET = /^\s*(?:[•·▪◦●○■□➢►▶✓✔*]|[-–—](?=\s))\s*/;
const TITLE_WORDS = /\b(engineer|developer|programmer|architect|lead|manager|director|head|cto|vp|consultant|analyst|scientist|designer|intern|specialist|administrator|devops|sre|founder|owner|principal|staff|tech(nical)? lead|contractor|freelance)/i;
const DEGREE_WORDS = /\b(bachelor|master|ph\.?\s?d|doctor|associate|diploma|degree|b\.?\s?s\.?c?|m\.?\s?s\.?c?|b\.?\s?a\.?|m\.?\s?a\.?|m\.?b\.?a|b\.?\s?eng|m\.?\s?eng|b\.?\s?tech|m\.?\s?tech|certificate)\b/i;
const SCHOOL_WORDS = /\b(university|college|institute|school|academy|polytechnic|universidad|université)\b/i;
const CITY_ST = /^[A-Z][a-zA-Z.'-]+(?: [A-Z][a-zA-Z.'-]+){0,2},\s*[A-Z]{2}$/; // Austin, TX
const CITY_COUNTRY = /^[A-Z][a-zA-Z.'-]+(?: [A-Z][a-zA-Z.'-]+)?,\s*[A-Z][a-z]+(?: [A-Z][a-z]+)?$/; // Toronto, Canada
const isLocation = (p) => /^(remote|hybrid|on-?site)( \(.*\))?$/i.test(p) || CITY_ST.test(p) || (CITY_COUNTRY.test(p) && !titleish(p) && !SCHOOL_WORDS.test(p));

const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(/^[\s,|·•—–-]+|[\s,|·•—–-]+$/g, '').trim();
const titleish = (s) => TITLE_WORDS.test(s);

/** "May 2021 - present" -> "May 2021 – Present" */
export function tidyDates(s) {
  return clean(s).replace(/\s*(?:[-–—]|to)\s*/i, ' – ')
    .replace(/\b(present|current|now|today)\b/i, 'Present')
    .replace(new RegExp(`\\b(${MONTH})`, 'gi'), (m) => m[0].toUpperCase() + m.slice(1).toLowerCase());
}

/** Split a header ("Title, Company (dates)") into its pieces. */
function headerParts(lines) {
  let dates = '';
  const pieces = [];
  for (const raw of lines) {
    let line = raw;
    const d = line.match(RANGE);
    if (d && !dates) {
      dates = tidyDates(d[0]);
      line = line.replace(d[0], ' ').replace(/\(\s*\)|\[\s*\]/g, ' ');
    }
    // "Title at Company", "Title — Company | Location", "Title, Company"
    for (const p of line.split(/\s+(?:\||—|–|@|·|•)\s+|\s+-\s+|\s{3,}|\t|\s+at\s+(?=[A-Z])/)) {
      const c = clean(p);
      if (!c) continue;
      if (/,/.test(c) && !isLocation(c)) {
        // "Senior Software Engineer, Birch Payments" — but not "Austin, TX"
        const [a, ...b] = c.split(/,\s*/);
        const rest = b.join(', ');
        if (titleish(a) || titleish(rest)) { pieces.push(clean(a), ...(isLocation(rest) ? [rest] : rest.split(/,\s*(?=[A-Z])/).map(clean))); continue; }
      }
      pieces.push(c);
    }
  }
  return { dates, pieces: pieces.filter(Boolean) };
}

function toJob(lines, bullets) {
  const { dates, pieces } = headerParts(lines);
  let location = '';
  const rest = [];
  for (const p of pieces) {
    if (!location && isLocation(p)) location = p;
    else rest.push(p);
  }
  const ti = rest.findIndex(titleish);
  const title = ti >= 0 ? rest[ti] : rest[0] || '';
  const company = rest.filter((_, i) => i !== (ti >= 0 ? ti : 0)).join(', ');
  return { title, company, location, dates, bullets };
}

/** The Experience section -> [{ title, company, location, dates, bullets }] (empty when it can't be read). */
export function parseExperience(text) {
  const jobs = [];
  let head = [];
  let bullets = null;
  const flush = () => {
    if (head.length) jobs.push(toJob(head, bullets || []));
    head = [];
    bullets = null;
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (BULLET.test(line)) {
      if (!head.length) head = jobs.length ? [] : ['']; // bullets before any header: an untitled job
      (bullets ||= []).push(clean(line.replace(BULLET, '')));
      continue;
    }
    const looksHeader = RANGE.test(line) || (titleish(line) && line.length <= 90) || /\s[|@]\s/.test(line);
    if (bullets?.length) {
      if (looksHeader) { flush(); head.push(line); continue; }
      // a wrapped bullet, or a bullet written without a mark
      const last = bullets.length - 1;
      if (/^[a-z(]/.test(line) || !/[.!?;:]$/.test(bullets[last])) bullets[last] = `${bullets[last]} ${line}`;
      else bullets.push(clean(line));
      continue;
    }
    if (head.length >= 3 || (head.length && RANGE.test(head.join(' ')) && !looksHeader && (line.length > 40 || /[.!]$/.test(line)))) {
      // a sentence under a header: the resume writes bullets without a mark
      (bullets ||= []).push(clean(line));
      continue;
    }
    head.push(line);
  }
  flush();
  const good = jobs.filter((j) => (j.title || j.company) && (j.bullets.length || j.dates));
  return good.length && good.length >= jobs.length / 2 ? good.map((j) => ({ ...j, bullets: j.bullets.filter(Boolean) })) : [];
}

/** The Education section -> [{ degree, school, dates, details }]. */
export function parseEducation(text) {
  const out = [];
  let cur = null;
  for (const raw of String(text || '').split(/\r?\n/)) {
    let line = clean(raw.replace(BULLET, ''));
    if (!line) continue;
    const d = line.match(RANGE);
    const dates = d ? tidyDates(d[0]) : '';
    if (d) line = clean(line.replace(d[0], ' ').replace(/\(\s*\)/g, ' '));
    line = clean(line.replace(/\b[A-Z][a-zA-Z.'-]+(?: [A-Z][a-zA-Z.'-]+){0,2},\s*[A-Z]{2}\b/g, ' ')); // "Austin, TX"
    const pieces = line.split(/\s+(?:\||—|–|·|•)\s+|\s+-\s+|\s{3,}|\t|,\s*/).map(clean).filter(Boolean);
    const si = pieces.findIndex((p) => SCHOOL_WORDS.test(p));
    const school = si >= 0 ? pieces[si] : '';
    // the degree: its pieces before the school ("B.S. Computer Science"), or any piece naming a degree
    const before = si > 0 ? pieces.slice(0, si) : pieces.filter((p) => p !== school);
    const degree = before.some((p) => DEGREE_WORDS.test(p)) ? before.filter((p) => !isLocation(p) && !/^[A-Z]{2}$/.test(p)).join(', ') : '';
    const others = pieces.slice(si + 1).filter((p) => !isLocation(p) && !/^[A-Z]{2}$/.test(p) && !(si < 0 && degree.includes(p)));
    if (degree && cur && !cur.degree && cur.school && !school) { Object.assign(cur, { degree, dates: cur.dates || dates }); continue; }
    if (school && cur && !cur.school && cur.degree && !degree) { Object.assign(cur, { school, dates: cur.dates || dates }); continue; }
    if (degree || school) {
      cur = { degree, school, dates, details: si >= 0 ? others.join(', ') : '' };
      out.push(cur);
    } else if (cur) {
      if (dates && !cur.dates) cur.dates = dates;
      if (pieces.length) cur.details = [cur.details, pieces.filter((p) => !isLocation(p)).join(', ')].filter(Boolean).join('; ');
    }
  }
  return out.filter((e) => e.degree || e.school).slice(0, 6);
}

// Skill groups of a software engineer's resume, in their usual order.
const GROUP_OF = {
  language: 'Languages', frontend: 'Frontend', mobile: 'Mobile', backend: 'Backend', database: 'Databases',
  cloud: 'Cloud & DevOps', devops: 'Cloud & DevOps', data: 'Data', ai: 'AI / ML', testing: 'Testing',
};
const GROUP_ORDER = ['Languages', 'Frontend', 'Backend', 'Mobile', 'Databases', 'Cloud & DevOps', 'Data', 'AI / ML', 'Testing', 'Tools & Practices'];

/** The group a skill goes in: "Languages", "Frontend", … or "Tools & Practices". */
export function skillGroup(skill) {
  return GROUP_OF[skillInfo(canonicalSkill(skill)).category] || 'Tools & Practices';
}

/** Skills -> [{ group, items }] in the usual order; within a group the skills in `first` (the job's) lead. */
export function groupSkills(skills, first = []) {
  const lead = new Set(first.map((s) => s.toLowerCase()));
  const groups = new Map();
  for (const s of skills) {
    const g = skillGroup(s);
    if (!groups.has(g)) groups.set(g, []);
    if (!groups.get(g).some((x) => x.toLowerCase() === s.toLowerCase())) groups.get(g).push(s);
  }
  return GROUP_ORDER.filter((g) => groups.has(g)).map((group) => ({
    group,
    items: groups.get(group).map((s, i) => ({ s, i })).sort((a, b) => Number(lead.has(b.s.toLowerCase())) - Number(lead.has(a.s.toLowerCase())) || a.i - b.i).map((x) => x.s),
  }));
}

/** The bullets that name the job's skills first (the order kept otherwise). */
export function leadWith(bullets, skills) {
  const res = skills.map((s) => new RegExp(`(^|[^\\w])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w])`, 'i'));
  const score = (b) => res.filter((re) => re.test(b)).length;
  return bullets.map((b, i) => ({ b, i, n: score(b) })).sort((a, b) => b.n - a.n || a.i - b.i).map((x) => x.b);
}
