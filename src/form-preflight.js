// Before applying: the application form's own questions, answered in advance, so the extension finds no gaps.
//
// Greenhouse's public job API lists a posting's questions (`?questions=true`: label, required, field type, options),
// so ⚡ Prepare can tell, before any tab opens, which required questions the extension will fill:
//   - its rules (extension/fill.js `keyFor`: name, email, work authorization, "worked here before"…) with the
//     profile's values (apply-lookup.js `autofillData`),
//   - the person's saved answers (`profile.learnedAnswers`, by `normQuestion`),
//   - Job Collector's answers (form-answers.js `answerQuestions`: saved answers also reworded, the resume, the AI
//     service), kept on the match as `formAnswers` (the extension reads them too: no second AI call).
// Required questions left over are `match.formGaps` -> the check's 'questions' warning: the person answers them once
// in Review (POST /api/matches/:id/answers), they become saved answers, and every other job whose form asks the same
// question is checked again. Voluntary self-identification (EEO) questions are never answered for the person.
// Lever / Ashby / Workable: their public APIs don't list a form's questions, so the extension finds those on the page.

import { getJson } from './sources/http.js';
import { autofillData, normQuestion, learnAnswers } from './apply-lookup.js';
import { answerQuestions } from './form-answers.js';
import { autoFormOf } from './tailor.js';
import '../extension/fill.js'; // the extension's field rules (sets globalThis.JCFill; no DOM needed for these)

const { keyFor, POLICY, NOT_POLICY, eeoKeyFor, eeoWants, bestOption } = globalThis.JCFill;

export const FORM_DAYS = 7; // a form's questions are read again after a week
const STANDARD = /^(first_name|last_name|preferred_name|email|phone|resume|resume_text|cover_letter|cover_letter_text)$/;
const YES_NO = new Set(['sponsorship', 'workAuthorization', 'relocate', 'onsite', 'formerEmployee', 'usPerson', 'exportAffected', 'over18']);
const HEARD_FALLBACK = ['job board', 'online job', 'internet', 'website', 'other'];
const MAX_GAPS = 20;

/** Greenhouse's public API address for a posting's questions, from its form URL ('' = not a Greenhouse form). */
export function greenhouseApiUrl(u) {
  let url;
  try { url = new URL(u); } catch { return ''; }
  if (url.protocol !== 'https:' || !/^(boards|job-boards)\.greenhouse\.io$/.test(url.hostname)) return '';
  const m = url.pathname.match(/^\/([\w-]+)\/jobs\/(\d+)\/?$/);
  const [token, id] = m ? [m[1], m[2]] : [url.searchParams.get('for'), url.searchParams.get('token')];
  if (!token || !/^[\w-]+$/.test(token) || !/^\d+$/.test(id || '') || (!m && !/\/embed\/job_app$/.test(url.pathname))) return '';
  return `https://boards-api.greenhouse.io/v1/boards/${token}/jobs/${id}?questions=true`;
}

/** The API's questions: [{ label, kind: text|textarea|select|checkbox|file, options, required, standard }]. */
export function greenhouseQuestions(d) {
  const out = [];
  for (const q of [...(Array.isArray(d?.questions) ? d.questions : []), ...(Array.isArray(d?.location_questions) ? d.location_questions : [])]) {
    const fields = Array.isArray(q?.fields) ? q.fields : [];
    const f = fields.find((x) => x?.type !== 'input_hidden') || fields[0];
    const label = String(q?.label || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!f || !label) continue;
    const kind = { input_file: 'file', textarea: 'textarea', multi_value_single_select: 'select', multi_value_multi_select: 'checkbox' }[f.type] || 'text';
    out.push({
      label, kind, required: Boolean(q.required),
      options: (Array.isArray(f.values) ? f.values : []).map((v) => String(v?.label ?? '').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 60),
      standard: fields.some((x) => STANDARD.test(String(x?.name || ''))),
    });
  }
  return out.slice(0, 80);
}

const pickable = (options, wants, yesNo) => wants.some((w) => {
  const lw = String(w || '').toLowerCase().trim();
  if (!lw) return false;
  return options.some((o) => (yesNo ? new RegExp(`^\\s*${lw}\\b`, 'i').test(o) : o.toLowerCase() === lw || o.toLowerCase().startsWith(lw) || (lw.length >= 4 && o.toLowerCase().includes(lw))));
});

/**
 * Who answers a question: 'fill' (the extension's rules / files), 'saved' (a saved answer), 'consent' (a required
 * policy box: ticked only when the profile allows it), 'personal' (never answered for the person), 'file' (an upload
 * other than the resume / cover letter) or '' (still open).
 */
