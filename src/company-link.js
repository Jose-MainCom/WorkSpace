// Company links for LinkedIn, Indeed and Glassdoor jobs (2026-12-22 user requests: Apify's "Apply URL" first, else ask an AI with
// the LinkedIn description + URL (first OpenAI, then "use the Codex AI API of this project, not OpenAI"); then "make them linked apply links to the direct jobsite links if it's possible" for
// the Indeed actor too; Glassdoor jobs (its actor gives no apply link) go straight to steps 2-3). Steps:
//   0. linkedin / indeed  the actor's apply link (key-apis.js apify: applyUrl / external link; Easy Apply and Indeed
//                Apply have none), set when the job is queued (`job.applyFrom === 'linkedin' | 'indeed'`)
//   1. linkedin  LinkedIn jobs still without one (and not known Easy Apply): their LinkedIn job pages read by Apify
//                (johnvc's actor in job mode, `linkedInDetails`: externalApplyUrl, ~$0.01 per 1,000), one run per member
//                and pass, with the member's / server's Apify token; the description it brings is saved too
//   2. board     the company's own Greenhouse / Lever / Ashby / Workable… board (find-description.js
//                companyBoardPosting: public APIs, free)
//   3. ai        the project's Custom AI endpoint (Codex; ai-providers.js customAi: CUSTOM_AI_BASE_URL / _API_KEY /
//                _MODEL / _WIRE / _HEADERS, the same one Tailor uses), given the listing's description and URL, asked
//                for the employer's own posting. Responses wire: with the `web_search` tool (job boards in
//                filters.blocked_domains; a 400 retries the plain tool, then no tool); chat wire: no tool. Its answer
//                is CHECKED before it is kept: not a job board, and the posting is on that company board's API with
//                the same title, or the page itself names the job (so a link made up from memory never passes).
//                OpenAI's own API is not used.
// The service never opens LinkedIn / Indeed pages itself. Found -> `job.companyUrl` (what "Company site ↗", ▶ one by
// one and the extension use) + `match.companyLink` { state found|none|pending, via linkedin|indeed|board|ai (older:
// openai), who (the AI's name), url, from 'linkedin'|'indeed'|'glassdoor', at, checked, tried, why }. queueJobs marks new LinkedIn / Indeed / Glassdoor jobs without a link
// `pending` (COMPANY_LINK_PER_RUN, 20); `resolveCompanyLinks` (tick, and right after queueing when not on Vercel)
// works through them. COMPANY_LINK=off / COMPANY_LINK_APIFY=off / COMPANY_LINK_AI=off.

import { getDb } from './store.js';
import { platformOf, decodeEntities } from './normalize.js';
import { getJson } from './sources/http.js';
import { parseBoardUrl } from './sites.js';
import { boardAllJobs } from './sources/boards.js';
import { companyBoardPosting, sameTitle } from './find-description.js';
import { withUserKeys } from './user-keys.js';
import { customAi } from './ai-providers.js';
import { apiKey } from './sources/keys.js';
import { linkedInDetails } from './sources/key-apis.js';

export const LINK_VIA = { linkedin: 'the LinkedIn listing (Apify)', indeed: 'the Indeed listing (Apify)', board: 'company board', apify: 'career site (Apify)', ai: 'AI web search', openai: 'OpenAI web search', listing: 'the listing' };
const off = (name) => /^(off|0|false|no)$/i.test(String(process.env[name] || ''));
export const perRun = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_PER_RUN) || 20, 0), 100);
const aiPerPass = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_AI_MAX) || 20, 0), 50);
// lookups at once (2026-12-24 user: "finding job links from LinkedIn takes too long"): boards and AI questions in parallel
const boardParallel = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_BOARD_PARALLEL) || 6, 1), 12);
const aiParallel = () => Math.min(Math.max(Number(process.env.COMPANY_LINK_AI_PARALLEL) || 4, 1), 10);

// job boards: never an answer (and never searched by the AI)
export const JOB_BOARDS = ['linkedin.com', 'indeed.com', 'ziprecruiter.com', 'glassdoor.com', 'dice.com', 'lensa.com', 'jobgether.com',
  'simplyhired.com', 'monster.com', 'careerbuilder.com', 'talent.com', 'jooble.org', 'adzuna.com', 'jobright.ai', 'builtin.com',
  'wellfound.com', 'himalayas.app', 'remotive.com', 'remoteok.com', 'jobicy.com', 'arbeitnow.com', 'themuse.com', 'snagajob.com',
  'theladders.com', 'getwork.com', 'recruit.net', 'jobleads.com', 'learn4good.com', 'ladders.com', 'whatjobs.com', 'bebee.com'];
