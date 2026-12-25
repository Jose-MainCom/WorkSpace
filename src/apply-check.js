// "Before you apply": what a queued job asks for that the candidate should check, study or be ready to explain,
// read from its description and compared with the profile. Used by ⚡ Auto apply (Review & apply), which prepares
// each job (full description, tailored letter and resume) and then shows this check.
//
// Nothing is ever submitted: job sites (LinkedIn, Indeed, ZipRecruiter…) forbid automated applications and
// company forms use CAPTCHAs, so every job ends with the person clicking Apply on the site. `how` says where.
//
//   level    ready   = nothing to decide first (only notes such as skills added to the tailored resume)
//            review  = restrictions or gaps to look at first (warnings)
//            blocked = can't be prepared yet (no description, no resume, tailoring failed): fix it first
//   blockers [{ kind, text }]   warnings [{ kind, text, confirmed? }]   study: skills the job asks for that the profile lacks
//   confirmed: the person said a warning is fine for them (Auto apply → Check first → Confirm; `match.confirmed`
//            { kind: when }): it stays listed, marked confirmed, and no longer holds the job in "check first".
//            Blockers can't be confirmed.

import { requiredYears, skillInfo, canonicalSkill, skillTerms } from './skills.js';
import { platformOf } from './normalize.js';
import { missingSkillsOf, skillGapAt } from './tailor.js';

const SITE_HOW = {
  linkedin: 'Apply on LinkedIn while signed in (Easy Apply, or it sends you to the company site). LinkedIn forbids automated applying.',
  indeed: 'Apply with your Indeed account (Indeed Apply) or on the company site. Indeed blocks bots with CAPTCHAs.',
  ziprecruiter: 'Apply with your ZipRecruiter account (1-Click Apply uses the profile and resume saved there).',
  glassdoor: 'Apply with your Glassdoor account or on the company site.',
  dice: 'Apply with your Dice account.',
  jobright: 'Open it in Jobright, then apply on the company site.',
  greenhouse: 'Company form (Greenhouse): upload the tailored resume, paste the letter and answer their questions.',
  lever: 'Company form (Lever): upload the tailored resume, paste the letter and answer their questions.',
  ashby: 'Company form (Ashby): upload the tailored resume and answer their questions.',
  workable: 'Company form (Workable): upload the tailored resume and answer their questions.',
  smartrecruiters: 'Company form (SmartRecruiters): it may ask you to create an account.',
  recruitee: 'Company form (Recruitee): upload the tailored resume and answer their questions.',
};
const DEFAULT_HOW = 'Apply on the job site. It may ask you to create an account or solve a CAPTCHA.';

const STATE = /,\s*([A-Z]{2})\b/;
const RULES = [
  { kind: 'clearance', re: /\b(security clearance|secret clearance|top secret|TS\/SCI|public trust|polygraph|clearance (?:is )?required|active clearance)\b/i,
    text: 'Asks for a security clearance. Only apply if you hold one (or the posting says it can be obtained).' },
  { kind: 'citizenship', re: /\b(U\.?S\.? citizens? (?:only|required)|must be a U\.?S\.? citizen|U\.?S\.? citizenship (?:is )?required|requires? U\.?S\.? citizenship|green card holders?|US persons? only)\b/i,
    text: 'Limited to US citizens (or green-card holders). Check you qualify before applying.' },
  { kind: 'sponsorship', re: /\b((?:not|unable to|cannot|can't|won't|will not|do not|does not)\s+(?:currently\s+)?(?:provide|offer|support|sponsor)\s*(?:visa\s+|employment\s+|h-?1b\s+)?(?:sponsorship|sponsor)|(?:not|unable to|cannot|can't|won't|will not|do not|does not)\s+(?:currently\s+)?sponsor\b|no (?:visa )?sponsorship|without (?:the need for )?(?:visa )?sponsorship)\b/i,
    text: 'No visa sponsorship. If you need a visa, this job is likely closed to you.' },
  { kind: 'degree', re: /\b((?:bachelor'?s|master'?s|ph\.?d\.?|b\.s\.|m\.s\.|BS in|MS in)\s*(?:degree)?[^.\n]{0,60}?\b(?:required|is required|must)|requires? (?:a |an )?(?:bachelor|master|ph\.?d)|degree (?:is )?required)\b/i,
    text: 'Asks for a degree. If yours differs, be ready to show equivalent experience.' },
  { kind: 'certification', re: /\b((?:AWS|Azure|GCP|Google Cloud) Certified[^.,;\n]{0,40}|CISSP|CISM|Security\+|PMP|CKA|CKAD|CCNA|CCNP|ITIL|Scrum Master certification|certification (?:is )?required)\b/i,
    text: (m) => `Mentions a certification (${m[1].trim()}). Study for it or explain equivalent experience.` },
  { kind: 'travel', re: /\b(?:travel (?:up to )?(\d{1,2})\s?%|(\d{1,2})\s?% travel|extensive travel|frequent travel)/i,
    text: (m) => `Involves travel${m[1] || m[2] ? ` (${m[1] || m[2]}%)` : ''}.` },
  { kind: 'language', re: /\b(?:fluent|fluency|proficien(?:t|cy)|native|bilingual)\b[^.\n]{0,30}\b(Spanish|German|French|Portuguese|Japanese|Mandarin|Chinese|Korean|Italian|Dutch|Arabic|Hindi|Polish|Russian)\b/i,
    text: (m) => `Asks for ${m[1]}.` },
  { kind: 'shift', re: /\b(on-?call rotation|night shifts?|weekend (?:work|shifts?)|24\/7 (?:support|on-?call))\b/i,
    text: (m) => `Mentions ${m[1].toLowerCase()}.` },
  { kind: 'drug', re: /\b(drug (?:screen|test)|background check)\b/i, text: 'Mentions a background check or drug screen.' },
];

