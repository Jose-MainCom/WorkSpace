// Candidate profiles: validation, turning a profile into search options, and building the
// application packet (cover letter + standard answers) for each matched job.

import { buildOptions, UserError, list, parseMoney, REGIONS, WORK_TYPES, DEPTHS } from './options.js';
import { getDb } from './store.js';
import { cleanSchedule } from './schedule.js';
import { cleanTitles } from './titles.js';

export const MAX_PROFILES = () => Number(process.env.MAX_PROFILES_PER_USER || 5);

export const DEFAULT_COVER_LETTER = `Dear {company} hiring team,

I'm excited to apply for the {title} position. {headline}

I have {years} years of experience, including hands-on work with {matched}. {summary}

I'd welcome the chance to talk about how I can help your team. You can reach me at {email}{phoneSuffix}.

Best regards,
{fullName}
{links}`;

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
/** An uploaded file's name without its extension, safe in a download header ('' if nothing is left). */
const fileBase = (v) => String(v ?? '').replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[^\w .()-]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const slug = (t) => String(t || '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

export const MAX_SKILL_NOTES = 30;
/** A profile's skill notes, cleaned (the profile editor sends them back edited). */
export function cleanSkillNotes(list) {
  const out = new Map();
  for (const n of Array.isArray(list) ? list : []) {
    const skill = str(n?.skill, 60);
    const body = String(n?.text ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, 1200);
    if (!skill || !body) continue;
    const y = Number(n?.years);
    out.set(skill.toLowerCase(), { skill, years: n?.years != null && n?.years !== '' && Number.isFinite(y) && y >= 0 && y <= 60 ? Math.round(y * 10) / 10 : null, text: body });
  }
  return [...out.values()].slice(0, MAX_SKILL_NOTES);
}

/**
 * The tailored resume's file name: the name of the resume the person uploaded to the profile ("Jane Doe Resume" ->
 * "Jane Doe Resume.pdf"), else "Jane-Doe-Resume-Acme". `kind` = pdf | docx | txt.
 */
export const EEO_CHOICES = {
  gender: ['male', 'female', 'nonbinary', 'decline'],
  transgender: ['no', 'yes', 'decline'],
  orientation: ['heterosexual', 'gay', 'lesbian', 'bisexual', 'queer', 'asexual', 'decline'],
  hispanic: ['no', 'yes', 'decline'],
  race: ['american-indian', 'asian', 'black', 'pacific', 'white', 'two-or-more', 'mena', 'decline'],
  veteran: ['not', 'protected', 'veteran', 'decline'],
  disability: ['no', 'yes', 'decline'],
};
/** Only known answers are kept; anything else is '' (not answered). */
export function cleanEeo(v = {}) {
  const out = {};
  for (const [k, list] of Object.entries(EEO_CHOICES)) {
    const x = String(v?.[k] || '').toLowerCase().trim();
    if (list.includes(x)) out[k] = x;
  }
  return out;
}
const oneOf = (v, list) => (list.includes(String(v ?? '').trim()) ? String(v ?? '').trim() : '');

export function resumeFileName(profile, match, kind = 'pdf') {
  const base = fileBase(profile?.resumeFileName) || [slug(profile?.fullName), 'Resume', slug(match?.job?.company)].filter(Boolean).join('-');
  return `${base}.${kind}`;
}
/**
 * The cover letter's file name, next to the resume's: "Jane_Doe_Resume" -> "Jane_Doe_Cover_Letter.pdf", else
 * "Jane-Doe-Cover-Letter-Acme.pdf".
 */
export function coverLetterFileName(profile, match, kind = 'pdf') {
  const up = fileBase(profile?.resumeFileName);
  const re = /r[ée]sum[ée]|\bcv\b/i;
  const base = up && re.test(up)
    ? up.replace(re, `Cover${/_/.test(up) ? '_' : /\s/.test(up) ? ' ' : '-'}Letter`)
    : [slug(profile?.fullName), 'Cover-Letter', slug(match?.job?.company)].filter(Boolean).join('-');
  return `${base}.${kind}`;
}
const httpUrl = (v) => {
  const s = str(v, 500);
  if (!s) return '';
  if (!/^https?:\/\/[^\s]+$/i.test(s)) throw new UserError(`Not a web link: ${s.slice(0, 60)}`);
  return s;
};

/**
 * Validate and normalize profile input. `old` is the stored profile when editing.
 * Search fields are checked with the same rules as a normal search.
 */
export function validateProfile(input = {}, old = {}) {
  const v = { ...old, ...input };
  const label = str(v.label, 60);
  if (!label) throw new UserError('Give the profile a name, e.g. "Frontend roles".');
  const fullName = str(v.fullName, 100);
  if (!fullName) throw new UserError('Enter the candidate\'s full name.');
  const email = str(v.email, 200).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) throw new UserError('Enter a valid contact email for the candidate.');

  const skills = list(v.skills).slice(0, 10);
  const titles = cleanTitles(v.titles ?? []);
  const workTypes = list(v.workTypes).map((w) => w.toLowerCase());
  const country = str(v.country || 'us', 3).toLowerCase();
  if (!REGIONS[country]) throw new UserError(`Unknown region "${country}".`);

  // Re-use the search validation (stack size, work types, salary, days, platforms…).
  buildOptions({
    stack: skills, titles, work: workTypes, salaryMin: v.salaryMin, salaryMax: v.salaryMax,
    days: v.days || undefined, exclude: v.exclude, country, platforms: v.platforms,
  });

  const everyHours = Math.min(Math.max(Number(v.auto?.everyHours ?? 6) || 6, 1), 24);
  // new jobs a scheduled run queues: 0 = all it finds (the default since 2026-12-25, user request "show me all job
  // posts"), else 1-500; "Search now" always queues all
  const perRun = v.auto?.maxPerRun;
  const maxPerRun = perRun === undefined || perRun === null || perRun === '' || perRun === 'all' || Number(perRun) === 0 ? 0
    : Math.min(Math.max(Math.round(Number(perRun)) || 0, 1), 500);
  const years = v.yearsExperience === '' || v.yearsExperience == null ? null : Number(v.yearsExperience);
  if (years != null && !(years >= 0 && years <= 60)) throw new UserError('Years of experience must be 0–60.');

  const minFit = v.minFit === '' || v.minFit == null ? 0 : Number(v.minFit);
  if (!(minFit >= 0 && minFit <= 100)) throw new UserError('Minimum fit must be 0–100 %.');

  return {
    label,
    fullName,
    email,
    phone: str(v.phone, 40),
    location: str(v.location, 100),
    headline: str(v.headline, 200),
    summary: str(v.summary, 2000),
    yearsExperience: years,
    links: {
      linkedin: httpUrl(v.links?.linkedin),
      github: httpUrl(v.links?.github),
      portfolio: httpUrl(v.links?.portfolio),
      resume: httpUrl(v.links?.resume),
    },
    resumeText: str(v.resumeText, 20000),
    resumeFileName: fileBase(v.resumeFileName), // the uploaded resume's name: tailored resumes keep it
    skillNotes: cleanSkillNotes(v.skillNotes), // "Experience by skill": answers to "describe your experience with X"
    // what to search for: job titles (a job's title must hold one) and/or skills
    titles,
    skills,
    match: v.match === 'all' ? 'all' : 'any',
    workTypes: workTypes.length ? workTypes : [...WORK_TYPES],
    country,
    salaryMin: v.salaryMin === '' || v.salaryMin == null ? null : parseMoney(v.salaryMin),
    salaryMax: v.salaryMax === '' || v.salaryMax == null ? null : parseMoney(v.salaryMax),
    days: v.days ? Number(v.days) : 7,
    exclude: list(v.exclude).slice(0, 20),
    platforms: list(v.platforms).slice(0, 10),
    // resume fit: every skill the person has (the search uses `skills`; jobs are ranked by how many
    // of the skills they ask for are here) and the lowest fit % worth queueing
    knownSkills: list(v.knownSkills).map((k) => k.slice(0, 40)).slice(0, 60),
    minFit,
    // standard answers for application forms
    answers: {
      workAuthorization: str(v.answers?.workAuthorization, 200),
      needsSponsorship: str(v.answers?.needsSponsorship, 20),
      willingToRelocate: str(v.answers?.willingToRelocate, 20),
      noticePeriod: str(v.answers?.noticePeriod, 100),
      salaryExpectation: str(v.answers?.salaryExpectation, 100),
      heardFrom: str(v.answers?.heardFrom, 100), // "How did you hear about us?" ('' = the site the job was found on)
      acknowledgePolicies: str(v.answers?.acknowledgePolicies, 10), // "Yes" = tick required privacy-notice boxes
      extra: str(v.answers?.extra, 3000),
      // basics application forms ask
      preferredName: str(v.answers?.preferredName, 80),
      pronouns: str(v.answers?.pronouns, 40),
      address: str(v.answers?.address, 200), // street address (city / state / country come from the location)
      postalCode: str(v.answers?.postalCode, 20),
      over18: oneOf(v.answers?.over18, ['', 'Yes', 'No']),
    },
    // voluntary self-identification (US EEO), the person's own answers: filled in only on those questions, never
    // sent to an AI, never learned from forms ('' = left for the person on every form)
    eeo: cleanEeo(v.eeo),
    coverLetter: str(v.coverLetter, 5000) || DEFAULT_COVER_LETTER,
    // auto.depth: how deep scheduled runs search (wide/deep also search Google and use search-API credits;
    // "Search now" is always deep). auto.wide is kept for API clients: wide = depth isn't standard.
    // auto.tailor (auto bid): new matches get their cover letter ('letter') or letter + resume ('all') tailored in the
    // background, at most tailorMax a run. Applying stays a person's job.
    auto: {
      enabled: Boolean(v.auto?.enabled), everyHours, maxPerRun, depth: autoDepth(v.auto), wide: autoDepth(v.auto) !== 'standard',
      // when: every `everyHours`, or (mode 'weekly') on fixed weekdays (0 = Sunday) and times in the zone `tz`
      ...cleanSchedule(v.auto),
      tailor: ['letter', 'all'].includes(v.auto?.tailor) ? v.auto.tailor : 'off',
      tailorMax: Math.min(Math.max(Number(v.auto?.tailorMax ?? 5) || 5, 1), 20),
    },
  };
}