const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
export const onJobBoard = (u) => { const h = hostOf(u); return JOB_BOARDS.some((d) => h === d || h.endsWith(`.${d}`)); };

/** A LinkedIn job (its link is a LinkedIn job page). */
export const isLinkedInJob = (job) => (job?.platform || platformOf(job?.url || '')) === 'linkedin' || /linkedin\.com\/(comm\/)?jobs\/view/i.test(job?.url || '');

/** An Indeed job (its link is an Indeed job page). */
export const isIndeedJob = (job) => (job?.platform || platformOf(job?.url || '')) === 'indeed' || /(^|\.)indeed\.[a-z.]+\/(viewjob|rc\/clk|m\/viewjob|jobs\?.*\bjk=)/i.test(String(job?.url || '').replace(/^https?:\/\//, ''));
/** A Glassdoor job (its link is a Glassdoor job listing; 2026-12-22, the Glassdoor actor gives no apply link). */
export const isGlassdoorJob = (job) => (job?.platform || platformOf(job?.url || '')) === 'glassdoor' && /[?&]jl=\d/.test(String(job?.url || ''));
/** The job board a job's link is on, for company links: 'linkedin' | 'indeed' | 'glassdoor' | ''. */
export const linkSite = (job) => (isLinkedInJob(job) ? 'linkedin' : isIndeedJob(job) ? 'indeed' : isGlassdoorJob(job) ? 'glassdoor' : '');
const SITE_NAME = { linkedin: 'LinkedIn', indeed: 'Indeed', glassdoor: 'Glassdoor' };

/** Should a newly queued job be looked up? (LinkedIn / Indeed / Glassdoor, no company link yet, not turned off) */
export const wantsLink = (job) => !off('COMPANY_LINK') && Boolean(linkSite(job)) && !job.companyUrl;

const now = () => new Date().toISOString();

/** The companyLink a job queued from a LinkedIn / Indeed actor starts with: found (its apply link) or null. */
export function linkFromListing(job) {
  const site = linkSite(job);
  return site && job.applyFrom === site && job.companyUrl && !onJobBoard(job.companyUrl)
    ? { state: 'found', via: site, url: job.companyUrl, from: site, at: now(), checked: site, tried: [site] } : null;
}

/**
 * Save a lookup's result on the match (and the link on its job). Steps run side by side, so the first link found in a
 * pass (`since`) stays: a later step never replaces it, and never turns it into "none".
 */
function save(match, r, since = '') {
  const { matches } = getDb();
  const cur = matches.get(match.id);
  if (!cur) return null;
  if (since && cur.companyLink?.state === 'found' && String(cur.companyLink.at || '') >= since) return cur;
  const link = { state: r.url ? 'found' : 'none', via: r.via || '', ...(r.who && { who: r.who }), url: r.url || '', from: linkSite(cur.job) || 'linkedin', at: now(), checked: r.checked || '', tried: r.tried || [], ...(r.why && { why: r.why }) };
  return matches.update(match.id, { companyLink: link, ...(r.url && { job: { ...cur.job, companyUrl: r.url } }) });
}

// ---------------------------------------------------------------- 1. the company's own board (free)
async function fromBoard(match) {
  const c = await companyBoardPosting(match.job, { description: false, text: match.description || '' }).catch(() => null);
  const url = c ? c.formUrl || c.url : '';
  return url && !onJobBoard(url) ? { url, via: 'board', checked: 'board' } : null;
}

// ---------------------------------------------------------------- 3. the Custom AI (Codex) with web search, checked
const LINK_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['url', 'confidence', 'note'],
  properties: {
    url: { type: 'string', description: 'The employer\'s own page for this exact job (its careers site or hiring system), or "" when not found' },
    confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
    note: { type: 'string', description: 'One short sentence: where it was found, or why not' },
  },
};
const LINK_RULES = `You find the employer's OWN application page for one job posting seen on a job board (LinkedIn, Indeed or Glassdoor).
You get the posting's text as the job board shows it; the job board's page itself is not an answer. Search the web for the same job on the
company's careers site or its hiring system (Greenhouse, Lever, Ashby, Workable, Workday, iCIMS, SmartRecruiters, …).
Rules: the answer must be a page for THIS job (same title, same company), not a search page, a careers home page or a
job board (LinkedIn, Indeed, ZipRecruiter, Glassdoor and the like never count). Never make a link up: when you did not
see the page in your search results, answer url "". Answer with JSON only: {"url": "...", "confidence": "high|medium|low", "note": "..."}.`;

const isLocal = (base) => { try { return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(base).hostname); } catch { return false; } };
/**
 * The AI for the lookup: the project's Custom AI endpoint (CUSTOM_AI_*, the Codex API Tailor uses), when it is set up
 * and the member's Tailor settings let them use the service's AI (serverKey). { base, wire, headers, key, model,
 * effort, who } or { error }. Model: COMPANY_LINK_MODEL, else CUSTOM_AI_MODEL; effort: COMPANY_LINK_EFFORT, else low
 * (a link lookup needs no deep reasoning) when the endpoint takes an effort at all.
 */
