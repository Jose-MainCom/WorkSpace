// The Apply button of a company's job page (2026-12-25 user request: the job-seeking bot "scripting the links to find
// the exact job post link that directly related to apply button"). One GET of the job's own page on the COMPANY's site
// (never a job board or aggregator: company-link.js JOB_BOARDS), then its links and buttons are read the way the
// extension reads them (content.js applyButtons): "Apply now" / "Apply for this job" first, a link into an applicant
// tracking system (Greenhouse, Lever, Workday…) first of all, header/footer links last; "Apply with LinkedIn", "Save",
// "Sign in"… never. Also: an embedded ATS form (iframe), a JobPosting with directApply (the page is the form), a form
// with a resume field on the page. Pure parsing in `applyLinkIn(html, pageUrl)`; `applyLinkFromPage(url)` fetches.
import { decodeEntities } from './normalize.js';
import { onJobBoard } from './company-link.js';

export const APPLY_TEXT = /^(apply|apply now|apply (for|to) (this|the) (job|position|role|opening|vacancy|posting)( now)?|apply (online|here|today)|start (your |my |an |the )?application|begin (your |the )?application|start applying|i'?m interested|i am interested|apply on (the )?(company'?s? )?(site|website|career site)|continue to (the )?application|go to (the )?application|apply manually|apply without (an )?account|submit (your |a |my )?(resume|cv)|quick apply)$/i;
const NOT_APPLY = /linked ?in|indeed|glassdoor|zip ?recruiter|\bseek\b|xing|facebook|google|twitter|later|\bsave|share|e-?mail|friend|refer|alert|similar|filter|sign ?in|log ?in|register|create (an )?account|withdraw|how to apply|applied\b|status|track|autofill|use my last|cancel|close|easy apply/i;
export const ATS_HOST = /(^|\.)(greenhouse\.io|lever\.co|ashbyhq\.com|workable\.com|smartrecruiters\.com|recruitee\.com|bamboohr\.com|breezy\.hr|applytojob\.com|teamtailor\.com|pinpointhq\.com|myworkdayjobs\.com|myworkdaysite\.com|rippling\.com|jobvite\.com|icims\.com|taleo\.net|successfactors\.(com|eu)|oraclecloud\.com|gem\.com|dover\.com|paylocity\.com|ultipro\.com|freshteam\.com|zohorecruit\.com|personio\.(com|de)|comeet\.com|jazzhr\.com|workforcenow\.adp\.com|recruiting\.adp\.com|eightfold\.ai|phenompeople\.com|avature\.net)$/i;