/** Search options for a profile (same shape the search API uses). */
// Older clients only send auto.wide: wide=true lifts a "standard" depth to "wide".
function autoDepth(auto = {}) {
  const d = DEPTHS.includes(auto?.depth) ? auto.depth : 'standard';
  return d === 'standard' && auto?.wide === true ? 'wide' : d;
}

const DEPTH_RANK = { standard: 0, wide: 1, deep: 2 };
/** Search options for a profile. depth / wide: at least this deep (a manual "Search now" asks for deep). */
export function searchOptions(p, { wide = false, depth } = {}) {
  const want = [autoDepth(p.auto), depth, wide ? 'wide' : 'standard'].filter((d) => DEPTHS.includes(d));
  return buildOptions({
    depth: want.reduce((a, b) => (DEPTH_RANK[b] > DEPTH_RANK[a] ? b : a), 'standard'),
    stack: p.skills, titles: p.titles || [], match: p.match, work: p.workTypes, country: p.country,
    salaryMin: p.salaryMin ?? undefined, salaryMax: p.salaryMax ?? undefined,
    days: p.days || undefined, exclude: p.exclude, platforms: p.platforms?.length ? p.platforms : undefined,
    // a profile describes a person, so its matches are always ranked by fit
    fit: true, known: p.knownSkills || [], years: p.yearsExperience ?? undefined, minFit: p.minFit || 0,
  });
}