export function linkAi(user) {
  if (off('COMPANY_LINK_AI')) return { error: 'the AI step is off (COMPANY_LINK_AI=off)' };
  const c = customAi();
  if (c.error) return { error: `the Codex AI isn't set up (${c.error})` };
  const key = String(process.env.CUSTOM_AI_API_KEY || '').trim();
  if (!key && !isLocal(c.base)) return { error: 'the Codex AI has no CUSTOM_AI_API_KEY' };
  if (user?.tailor?.serverKey === false) return { error: 'your Tailor settings don\'t use the service\'s AI' };
  const model = String(process.env.COMPANY_LINK_MODEL || process.env.CUSTOM_AI_MODEL || '').trim();
  if (!model) return { error: 'the Codex AI has no model (CUSTOM_AI_MODEL)' };
  const effort = String(process.env.COMPANY_LINK_EFFORT || (c.effort ? 'low' : '')).trim().toLowerCase();
  return { base: c.base, wire: c.wire, headers: c.headers || {}, key, model, effort, who: c.short || c.label || 'Codex AI' };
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
const SHAPE = `\n\nAnswer with one JSON object only (no markdown, no other text), matching this JSON schema:\n${JSON.stringify(LINK_SCHEMA)}`;

/**
 * Ask the Codex AI for the employer's own posting: { url, note, cited, searched } (url '' = none). Responses wire: with
 * web search (job boards blocked); a 400 retries the plain web_search tool, then no tool (`searched` false).
 */
export async function askAi(match, user) {
  const ai = linkAi(user);
  if (ai.error) return null;
  const j = match.job;
  const site = SITE_NAME[linkSite(j)] || 'LinkedIn';
  const facts = [
    `Job title: ${j.title}`, `Company: ${j.company || '(not given)'}`, j.location && `Location: ${j.location}`, j.workType && `Work type: ${j.workType}`,
    j.postedAt && `Posted: ${String(j.postedAt).slice(0, 10)}`,
    `${site} job URL (for reference; it is not an answer): ${j.url}`,
    `${site} job description:\n${String(match.description || j.description || j.snippet || '').slice(0, 6000) || '(not available)'}`,
  ].filter(Boolean).join('\n');
  const prompt = `Find the company's own application page for this ${site} job.\n\n${facts}`;
  const headers = { ...ai.headers, 'Content-Type': 'application/json', ...(ai.key && { Authorization: `Bearer ${ai.key}` }) };
  const timeoutMs = process.env.VERCEL ? 35000 : 75000;
  const post = (path, body) => getJson(`${ai.base}${path}`, { method: 'POST', headers, body: JSON.stringify(body), timeoutMs, retries: 0, hide: ai.key || undefined });
  let d;
  let searched = true;
  if (ai.wire === 'responses') {
    const body = (tool, structured) => ({
      model: ai.model,
      instructions: LINK_RULES + (structured ? '' : SHAPE),
      input: [{ role: 'user', content: prompt }],
      ...(tool === 'filtered' && { tools: [{ type: 'web_search', filters: { blocked_domains: JOB_BOARDS.slice(0, 100) }, user_location: { type: 'approximate', country: 'US' } }] }),
      ...(tool === 'plain' && { tools: [{ type: 'web_search' }] }),
      ...(ai.effort && tool && { reasoning: { effort: ai.effort } }), // the last try leaves it out (an endpoint may refuse it)
      ...(structured && { text: { format: { type: 'json_schema', name: 'company_link', strict: true, schema: LINK_SCHEMA } } }),
    });
    const tries = [['filtered', true], ['plain', false], ['', false]];
    for (let i = 0; i < tries.length; i++) {
      try { d = await post('/responses', body(...tries[i])); searched = Boolean(tries[i][0]); break; } catch (e) {
        if (e.status !== 400 || i === tries.length - 1) throw e; // a proxy without web search / json_schema: simpler next
      }
    }
  } else {
    // chat completions have no standard web search tool: the model answers from what it knows (checked all the same)
    searched = false;
    const body = (structured) => ({
      model: ai.model,
      messages: [{ role: 'system', content: LINK_RULES + (structured ? '' : SHAPE) }, { role: 'user', content: prompt }],
      ...(ai.effort && { reasoning_effort: ai.effort }),
      ...(structured && { response_format: { type: 'json_schema', json_schema: { name: 'company_link', strict: true, schema: LINK_SCHEMA } } }),
    });
    try { d = await post('/chat/completions', body(true)); } catch (e) {
      if (e.status !== 400) throw e;
      d = await post('/chat/completions', body(false));
    }
    d = { output_text: d?.choices?.[0]?.message?.content || '' };
  }
  const a = looseJson(outputText(d)) || {};
  return { url: String(a.url || '').trim(), note: String(a.note || '').slice(0, 200), confidence: a.confidence || '', cited: citedUrls(d), searched, who: ai.who };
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

async function fromAi(match, user) {
  const a = await askAi(match, user);
  if (!a) return null;
  const tries = [a.url, ...a.cited.filter((u) => u !== a.url)].filter(Boolean).slice(0, 3);
  for (const u of tries) {
    const checked = await checkLink(u, match.job);
    if (checked) return { url: u, via: 'ai', who: a.who, checked, note: a.note };
  }
  const blind = a.searched ? '' : ' (it could not search the web)';
  return { url: '', who: a.who, why: a.url ? `${a.who} suggested a page that isn't this job (${hostOf(a.url)})${blind}` : `${a.note || `${a.who} found no company page`}${blind}` };
}

// ---------------------------------------------------------------- the runner
let resolving = null;

const liId = (u) => String(u || '').match(/(\d{6,})/)?.[1] || '';

/** Run `fn` over `items`, at most `n` at a time. */
async function eachLimit(items, n, fn) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; await fn(items[k], k); }
  }));
}