const hostOf = (u) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ''; } };
const attr = (attrs, name) => {
  const m = String(attrs).match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? decodeEntities(m[2] ?? m[3] ?? m[4] ?? '') : null;
};
const textOf = (html) => decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/[^\p{L}\p{N}'&\s]+/gu, ' ').replace(/\s+/g, ' ').trim();
const abs = (href, base) => {
  try {
    const u = new URL(href, base);
    return /^https?:$/.test(u.protocol) ? u.toString() : '';
  } catch { return ''; }
};
const samePage = (a, b) => { try { const x = new URL(a); const y = new URL(b); return x.origin === y.origin && x.pathname === y.pathname && x.search === y.search; } catch { return false; } };

/** Is this an address the server may fetch? https, a public-looking host name (no IPs, localhost, .local…), no job board. */
export function fetchable(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== 'https:' || u.username || u.password) return false;
  if (!/\.[a-z]{2,}$/.test(h) || /^\[|^\d+\.\d+\.\d+\.\d+$/.test(h)) return false;
  if (/(^|\.)(localhost|local|internal|lan|home|corp|test|example|invalid)$/.test(h)) return false;
  return !onJobBoard(url);
}

/** Greenhouse's embed address -> its own job page (the form the extension knows). */
function greenhouseEmbed(url) {
  try {
    const u = new URL(url);
    if (!/greenhouse\.io$/.test(u.hostname) || !/\/embed\/job_app/.test(u.pathname)) return url;
    const board = u.searchParams.get('for');
    const id = u.searchParams.get('token');
    return board && /^\d+$/.test(id || '') ? `https://job-boards.greenhouse.io/${board}/jobs/${id}` : url;
  } catch { return url; }
}

/**
 * The page's way to apply: { url, how, score } or null. `how`: 'ats-frame' (an embedded ATS form), 'direct-apply'
 * (JobPosting directApply: this page is the form), 'form' (a form with a resume field here), 'button' (the best Apply
 * link; `label` says which).
 */
export function applyLinkIn(html, pageUrl) {
  const src = String(html || '').slice(0, 800_000);
  // 1. an ATS form embedded in the page
  for (const m of src.matchAll(/<iframe\b([^>]*)>/gi)) {
    const s = abs(attr(m[1], 'src') || attr(m[1], 'data-src') || '', pageUrl);
    if (s && ATS_HOST.test(hostOf(s)) && !onJobBoard(s)) return { url: greenhouseEmbed(s), how: 'ats-frame', score: 12 };
  }
  // 2. the page says it is the application itself (schema.org JobPosting directApply)
  for (const m of src.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    if (/"@type"\s*:\s*"JobPosting"/.test(m[1]) && /"directApply"\s*:\s*true/.test(m[1]) && /<input[^>]+type=["']?file/i.test(src)) {
      return { url: pageUrl, how: 'direct-apply', score: 11 };
    }
  }
  // 3. links and buttons that say Apply
  const out = [];
  const consider = (href, label, attrs, at) => {
    const url = abs(href, pageUrl);
    if (!url || !label || label.length > 60 || NOT_APPLY.test(label) || onJobBoard(url)) return;
    const words = label.split(' ');
    let score = APPLY_TEXT.test(label) ? 10 : words.slice(0, 6).some((_, i) => i && APPLY_TEXT.test(words.slice(0, i).join(' '))) && words.length <= 10 ? 9
      : /^apply\b/i.test(label) && words.length <= 6 ? 6 : 0;
    if (!score && /\/(apply|application|job_app)\b|applytojob/i.test(url) && words.length <= 4) score = 4;
    if (!score) return;
    if (ATS_HOST.test(hostOf(url))) score += 3;
    if (/primary|cta|apply/i.test(attr(attrs, 'class') || '')) score += 1;
    // where it sits: inside <header>/<nav>/<footer> -3, inside <main>/<article> +1 (the nearest open tag wins)
    const before = src.slice(Math.max(0, at - 20_000), at).toLowerCase();
    const last = (t) => Math.max(before.lastIndexOf(`<${t}`), -1) > before.lastIndexOf(`</${t}`);
    if (['header', 'nav', 'footer'].some(last)) score -= 3;
    else if (['main', 'article'].some(last)) score += 1;
    out.push({ url, label, score, how: samePage(url, pageUrl) ? 'same-page' : 'button' });
  };
  for (const m of src.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = attr(m[1], 'href');
    if (!href || /^(#|javascript:|mailto:|tel:)/i.test(href.trim())) continue;
    consider(href, textOf(m[2]) || textOf(attr(m[1], 'aria-label') || attr(m[1], 'title') || ''), m[1], m.index);
  }
  for (const m of src.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)) {
    const on = attr(m[1], 'onclick') || '';
    const href = attr(m[1], 'data-href') || attr(m[1], 'data-url') || attr(m[1], 'formaction')
      || (on.match(/(?:location(?:\.href)?\s*=|window\.open\()\s*['"]([^'"]+)['"]/) || [])[1];
    if (href) consider(href, textOf(m[2]) || textOf(attr(m[1], 'aria-label') || ''), m[1], m.index);
  }
  const best = out.filter((x) => x.how === 'button').sort((a, b) => b.score - a.score)[0];
  if (best && best.score >= 6) return best;
  // 4. the form is on this page: a resume upload (an "Apply" link pointing at #apply lands here too)
  if (/<form\b[\s\S]*?<input[^>]+type=["']?file[\s\S]*?<\/form>/i.test(src)) return { url: pageUrl, how: 'form', score: 8 };
  return best || null;
}

/**
 * Fetch a company job page and find its apply link: { url, how, label?, checked: 'page' } or { url: '', why }.
 * Job boards and aggregators are never fetched. A link into an ATS is checked to be a real address (no fetch of it).
 */
export async function applyLinkFromPage(pageUrl, { fetchImpl = fetch, timeoutMs = 12_000 } = {}) {
  if (!fetchable(pageUrl)) return { url: '', why: onJobBoard(pageUrl) ? 'a job board page (never read)' : 'not a public https page' };
  try {
    const res = await fetchImpl(pageUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 job-collector/1.0 (apply link)', Accept: 'text/html' }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs),
    });
    const at = res.url || pageUrl;
    if (!res.ok) return { url: '', why: `the page answered HTTP ${res.status}` };
    if (onJobBoard(at)) return { url: '', why: 'the page moved to a job board' };
    if (!/html/i.test(res.headers.get('content-type') || 'text/html')) return { url: '', why: 'not a web page' };
    const html = (await res.text()).slice(0, 800_000);
    const found = applyLinkIn(html, at);
    if (!found) return { url: '', why: 'no Apply button on the page (it may be built by scripts in the browser)' };
    return { ...found, checked: 'page' };
  } catch (e) {
    return { url: '', why: e?.name === 'TimeoutError' ? 'the page took too long' : `the page could not be read (${e.message || e})` };
  }
}
