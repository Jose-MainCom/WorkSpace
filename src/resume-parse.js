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
const CONTINUED = /\s*[([]?\b(?:continued|cont'?d|cont\.)[)\]]?\s*/i;
// a line that ends mid-sentence: the next line continues it
const WRAPPED = /(?:[,;:/&+–-]|\b(?:and|or|of|to|with|for|the|a|an|in|on|at|by|from|using|via|across|into))$/i;
const TITLE_WORD = /\b(engineer|developer|programmer|architect|lead|manager|director|head of|cto|vp|consultant|analyst|scientist|designer|intern|specialist|administrator|sre|founder|co-founder|owner|contractor|freelancer?)s?\b/i;
/** A job's header line (title, company, dates, place), not a sentence. */
function isHeaderLine(line) {
  const sentence = /[;!?]$/.test(line) || (/\.$/.test(line) && !/\b(inc|co|corp|ltd|llc|plc|gmbh|jr|sr|st|univ|dept)\.$/i.test(line));
  if (line.length > 110 || sentence) return false;
  if (RANGE.test(line) && line.length <= 80) return true; // "Jan 2020 – Present | Austin, TX"
  if (isLocation(line)) return true; // "Austin, TX" on its own line
  if (CONTINUED.test(line) && line.length <= 110) return true;
  // a title word, and it doesn't read like a sentence ("Mentored 3 junior engineers…", "Led the …")
  if (TITLE_WORD.test(line) && line.length <= 90 && !/^[A-Z][a-z]+(ed|ing)\b|^(led|built|own|owns|work|works|help|helped)\b/i.test(line)) return true;
  return /\s[|@]\s/.test(line) && line.length <= 90;
}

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

const MODE = /\s*[([](remote|hybrid|on-?site)[)\]]\s*/i;
function toJob(lines, bullets) {
  const { dates, pieces } = headerParts(lines);
  let location = '';
  const rest = [];
  for (const p of pieces) {
    if (!location && isLocation(p)) location = p;
    else rest.push(p);
  }
  const ti = rest.findIndex(titleish);
  let title = ti >= 0 ? rest[ti] : rest[0] || '';
  const company = rest.filter((_, i) => i !== (ti >= 0 ? ti : 0)).join(', ');
  // "Senior Engineer (Remote)": the way of working goes with the place ("Austin, TX (Remote)")
  const mode = title.match(MODE);
  if (mode && clean(title.replace(MODE, ' '))) {
    title = clean(title.replace(MODE, ' '));
    const m = mode[1][0].toUpperCase() + mode[1].slice(1).toLowerCase();
    if (!new RegExp(m, 'i').test(location)) location = location ? `${location} (${m})` : m;
  }
  return { title, company, location, dates, bullets };
}

// a line that is only dates and / or a place ("09/2023 – present", "Scottsdale, AZ")
const metaOnly = (line) => {
  const rest = clean(line.replace(RANGE, ' ').replace(/\(\s*\)/g, ' '));
  return !rest || isLocation(rest);
};

/** The Experience section -> [{ title, company, location, dates, bullets }] (empty when it can't be read). */
export function parseExperience(text) {
  const jobs = [];
  let head = [];
  let bullets = null;
  let stray = 0;
  const flush = () => {
    if (head.length) {
      // "Software Engineer | Acme (continued)" after a page break: more bullets of a job already read
      const cont = head.some((l) => CONTINUED.test(l));
      const job = toJob(head.map((l) => l.replace(CONTINUED, ' ')), bullets || []);
      const same = cont && jobs.findLast((j) => j.title === job.title && (!job.company || j.company === job.company));
      if (same) same.bullets.push(...job.bullets);
      else jobs.push(job);
    }
    head = [];
    bullets = null;
  };
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  // a bullet's text, with its last comma kept (it says the next line goes on with it); tidied at the end
  const item = (line) => line.replace(BULLET, '').replace(/\s+/g, ' ').trim();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (BULLET.test(line)) {
      if (!head.length && !jobs.length) head = ['']; // bullets before any header: an untitled job
      else if (!head.length) { jobs.at(-1).bullets.push(item(line)); continue; }
      (bullets ||= []).push(item(line));
      continue;
    }
    if (isHeaderLine(line)) {
      // two-column PDFs: the dates and place come after a job's first bullets, and more bullets follow them. They
      // belong to the job above when its header has none and the next line that isn't dates / place is a bullet.
      if (bullets?.length && metaOnly(line) && head.some((l) => !metaOnly(l))) {
        const hasDates = head.some((l) => RANGE.test(l));
        const fits = RANGE.test(line) ? !hasDates : !head.some((l) => metaOnly(l) && !RANGE.test(l) && clean(l));
        let j = i + 1;
        while (j < lines.length && isHeaderLine(lines[j]) && metaOnly(lines[j])) j++;
        const next = lines[j];
        if (fits && (next === undefined || BULLET.test(next) || !isHeaderLine(next))) { head.push(line); continue; }
      }
      if (bullets?.length) flush();
      head.push(line);
      continue;
    }
    // a sentence: a bullet written without a mark (PDF text often loses them), or the rest of a wrapped one
    if (bullets?.length) {
      const last = bullets.length - 1;
      if (/^[a-z(&]/.test(line) || WRAPPED.test(bullets[last])) bullets[last] = `${bullets[last]} ${line}`;
      else bullets.push(item(line));
    } else if (head.length) {
      (bullets ||= []).push(item(line));
    } else if (jobs.length) {
      const b = jobs.at(-1).bullets;
      if (b.length && (/^[a-z(&]/.test(line) || WRAPPED.test(b.at(-1)))) b[b.length - 1] = `${b.at(-1)} ${line}`;
      else b.push(item(line));
    } else {
      stray += 1; // a sentence before any job: this layout can't be read job by job
    }
  }
  flush();
  if (stray) return [];
  const good = jobs.filter((j) => (j.title || j.company) && (j.bullets.length || j.dates));
  return good.length && good.length >= jobs.length / 2 ? good.map((j) => ({ ...j, bullets: j.bullets.map(clean).filter(Boolean) })) : [];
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

/**
 * The Skills section's own groups, as the resume writes them -> [{ group, items }] (empty when it has none):
 *   Languages: Python, TypeScript          or     Backend & APIs
 *   Frontend: React, Next.js                      FastAPI, Flask, REST APIs, API Integration, Redis, AI
 *                                                 Inference Services            <- wrapped: same list
 */
export function parseSkillGroups(text) {
  // a line's last comma is kept: the list goes on on the next line
  const lines = String(text || '').split(/\r?\n/).map((l) => l.replace(BULLET, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const groups = [];
  let cur = null;
  let lastItems = false; // the line before was a list of skills
  const isHeading = (l) => l.length <= 40 && !/,/.test(l) && !/[.;!?]$/.test(l) && l.split(' ').length <= 5;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const colon = line.match(/^([^:,]{2,40}):\s*(.+)$/);
    if (colon) {
      cur = { group: clean(colon[1]), raw: colon[2] };
      groups.push(cur);
      lastItems = true;
      continue;
    }
    // a heading: short, no commas, and a list of skills comes next
    if (isHeading(line) && /,/.test(lines[i + 1] || '')) {
      cur = { group: clean(line), raw: '' };
      groups.push(cur);
      lastItems = false;
      continue;
    }
    if (cur && (lastItems || /,/.test(line))) {
      cur.raw = cur.raw ? `${cur.raw} ${line}` : line; // the list goes on (wrapped)
      lastItems = true;
      continue;
    }
    if (cur && !cur.raw) { cur.raw = line; lastItems = true; } // a group with one skill
  }
  const out = groups.map((g) => ({ group: g.group, items: [...new Set(g.raw.split(/\s*[,;•·|]\s*/).map(clean).filter((x) => x && x.length <= 60))] }))
    .filter((g) => g.items.length);
  return out.length >= 2 ? out : [];
}

const SKILLS_HEAD = /^(?:technical |core |key )?(?:skills|skill set|technologies|tech(?:nical)? stack|core competencies|competencies)(?: (?:&|and) tools)?:?$/i;
const OTHER_HEAD = /^(?:(?:work |professional )?experience|employment(?: history)?|work history|education|projects?|certifications?|awards?|publications?|summary|profile|about(?: me)?|objective|volunteer(?:ing)?|interests|references|honors)\b.{0,25}$/i;
/**
 * The Skills section's lines, with group headings that read like section headings ("Languages", "Tools") kept in it:
 * up to the next real section (Experience, Education, Projects…).
 */
export function skillsBlock(text) {
  const lines = String(text || '').split(/\r?\n/);
  const at = lines.findIndex((l) => SKILLS_HEAD.test(l.trim()));
  if (at < 0) return '';
  const out = [];
  for (const raw of lines.slice(at + 1)) {
    const l = raw.trim();
    if (l.length <= 40 && OTHER_HEAD.test(l)) break;
    out.push(raw);
  }
  return out.join('\n');
}

/** The group of `groups` a skill of catalog group `name` ("Languages", "AI / ML", …) belongs in, or null. */
export function matchingGroup(groups, name) {
  const stem = (s) => String(s).toLowerCase().split(/[^a-z]+/).filter(Boolean)[0]?.replace(/s$/, '') || '';
  const want = stem(name);
  if (!want) return null;
  const words = (g) => String(g.group).toLowerCase().split(/[^a-z]+/).filter(Boolean).map((w) => w.replace(/s$/, ''));
  return groups.find((g) => stem(g.group) === want) || groups.find((g) => words(g).includes(want))
    || (want === 'ai' && groups.find((g) => /machine learning|\bml\b/i.test(g.group))) || null;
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