/** Step 1: one Apify run reading these LinkedIn jobs' pages (johnvc job mode) -> found links saved; returns the ids done. */
async function fromLinkedInPages(list, user, deadline, tried, since) {
  const done = new Set();
  const opts = withUserKeys({}, user);
  const li = list.filter((m) => isLinkedInJob(m.job) && m.job.applyType !== 'EASY_APPLY' && liId(m.job.url));
  if (!li.length || off('COMPANY_LINK_APIFY') || !apiKey(opts, 'APIFY_TOKEN') || deadline - Date.now() < 40_000) return { done, error: '', ran: false };
  let pages;
  try {
    pages = await linkedInDetails(li.map((m) => m.job.url), opts, { seconds: process.env.VERCEL ? 35 : 90 });
  } catch (e) {
    console.warn(`[company link] Apify LinkedIn job pages: ${e.message}`);
    return { done, error: e.message, ran: true };
  }
  const { matches } = getDb();
  for (const m of li) {
    const d = pages.get(liId(m.job.url));
    if (!d) continue;
    tried.set(m.id, [...new Set([...(tried.get(m.id) || []), 'linkedin'])]);
    const cur = matches.get(m.id);
    if (cur && d.description && d.description.length >= 200 && d.description.length > String(cur.description || '').length) {
      matches.update(m.id, { description: d.description.slice(0, 8000), descFrom: cur.descFrom || 'LinkedIn (Apify)', job: { ...cur.job, ...(d.applyType && { applyType: d.applyType }) } });
    }
    if (d.apply && !onJobBoard(d.apply)) {
      save(m, { url: d.apply, via: 'linkedin', checked: 'linkedin', tried: tried.get(m.id) }, since);
      done.add(m.id);
    }
  }
  return { done, error: '', ran: true };
}

