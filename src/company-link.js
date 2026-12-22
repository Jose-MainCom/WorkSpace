// Company links for LinkedIn jobs (2026-12-22 user request: "the company's direct application link … with a badge
// saying it came from LinkedIn; else ask OpenAI for it"). LinkedIn's pages are NEVER read (its terms forbid scraping,
// and Apify's LinkedIn scraper actors stay refused): a LinkedIn job here is what Google's results or a Gmail alert
// said about it (title, company, place, snippet). The SAME job is then looked up where reading it is allowed:
//   1. board   the company's own Greenhouse / Lever / Ashby / Workable… board (find-description.js
//              companyBoardPosting: public APIs, free)
//   2. apify   Apify's Career Site Job Listing actor (company career sites and hiring systems, Workday included):
//              ONE run for all of a member's misses (organizationSearch + titleSearch), paid per job returned
//   3. openai  OpenAI's Responses API with its web_search tool (job boards blocked by `filters.blocked_domains`),
//              asked for the employer's own posting. Its answer is CHECKED before it is kept: not a job board, and the
//              posting is on that company board's API with the same title, or the page itself names the job.
// Found -> `job.companyUrl` (what "Company site ↗", ▶ one by one and the extension use) + `match.companyLink`
// { state found|none|pending, via board|apify|openai, url, from 'linkedin', at, checked, tried, why }.
// queueJobs marks new LinkedIn jobs `pending` (COMPANY_LINK_PER_RUN, 20); `resolveCompanyLinks` (tick, and right after
// a run when not on Vercel) works through them. COMPANY_LINK=off / COMPANY_LINK_APIFY=off / COMPANY_LINK_AI=off.

import { getDb } from './store.js';
import { platformOf, decodeEntities } from './normalize.js';
import { getJson } from './sources/http.js';
import { parseBoardUrl } from './sites.js';
import { boardAllJobs } from './sources/boards.js';
import { companyBoardPosting, sameTitle, sameCompany } from './find-description.js';
import { withUserKeys, userKeys, recordUse } from './user-keys.js';
import { apiKey, usage } from './sources/keys.js';
import { apifyActor, APIFY_DEFAULT_ACTOR } from './sources/key-apis.js';

export const LINK_VIA = { board: 'company board', apify: 'career site (Apify)', openai: 'OpenAI web search', listing: 'the listing' };
const off = (name) => /^(off|0|false|no)$/i.test(String(process.env[name] || ''));
export const perRun = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_PER_RUN) || 20, 0), 100);
const aiPerPass = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_AI_MAX) || 10, 0), 50);

// job boards: never an answer (and never searched by the AI)
export const JOB_BOARDS = ['linkedin.com', 'indeed.com', 'ziprecruiter.com', 'glassdoor.com', 'dice.com', 'lensa.com', 'jobgether.com',
  'simplyhired.com', 'monster.com', 'careerbuilder.com', 'talent.com', 'jooble.org', 'adzuna.com', 'jobright.ai', 'builtin.com',
  'wellfound.com', 'himalayas.app', 'remotive.com', 'remoteok.com', 'jobicy.com', 'arbeitnow.com', 'themuse.com', 'snagajob.com',
  'theladders.com', 'getwork.com', 'recruit.net', 'jobleads.com', 'learn4good.com', 'ladders.com', 'whatjobs.com', 'bebee.com'];
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
export const onJobBoard = (u) => { const h = hostOf(u); return JOB_BOARDS.some((d) => h === d || h.endsWith(`.${d}`)); };

/** A LinkedIn job (its link is a LinkedIn job page). */
export const isLinkedInJob = (job) => (job?.platform || platformOf(job?.url || '')) === 'linkedin' || /linkedin\.com\/(comm\/)?jobs\/view/i.test(job?.url || '');

/** Should a newly queued job be looked up? (LinkedIn, no company link yet, not turned off) */
export const wantsLink = (job) => !off('COMPANY_LINK') && isLinkedInJob(job) && !job.companyUrl;

const now = () => new Date().toISOString();

/** Save a lookup's result on the match (and the link on its job). */
function save(match, r) {
  const { matches } = getDb();
  const cur = matches.get(match.id);
  if (!cur) return null;
  const link = { state: r.url ? 'found' : 'none', via: r.via || '', url: r.url || '', from: 'linkedin', at: now(), checked: r.checked || '', tried: r.tried || [], ...(r.why && { why: r.why }) };
  return matches.update(match.id, { companyLink: link, ...(r.url && { job: { ...cur.job, companyUrl: r.url } }) });
}

// ---------------------------------------------------------------- 1. the company's own board (free)
async function fromBoard(match) {
  const c = await companyBoardPosting(match.job, { description: false, text: match.description || '' }).catch(() => null);
  const url = c ? c.formUrl || c.url : '';
  return url && !onJobBoard(url) ? { url, via: 'board', checked: 'board' } : null;
}