const money = (n) => `$${Math.round(n / 1000)}k`;

/** Warnings that leave a job "ready" (shown on it, but nothing to decide first). public/dashboard.js SOFT: the same. */
export const SOFT_WARNINGS = new Set(['skills', 'shortdesc']);

/** The level from blockers and the warnings still to confirm. */
const levelOf = (blockers, warnings) => (blockers.length ? 'blocked'
  : warnings.some((w) => !SOFT_WARNINGS.has(w.kind) && !w.confirmed) ? 'review' : 'ready');

/** A check with the person's confirmations (`match.confirmed`) applied: confirmed warnings marked, level again. */
export function withConfirmed(check, confirmed = {}) {
  if (!check) return check;
  const ok = confirmed || {};
  const warnings = (check.warnings || []).map(({ confirmed: _, ...w }) => (ok[w.kind] ? { ...w, confirmed: true } : w));
  return { ...check, warnings, level: levelOf(check.blockers || [], warnings) };
}

/** The check for one queued job: { level, blockers, warnings, study, how, at }. */
export function applyCheck(profile, match) {
  const job = match.job || {};
  const description = String(match.description || '');
  const blockers = [];
  const warnings = [];
  const add = (list, kind, text) => { if (!list.some((x) => x.kind === kind)) list.push({ kind, text }); };

  // under 300 characters = a Google result's snippet or a listing's excerpt, not the posting
  if (description.length < 300 && match.descFrom && description.length >= 40) {
    // the whole posting, found on the company's board or Google for Jobs: just short
    add(warnings, 'shortdesc', `The posting found on ${match.descFrom} is short (${description.length} characters): check the job page for requirements it doesn't mention.`);
  } else if (description.length < 300) {
    add(blockers, 'description', `No full description yet. ${match.descWhy || 'Open the job, copy its description and paste it in ✨ Tailor.'} Then the letter and resume fit the job and its requirements can be checked.`);
  }
  if (!String(profile.resumeText || '').trim()) add(blockers, 'resume', 'The profile has no resume text: upload it in Profiles & resume (Fill from resume), then save.');
  // (a failure only because the description was missing is already said above)
  if (match.tailorError && !(blockers.length && /description/i.test(match.tailorError))) add(blockers, 'tailor', `Tailoring failed: ${match.tailorError}`);

  // skills, years, work type, place, pay
  // more missing than the tailored resume could take (and 4+): a skill gap (needs you: decide whether to apply); fewer:
  // added to the tailored resume (Settings → Tailor: how many, `resume.addLimit`)
  const gapAt = skillGapAt(match.resume?.addLimit);
  // against the profile as it is now; "almost all" works with skill names (an AI's sentences reduced: skillTerms)
  const raw = missingSkillsOf(match, profile);
  const study = match.resume?.addMost ? [...new Set([...raw.flatMap(skillTerms), ...(match.resume?.added || [])])].filter((s) => raw.some((r) => r.includes(s)) || (match.resume?.added || []).includes(s)) : raw;
  const added = (match.resume?.added || []).filter((s) => study.includes(s));
  // a gap = 4+ missing technologies; an AI's longer list of domain words ("scheduling", "accounting") only when the
  // job also fits badly
  const tech = study.filter((s) => skillInfo(canonicalSkill(s)).category !== 'other');
  // "almost all" (Settings → Tailor): the resume took all but the 2 least asked-for, so only what is still left counts
  const leftTech = match.resume?.addMost ? tech.filter((s) => !added.includes(s)) : tech;
  const left = match.resume?.addMost ? study.filter((s) => !added.includes(s)) : study;
  if (leftTech.length >= gapAt || (left.length >= gapAt && (job.fit ?? 100) < 50)) {
    add(blockers, 'skillgap', `Skill gap: the job asks for ${study.length} skills your resume doesn't show (${study.join(', ')}). Apply only if you can cover them; nothing was added to the resume.`);
  } else if (added.length) {
    add(warnings, 'skills', `Added to your tailored resume: ${added.join(', ')} (the job asks for ${added.length === 1 ? 'it' : 'them'}). Study ${added.length === 1 ? 'it' : 'them'} before you apply and be ready to talk about ${added.length === 1 ? 'it' : 'them'}.${study.length > added.length ? ` Also asks for: ${study.filter((s) => !added.includes(s)).join(', ')}.` : ''}`);
  } else if (study.length) add(warnings, 'skills', `Asks for skills the profile doesn't show: ${study.join(', ')}. Study them, or say how you'd pick them up.`);
  const years = requiredYears({ title: job.title || '', description });
  if (years && profile.yearsExperience != null && years > profile.yearsExperience) {
    add(warnings, 'years', `Asks for about ${years}+ years of experience; the profile has ${profile.yearsExperience}. Lead with your strongest, most relevant work.`);
  }
  if (job.workType && profile.workTypes?.length && !profile.workTypes.includes(job.workType)) {
    add(warnings, 'worktype', `It's ${job.workType}, which the profile doesn't look for (${profile.workTypes.join(', ')}).`);
  }
  if (['onsite', 'hybrid'].includes(job.workType)) {
    const theirs = String(job.location || '').match(STATE)?.[1];
    const mine = String(profile.location || '').match(STATE)?.[1];
    if (theirs && mine && theirs !== mine) add(warnings, 'location', `${job.workType === 'hybrid' ? 'Hybrid' : 'On-site'} in ${job.location}; the profile is in ${profile.location}. Be ready to relocate or commute.`);
  }
  if (profile.salaryMin && job.salaryMax && job.salaryMax < profile.salaryMin) {
    add(warnings, 'salary', `Pays up to ${money(job.salaryMax)}, below the profile's ${money(profile.salaryMin)}.`);
  }
  for (const r of RULES) {
    const m = description.match(r.re);
    if (m) add(warnings, r.kind, typeof r.text === 'function' ? r.text(m) : r.text);
  }

  // the application form's required questions nobody can answer yet (form-preflight.js): answered once, remembered
  const gaps = Array.isArray(match.formGaps) ? match.formGaps : [];
  if (gaps.length) {
    const q = (g) => `"${g.label.length > 70 ? `${g.label.slice(0, 68)}…` : g.label}"`;
    const open = gaps.filter((g) => g.why === 'open');
    const consent = gaps.filter((g) => g.why === 'consent');
    const other = gaps.filter((g) => g.why === 'personal' || g.why === 'file');
    add(warnings, 'questions', [
      open.length && `The application form asks ${open.length === 1 ? 'a required question' : `${open.length} required questions`} with no answer yet: ${open.slice(0, 3).map(q).join(', ')}${open.length > 3 ? '…' : ''}. Answer ${open.length === 1 ? 'it' : 'them'} once (✍ Answer): ${open.length === 1 ? 'it\'s' : 'they\'re'} remembered for every form that asks.`,
      consent.length && `A required privacy-notice box (${consent.slice(0, 2).map(q).join(', ')}): tick it in the form, or let the extension tick such boxes (Profiles & resume → Standard answers).`,
      other.length && `Left for you in the form: ${other.slice(0, 3).map(q).join(', ')}.`,
    ].filter(Boolean).join(' '));
  }

  const platform = job.platform || platformOf(job.url || '');
  // notes that don't hold a job back (skills added to the tailored resume, a short posting found) still count as
  // ready: 🤖 automatic applying sends those too; so do warnings the person confirmed for this job
  return withConfirmed({
    level: levelOf(blockers, warnings),
    blockers, warnings, study,
    how: job.companyUrl
      ? `Best: apply on the company's own site (Company site ↗), where the autofill extension fills the form. ${SITE_HOW[platform] || DEFAULT_HOW}`
      : SITE_HOW[platform] || DEFAULT_HOW,
    at: new Date().toISOString(),
  }, match.confirmed);
}