/**
 * Look up the company link of pending LinkedIn / Indeed / Glassdoor jobs (or the `ids` given), oldest first, while
 * there is time. Per member, side by side (2026-12-24, "takes too long": they used to run one job and one step at a
 * time, minutes for a search's worth): one Apify run for the LinkedIn job pages starts, meanwhile every job's company
 * board is checked (BOARD_PARALLEL at once) and the Codex AI is asked about the ones still missing (AI_PARALLEL at
 * once); the first checked link found wins. Returns { done, found }.
 */
export async function resolveCompanyLinks({ deadline = Infinity, ids = null, max = 40, free = false } = {}) {
  const { matches, users } = getDb();
  const since = now();
  const want = ids ? new Set(ids) : null;
  const list = matches.filter((m) => (want ? want.has(m.id) : m.companyLink?.state === 'pending') && m.status === 'new')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, max);
  let done = 0;
  let found = 0;
  const byUser = new Map();
  for (const m of list) {
    if (m.job?.companyUrl) {
      const site = linkSite(m.job);
      const via = site && m.job.applyFrom === site ? site : 'listing';
      save(m, { url: m.job.companyUrl, via, checked: via, tried: [via] }); done++; found++; continue;
    }
    byUser.set(m.userId, [...(byUser.get(m.userId) || []), m]);
  }
  let aiLeft = aiPerPass();
  const tried = new Map();
  const foundNow = (id) => { const c = matches.get(id)?.companyLink; return c?.state === 'found' && String(c.at || '') >= since; };
  for (const [userId, jobs] of byUser) {
    if (deadline - Date.now() < 15_000) break;
    const user = users.get(userId);
    if (!user || user.status !== 'approved') { jobs.forEach((m) => save(m, { why: 'account not active' })); continue; }
    // 1. the LinkedIn job pages (Apify), all of this member's at once, running while the other steps go on
    // free: only the steps that cost nothing (the company's board); Kit's spare time when set to free lookups
    const pagesP = free ? Promise.resolve({}) : fromLinkedInPages(jobs, user, deadline, tried, since);
    // 2. the company's own board (free), several at once
    const left = [];
    await eachLimit(jobs, boardParallel(), async (m0) => {
      if (deadline - Date.now() < 10_000 || foundNow(m0.id)) return;
      const m = matches.get(m0.id) || m0;
      tried.set(m.id, [...new Set([...(tried.get(m.id) || []), 'board'])]);
      const r = await fromBoard(m);
      if (r && !foundNow(m.id)) { save(m, { ...r, tried: tried.get(m.id) }, since); return; }
      left.push(m.id);
    });
    // 3. the Codex AI (web search, checked) for the rest, several at once; an Apify answer arriving meanwhile wins
    const ai = free ? { error: 'free lookups only (no Apify, no AI)' } : linkAi(user);
    const aiDone = new Set();
    if (!ai.error) {
      await eachLimit(left, aiParallel(), async (id) => {
        if (foundNow(id) || aiLeft <= 0 || deadline - Date.now() < 30_000) return; // left pending: the next pass
        aiLeft--;
        const m = matches.get(id);
        if (!m) return;
        try {
          const a = await fromAi(m, user);
          if (!foundNow(id)) save(m, { ...a, tried: [...(tried.get(id) || []), 'ai'] }, since);
        } catch (e) {
          if (!foundNow(id)) save(m, { tried: [...(tried.get(id) || []), 'ai'], who: ai.who, why: `${ai.who}: ${e.message}` }, since);
        }
        aiDone.add(id);
      });
    }
    const pages = await pagesP;
    if (ai.error) {
      for (const id of left) {
        if (foundNow(id)) continue;
        const m = matches.get(id);
        if (!m) continue;
        const site = SITE_NAME[linkSite(m.job)] || 'job board';
        const easy = m.job.applyType === 'EASY_APPLY' ? ` (Easy Apply on ${site})` : m.job.applyType === 'INDEED_APPLY' ? ' (Indeed Apply)' : '';
        save(m, { tried: tried.get(id) || ['board'], why: `the ${site} listing had no outside apply link${easy} and it isn't on the company's board; ${ai.error}${pages.error ? `; Apify: ${pages.error}` : ''}` }, since);
        aiDone.add(id);
      }
    }
    for (const m of jobs) {
      if (foundNow(m.id)) { done++; found++; } else if (aiDone.has(m.id)) done++;
      // else: left pending for the next pass (out of time / AI budget)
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