// ---------------------------------------------------------------- 2. Apify's Career Site Job Listing actor (paid)
const apTerm = (t) => String(t).replace(/["'():*&|!<>]/g, ' ').replace(/\s+/g, ' ').trim();
const LEVEL = /\b(senior|sr|junior|jr|lead|staff|principal|mid|ii|iii|iv)\b\.?/gi;
/**
 * One actor run for several jobs (the same member's token): organizationSearch = their companies, titleSearch = their
 * titles (without level words, so "Sr." still finds "Senior"), then each job takes the posting with the same company
 * and title. Returns Map(match.id -> url).
 */
export async function fromApify(list, opts) {
  const out = new Map();
  if (!list.length || off('COMPANY_LINK_APIFY') || !apiKey(opts, 'APIFY_TOKEN')) return out;
  const { actor, error } = apifyActor(process.env.APIFY_ACTOR || APIFY_DEFAULT_ACTOR);
  if (error) throw new Error(error);
  const titles = [...new Set(list.map((m) => apTerm(String(m.job.title).replace(/\(.*?\)/g, ' ').replace(LEVEL, ' '))).filter(Boolean))].slice(0, 20);
  const orgs = [...new Set(list.map((m) => apTerm(m.job.company)).filter(Boolean))].slice(0, 20);
  if (!titles.length || !orgs.length) return out;
  const limit = Math.min(Math.max(list.length * 3, 10), 100);
  const input = { timeRange: process.env.COMPANY_LINK_APIFY_RANGE || '6m', limit, titleSearch: titles, organizationSearch: orgs, descriptionType: 'text' };
  const qs = new URLSearchParams({ timeout: process.env.VERCEL ? '45' : '120', maxItems: String(limit), clean: 'true' });
  const data = await getJson(`https://api.apify.com/v2/acts/${encodeURIComponent(actor)}/run-sync-get-dataset-items?${qs}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey(opts, 'APIFY_TOKEN')}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
    timeoutMs: (process.env.VERCEL ? 55 : 130) * 1000,
    retries: 0, // a rerun is billed again
    ...usage(opts, 'APIFY_TOKEN'),
  });
  const items = (Array.isArray(data) ? data : data?.items || []).filter((j) => j?.url && j?.title);
  for (const m of list) {
    const same = items.filter((j) => sameCompany(j.organization || j.company || '', m.job.company)
      && sameTitle(decodeEntities(String(j.title)), m.job.title, `${m.job.location || ''} ${(j.locations_derived || j.locations_normalized || []).join(' ')} ${m.job.company}`)
      && !onJobBoard(j.url));
    if (same.length) out.set(m.id, same[0].url);
  }
  return out;
}

// ---------------------------------------------------------------- 3. OpenAI web search (paid), checked
const LINK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['url', 'confidence', 'note'],
  properties: {
    url: { type: 'string', description: 'The employer\'s own page for this exact job (its careers site or hiring system), or "" when not found' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    note: { type: 'string', description: 'One short sentence: where it was found, or why not' },
  },
};
const LINK_RULES = `You find the employer's OWN application page for one job posting. Search the web for the same job on the
company's careers site or its hiring system (Greenhouse, Lever, Ashby, Workable, Workday, iCIMS, SmartRecruiters, …).
Rules: the answer must be a page for THIS job (same title, same company), not a search page, a careers home page or a
job board (LinkedIn, Indeed, ZipRecruiter, Glassdoor and the like never count). Never make a link up: when you did not
see the page in your search results, answer url "". Answer with JSON only: {"url": "...", "confidence": "high|medium|low", "note": "..."}.`;

/** The model for the lookup: COMPANY_LINK_MODEL, the member's Tailor model when it is OpenAI's, OPENAI_MODEL. */
function aiModel(user) {
  const t = user?.tailor || {};
  return process.env.COMPANY_LINK_MODEL || (t.provider === 'openai' && t.model) || process.env.OPENAI_MODEL || 'gpt-5-mini';
}
/** The OpenAI key: the member's own, else the server's when their Tailor settings allow it (as Tailor decides). */
export function aiKey(user) {
  const own = userKeys(user || {}).OPENAI_API_KEY;
  if (own) return { key: own, own: true };
  const serverOk = user?.tailor?.serverKey !== false;
  return process.env.OPENAI_API_KEY && serverOk ? { key: process.env.OPENAI_API_KEY, own: false } : { key: '', own: false };
}

const looseJson = (t) => {
  const s = String(t || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '');
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  try { return a >= 0 && b > a ? JSON.parse(s.slice(a, b + 1)) : null; } catch { return null; }
};
const outputText = (d) => d?.output_text || (d?.output || []).filter((o) => o.type === 'message')
  .flatMap((o) => o.content || []).filter((c) => c.type === 'output_text').map((c) => c.text).join('\n');
const citedUrls = (d) => (d?.output || []).filter((o) => o.type === 'message').flatMap((o) => o.content || [])
  .flatMap((c) => c.annotations || []).filter((a) => a.type === 'url_citation' && a.url).map((a) => a.url);

/** Ask OpenAI (Responses API + web_search) for the employer's own posting: { url, note, cited } (url '' = none). */
export async function askOpenAi(match, user) {
  const { key, own } = aiKey(user);
  if (!key) return null;
  const j = match.job;
  const facts = [
    `Job title: ${j.title}`, `Company: ${j.company || '(not given)'}`, j.location && `Location: ${j.location}`, j.workType && `Work type: ${j.workType}`,
    j.postedAt && `Posted: ${String(j.postedAt).slice(0, 10)}`,
    `What the LinkedIn listing says (search snippet): ${String(match.description || j.snippet || j.description || '').slice(0, 1500) || '(nothing)'}`,
    `The LinkedIn listing, for reference only (do not open it; it is not an answer): ${j.url}`,
  ].filter(Boolean).join('\n');
  const body = (tool, structured) => JSON.stringify({
    model: aiModel(user),
    instructions: LINK_RULES,
    input: `Find the company's own application page for this job.\n\n${facts}`,
    tools: [tool === 'web_search'
      ? { type: 'web_search', search_context_size: 'low', filters: { blocked_domains: JOB_BOARDS.slice(0, 100) }, user_location: { type: 'approximate', country: 'US' } }
      : { type: 'web_search_preview', search_context_size: 'low' }],
    ...(structured && { text: { format: { type: 'json_schema', name: 'company_link', strict: true, schema: LINK_SCHEMA } } }),
  });
  const onHeaders = (h, status) => { if (own) recordUse(user.id, 'openai', h, status); };
  const call = (tool, structured) => getJson('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: body(tool, structured),
    timeoutMs: process.env.VERCEL ? 40000 : 90000, retries: 0, onHeaders,
  });
  let d;
  try { d = await call('web_search', true); } catch (e) {
    if (e.status !== 400) throw e;
    // an older model or account: the preview tool, and the JSON asked for in the prompt only
    d = await call('web_search_preview', false);
  }
  const a = looseJson(outputText(d)) || {};
  return { url: String(a.url || '').trim(), note: String(a.note || '').slice(0, 200), confidence: a.confidence || '', cited: citedUrls(d) };
}