export function coverage(q, data, learnedQs, company) {
  if (q.standard) return 'fill';
  const all = `${q.label} | ${q.options.join(' | ')}`.toLowerCase();
  const key = keyFor(q.label.toLowerCase());
  // self-identification: filled only with the person's own answer from the profile
  if (key === 'skip') {
    const e = eeoKeyFor(q.label, data.fields);
    if (!e) return 'personal';
    return !q.options.length || bestOption(q.options.map((o) => ({ textContent: o, value: o })), eeoWants(e, data.fields), false) ? 'fill' : 'personal';
  }
  if (learnedQs.has(normQuestion(q.label, company))) return 'saved';
  if (q.kind === 'file') return /resume|r[ée]sum[ée]|\bcv\b|cover/.test(all) ? 'fill' : 'file';
  if (q.kind === 'checkbox' && q.options.length <= 1 && POLICY.test(all) && !NOT_POLICY.test(all)) return data.fields.acknowledgePolicies === 'yes' ? 'fill' : 'consent';
  if (!key) return '';
  const f = data.fields;
  if (key === 'location') return f.location ? 'fill' : '';
  const wants = YES_NO.has(key) ? [f[key]] : key === 'heardFrom' ? [f.heardFrom, ...HEARD_FALLBACK] : [f[key]];
  if (!wants[0]) return '';
  return q.options.length && !pickable(q.options, wants, YES_NO.has(key)) ? '' : 'fill';
}

const formUrl = (job) => autoFormOf(job || {});

/**
 * The form's questions, answered in advance. Returns null when the job's form isn't a Greenhouse one, { error } when
 * its questions couldn't be read, else { formQuestions: { url, at, list }, formGaps: [{ label, kind, options, why }],
 * formAnswers } to save on the match.
 */
export async function preflightForm(user, profile, match, { now = Date.now() } = {}) {
  const url = greenhouseApiUrl(formUrl(match.job));
  if (!url) return null;
  const cached = match.formQuestions;
  let list = cached?.url === url && now - Date.parse(cached.at) < FORM_DAYS * 86400_000 ? cached.list : null;
  let at = cached?.at;
  if (!list) {
    try {
      list = greenhouseQuestions(await getJson(url, { timeoutMs: 15000, retries: 0 }));
      at = new Date(now).toISOString();
    } catch (e) {
      return { error: e.status === 404 ? 'The posting is no longer on the company\'s board.' : e.message };
    }
  }
  const company = match.job?.company || '';
  const data = autofillData(profile, match);
  const learnedQs = new Set(data.learned.map((a) => a.q));
  const who = list.map((q) => coverage(q, data, learnedQs, company));
  // the rest: saved answers (also reworded), the resume, the AI service; kept on the match for the extension
  const open = list.map((q, i) => ({ q, i })).filter(({ i }) => who[i] === '');
  let formAnswers = match.formAnswers || {};
  if (open.length) {
    const r = await answerQuestions(user, profile, match, open.map(({ q, i }) => ({ id: `f${i}`, label: q.label, kind: q.kind === 'file' ? 'text' : q.kind, options: q.options, required: q.required })));
    formAnswers = r.formAnswers;
    for (const a of r.answers) who[Number(a.id.slice(1))] = 'answered';
  }
  const formGaps = list.map((q, i) => ({ q, why: who[i] })).filter(({ q, why }) => q.required && ['', 'consent', 'personal', 'file'].includes(why))
    .slice(0, MAX_GAPS).map(({ q, why }) => ({ label: q.label, kind: q.kind, options: q.options, why: why || 'open' }));
  return { formQuestions: { url, at, list }, formGaps, formAnswers };
}

/**
 * The person's answers to a job's form gaps (Review → ✍ Answer): saved on the profile like the ones the extension
 * learns, and on the match. Returns { learned, saved, formAnswers }.
 */
export function answerGaps(profile, match, answers) {
  const company = match.job?.company || '';
  const list = (Array.isArray(answers) ? answers : []).slice(0, 40)
    .map((a) => ({ label: String(a?.label || '').slice(0, 300), value: String(a?.value ?? '').trim().slice(0, 3000), kind: a?.kind === 'select' ? 'select' : 'text' }))
    .filter((a) => a.label && a.value && (match.formGaps || []).some((g) => g.label === a.label && g.why === 'open'));
  const { learned, saved } = learnAnswers(profile, list, company);
  const formAnswers = { ...(match.formAnswers || {}) };
  for (const a of list) formAnswers[normQuestion(a.label, company)] = { value: a.value, values: [], source: 'saved' };
  return { learned, saved, formAnswers };
}