/** Fill {placeholders} in the cover-letter template for one job. */
export function renderCoverLetter(p, job) {
  const links = [p.links?.linkedin, p.links?.github, p.links?.portfolio].filter(Boolean).join('\n');
  const vars = {
    company: job.company || 'the',
    title: job.title || 'open',
    headline: p.headline || '',
    summary: p.summary || '',
    years: p.yearsExperience ?? 'several',
    matched: (job.matchedSkills?.length ? job.matchedSkills.slice(0, 6) : job.matched?.length ? job.matched : p.skills).join(', '),
    skills: p.skills.join(', '),
    email: p.email,
    phone: p.phone || '',
    phoneSuffix: p.phone ? ` or ${p.phone}` : '',
    fullName: p.fullName,
    location: p.location || '',
    links,
  };
  return (p.coverLetter || DEFAULT_COVER_LETTER)
    .replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** Everything a person needs to fill an application form for this job. */
export function applicationPacket(p, job) {
  return {
    coverLetter: renderCoverLetter(p, job),
    fields: {
      'Full name': p.fullName,
      Email: p.email,
      Phone: p.phone,
      Location: p.location,
      LinkedIn: p.links?.linkedin,
      GitHub: p.links?.github,
      Portfolio: p.links?.portfolio,
      Resume: p.links?.resume,
      'Work authorization': p.answers?.workAuthorization,
      'Needs visa sponsorship': p.answers?.needsSponsorship,
      'Willing to relocate': p.answers?.willingToRelocate,
      'Notice period': p.answers?.noticePeriod,
      'Salary expectation': p.answers?.salaryExpectation,
    },
    extra: p.answers?.extra || '',
  };
}

/** Profiles a user may see: their own (admins see all). */
export function profilesFor(user) {
  const { profiles } = getDb();
  return user.role === 'admin' ? profiles.all() : profiles.filter((p) => p.userId === user.id);
}

export function canAccess(user, profile) {
  return Boolean(profile) && (user.role === 'admin' || profile.userId === user.id);
}