const words = (s) => String(s || '').toLowerCase().replace(/\(.*?\)/g, ' ').match(/[a-z0-9+#]{2,}/g) || [];
const STOP = new Set(['and', 'the', 'for', 'with', 'remote', 'hybrid', 'onsite', 'us', 'usa', 'senior', 'sr', 'junior', 'jr', 'ii', 'iii']);
/** Does a page's text name this job (most of its title's words, and the company)? */
export function pageNamesJob(text, job) {
  const t = String(text || '').toLowerCase();
  const want = [...new Set(words(job.title).filter((w) => !STOP.has(w)))];
  if (!want.length) return false;
  const hit = want.filter((w) => t.includes(w)).length;
  const company = (words(job.company).find((w) => w.length >= 3 && !['inc', 'llc', 'ltd', 'corp', 'the'].includes(w))) || '';
  return hit / want.length >= 0.75 && (!company || t.includes(company));
}

/**
 * Is the AI's link real and this job's? A known company board: the posting is on its API with the same title. Another
 * site: the page answers and names the job. Returns 'board' | 'page' | '' (rejected).
 */
export async function checkLink(url, job) {
  if (!/^https:\/\//i.test(url) || onJobBoard(url) || url === job.url) return '';
  const b = parseBoardUrl(url);
  if (b) {
    const jobs = await boardAllJobs({ id: `${b.ats}:${b.token}`, ats: b.ats, token: b.token, company: '' }).catch(() => null);
    if (jobs) {
      const key = (u) => String(u || '').toLowerCase().replace(/[?#].*$/, '').replace(/\/(apply|application)\/?$/, '').replace(/\/$/, '');
      const hit = jobs.find((x) => key(x.url) === key(url) || sameTitle(x.title, job.title, `${job.location || ''} ${x.location || ''} ${job.company}`));
      return hit && sameTitle(hit.title, job.title, `${job.location || ''} ${hit.location || ''} ${job.company}`) ? 'board' : '';
    }
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 12000);
  try {
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 job-collector/1.0 (link check)', Accept: 'text/html' }, redirect: 'follow', signal: ctrl.signal });
    if (!res.ok || onJobBoard(res.url)) return '';
    const html = (await res.text()).slice(0, 400_000);
    const text = decodeEntities(html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' '));
    // pages built in the browser (Workday…) still name the job in their <title> / og:title, or in the address
    const head = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '') + ' ' + (html.match(/property=["']og:title["'][^>]*content=["']([^"']+)/i)?.[1] || '');
    const path = decodeURIComponent(new URL(res.url || url).pathname).replace(/[-_/]+/g, ' ');
    return pageNamesJob(`${text} ${head} ${path} ${hostOf(url)}`, job) ? 'page' : '';
  } catch { return ''; } finally { clearTimeout(t); }
}

async function fromOpenAi(match, user) {
  const a = await askOpenAi(match, user);
  if (!a) return null;
  const tries = [a.url, ...a.cited.filter((u) => u !== a.url)].filter(Boolean).slice(0, 3);
  for (const u of tries) {
    const checked = await checkLink(u, match.job);
    if (checked) return { url: u, via: 'openai', checked, note: a.note };
  }
  return { url: '', why: a.url ? `OpenAI suggested a page that isn't this job (${hostOf(a.url)})` : (a.note || 'OpenAI found no company page') };
}

// ---------------------------------------------------------------- the runner
let resolving = null;

/**
 * Look up the company link of pending LinkedIn jobs (or the `ids` given), oldest first, while there is time:
 * board for each, then one Apify run per member for the misses, then OpenAI for what is still missing.
 * Returns { done, found }.
 */
export async function resolveCompanyLinks({ deadline = Infinity, ids = null, max = 40 } = {}) {
  const { matches, users } = getDb();
  const want = ids ? new Set(ids) : null;
  const list = matches.filter((m) => (want ? want.has(m.id) : m.companyLink?.state === 'pending') && ['new', 'saved'].includes(m.status))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, max);
  let done = 0;
  let found = 0;
  const byUser = new Map();
  for (const m of list) {
    if (deadline - Date.now() < 15_000) break;
    if (m.job?.companyUrl) { save(m, { url: m.job.companyUrl, via: 'listing', checked: 'listing', tried: ['listing'] }); done++; found++; continue; }
    const r = await fromBoard(m);
    if (r) { save(m, { ...r, tried: ['board'] }); done++; found++; continue; }
    byUser.set(m.userId, [...(byUser.get(m.userId) || []), m]);
  }
  let aiLeft = aiPerPass();
  for (const [userId, misses] of byUser) {
    const user = users.get(userId);
    if (!user || user.status !== 'approved') { misses.forEach((m) => save(m, { tried: ['board'], why: 'account not active' })); continue; }
    const opts = withUserKeys({}, user);
    let fromAp = new Map();
    let apErr = '';
    const asked = !off('COMPANY_LINK_APIFY') && Boolean(apiKey(opts, 'APIFY_TOKEN'));
    if (asked && deadline - Date.now() > 60_000) {
      try { fromAp = await fromApify(misses, opts); } catch (e) { apErr = e.message; console.warn(`[company link] Apify: ${e.message}`); }
    }
    for (const m of misses) {
      const tried = ['board', ...(asked ? ['apify'] : [])];
      if (fromAp.has(m.id)) { save(m, { url: fromAp.get(m.id), via: 'apify', checked: 'apify', tried }); done++; found++; continue; }
      if (!off('COMPANY_LINK_AI') && aiKey(user).key && aiLeft > 0 && deadline - Date.now() > 45_000) {
        aiLeft--;
        try {
          const r = await fromOpenAi(m, user);
          save(m, { ...r, tried: [...tried, 'openai'] });
          if (r.url) found++;
        } catch (e) {
          save(m, { tried: [...tried, 'openai'], why: `OpenAI: ${e.message}` });
        }
        done++;
        continue;
      }
      if (!aiKey(user).key || off('COMPANY_LINK_AI')) {
        save(m, { tried, why: apErr ? `Apify: ${apErr}` : `not on the company's board${asked ? ' or career site' : ''}; no OpenAI key to search the web` });
        done++;
      } // else: left pending for the next pass (out of time / AI budget)
    }
  }
  return { done, found };
}

/** Run the lookups in the background now (a local server; Vercel does it at its cron). */
export function resolveSoon() {
  if (process.env.VERCEL || resolving) return resolving;
  resolving = resolveCompanyLinks({ deadline: Date.now() + 10 * 60_000 })
    .then((r) => { if (r.done) console.log(`[company link] ${r.found} of ${r.done} found`); return r; })
    .catch((e) => { console.warn(`[company link] ${e.message}`); })
    .finally(() => { resolving = null; });
  return resolving;
}
