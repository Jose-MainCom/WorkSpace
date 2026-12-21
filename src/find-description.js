// Full descriptions for queued jobs that came with only a snippet: LinkedIn / Indeed / ZipRecruiter links, Google
// results, Gmail alerts. Those sites' pages are never read (their terms forbid it). Instead the SAME job is looked up
// where reading it is allowed:
//   1. the company's own job board (Greenhouse, Lever, Ashby, Workable, SmartRecruiters, Recruitee): free public
//      APIs. The board is found by the company's name (site DB, else guessed once), the posting by its title.
//      Its address is kept as `job.companyUrl`: applying there also works with the autofill extension.
//   2. Google for Jobs through the customer's (or the server's) JSearch or SerpApi key: one request a lookup.
//      A JSearch job is read by its id (job-details); others are searched by "title company".
// Titles must match exactly once punctuation, levels' spellings (Sr = Senior), locations and work types are set
// aside: a "Senior Backend Engineer" never gets a "Backend Engineer" or "Senior Frontend Engineer" description.

import { getJson } from './sources/http.js';
import { getStore, parseBoardUrl } from './sites.js';
import { slugCandidates, guessCompany, boardAllJobs, boardDescription } from './sources/boards.js';
import { apiKey, usage } from './sources/keys.js';

const FILLER = new Set(['remote', 'hybrid', 'onsite', 'on', 'site', 'office', 'us', 'usa', 'u', 's', 'united', 'states', 'america',
  'anywhere', 'worldwide', 'full', 'time', 'fulltime', 'part', 'contract', 'permanent', 'f', 'm', 'd', 'w', 'x', 'h', 'the', 'a', 'an',
  'and', 'of', 'for', 'in', 'at', 'to', 'with', 'job', 'opening', 'position', 'role', 'new', 'only', 'based', 'candidates', 'apply',
  'hiring', 'now', 'urgent', 'immediate', 'start']);
const SYN = { sr: 'senior', snr: 'senior', jr: 'junior', dev: 'developer', devs: 'developer', eng: 'engineer', engr: 'engineer',
  swe: 'software engineer', sde: 'software engineer', mgr: 'manager', nodejs: 'node', js: 'javascript', ts: 'typescript',
  2: 'ii', 3: 'iii', 4: 'iv', i: '' };

const words = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/&/g, ' and ').replace(/c\+\+/g, ' cplusplus ').replace(/c#/g, ' csharp ').replace(/\.net\b/g, ' dotnet ')
  .replace(/node\.js/g, ' node ').replace(/front[\s-]?end/g, 'frontend').replace(/back[\s-]?end/g, 'backend')
  .replace(/full[\s-]?stack/g, 'fullstack')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean)
  .flatMap((w) => String(SYN[w] ?? w).split(' ')).filter(Boolean);

/** Same job title? `ignore`: text whose words don't count (both locations, the company's name). */
export function sameTitle(a, b, ignore = '') {
  const skip = new Set([...FILLER, ...words(ignore)]);
  const A = new Set(words(a).filter((w) => !skip.has(w)));
  const B = new Set(words(b).filter((w) => !skip.has(w)));
  if (!A.size || A.size !== B.size) return false;
  for (const w of A) if (!B.has(w)) return false;
  return true;
}

/** Same employer? "Acme Corp" = "Acme, Inc." = "ACME"; "Acme Cloud" ≠ "Acme Health". */
export function sameCompany(a, b) {
  const x = slugCandidates(a)[0];
  const y = slugCandidates(b)[0];
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x)) && Math.abs(x.length - y.length) <= 3);
}

// several postings with the same title (one per city): the one whose location shares most words with the job's
function closest(list, job, locationOf) {
  if (list.length < 2) return list[0] || null;
  const want = new Set(words(job.location).filter((w) => !FILLER.has(w)));
  const score = (x) => words(locationOf(x)).filter((w) => want.has(w)).length;
  return [...list].sort((p, q) => score(q) - score(p))[0];
}

/** The same posting on the company's own job board: { description, url, board } or null. Free. */
/** Forms the autofill extension can fill and submit (extension/fill.js applyFormUrl). */
export const AUTO_FORM = /^https:\/\/((boards|job-boards)\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com)\//;

/**
 * The application form of a board job on its ATS's own site. A Greenhouse board shown on the company's domain
 * (stripe.com/jobs/…) has the same job and form at job-boards.greenhouse.io/<token>/jobs/<id>.
 */
export function boardFormUrl(job, site) {
  if (site?.ats === 'greenhouse') {
    const n = String(job.id || '').split(':').pop();
    if (/^\d+$/.test(n)) return `https://job-boards.greenhouse.io/${encodeURIComponent(site.token)}/jobs/${n}`;
  }
  return job.url;
}

/**
 * The same job on the company's own job board: { description, url, formUrl, board, where } or null.
 * `description: false`: only where it is (no description fetched).
 */
/**
 * Do two descriptions of "the same" job read alike? Share of the shorter text's distinctive words (≥ 5 letters) found
 * in the longer one. A board with the company's name can belong to another company with a same-titled job.
 */
export function sameText(a, b) {
  const bag = (s) => new Set(String(s || '').toLowerCase().match(/[a-z]{5,}/g) || []);
  const A = bag(a);
  const B = bag(b);
  const [small, big] = A.size <= B.size ? [A, B] : [B, A];
  if (small.size < 25) return null; // too little text to tell
  let shared = 0;
  for (const w of small) if (big.has(w)) shared++;
  return shared / small.size;
}

export async function companyBoardPosting(job, { description: wantText = true, text = '' } = {}) {
  if (!job?.company || !job?.title) return null;
  const slugs = new Set(slugCandidates(job.company));
  const find = () => getStore().list().filter((s) => s.enabled
    && (slugs.has(String(s.token).toLowerCase()) || (s.company && sameCompany(s.company, job.company))));
  let sites = find();
  if (!sites.length) { // try the name on the common ATSs (once per company; remembered in the site DB)
    await guessCompany(job.company);
    sites = find();
  }
  const known = text || job.description || '';
  for (const site of sites.slice(0, 4)) {
    const jobs = await boardAllJobs(site).catch(() => []);
    const same = jobs.filter((j) => sameTitle(j.title, job.title, `${job.location || ''} ${j.location || ''} ${job.company} ${site.company || ''}`)
      && (sameText(known, j.description) ?? 1) >= 0.35); // else: same title, another company's job
    const hit = closest(same, job, (j) => j.location);
    if (!hit) continue;
    const description = hit.description || (wantText ? await boardDescription(hit).catch(() => '') : '');
    return { description, url: hit.url, formUrl: boardFormUrl(hit, site), board: site.id, where: `${site.company || job.company}'s job board` };
  }
  return null;
}

const JSEARCH_HOST = () => process.env.JSEARCH_HOST || 'jsearch.p.rapidapi.com';
// a link to apply on the company's own site: an ATS board we know, else what JSearch marks "direct"
// the company's own application form the extension can submit, among a job's apply links ('' = none)
const formLink = (urls) => urls.find((u) => u && AUTO_FORM.test(u)) || '';
const directLink = (links) => links.find((l) => parseBoardUrl(l.url))?.url || links.find((l) => l.direct)?.url || '';

/** Is there a key for a Google for Jobs lookup (the customer's own or the server's)? */
export const googleJobsKey = (opts) => (apiKey(opts, 'JSEARCH_API_KEY') ? 'JSearch' : apiKey(opts, 'SERPAPI_KEY') ? 'SerpApi' : '');

/**
 * The job on Google for Jobs: { description, url, via } ('' description = not found) or null (no key).
 * Uses one request of the customer's JSearch or SerpApi credits (or the server's key).
 */
export async function googleJobsPosting(job, opts = {}) {
  const country = opts.country || 'us';
  const ignore = `${job.location || ''} ${job.company || ''}`;
  if (apiKey(opts, 'JSEARCH_API_KEY')) {
    const headers = { 'x-rapidapi-key': apiKey(opts, 'JSEARCH_API_KEY'), 'x-rapidapi-host': JSEARCH_HOST() };
    const req = (path, qs) => getJson(`https://${JSEARCH_HOST()}/${path}?${new URLSearchParams(qs)}`, {
      headers, timeoutMs: 30000, retries: 0, ...usage(opts, 'JSEARCH_API_KEY'),
    });
    const take = (j) => ({
      description: j.job_description || '', via: 'JSearch',
      url: directLink((j.apply_options || []).map((o) => ({ url: o.apply_link, direct: o.is_direct }))),
      form: formLink([j.job_apply_link, ...(j.apply_options || []).map((o) => o.apply_link)]),
    });
    // a job found through JSearch: read it by its id
    const id = job.source === 'jsearch' && String(job.id || '').replace(/^jsearch:/, '');
    if (id) {
      const d = await req('job-details', { job_id: id, country });
      if (d?.data?.[0]?.job_description) return take(d.data[0]);
    }
    if (!job.company || !job.title) return { description: '', via: 'JSearch' };
    const d = await req('search', { query: `${job.title} ${job.company}`, page: '1', num_pages: '1', country, date_posted: 'all' });
    const same = (d?.data || []).filter((j) => sameCompany(j.employer_name, job.company) && sameTitle(j.job_title, job.title, `${ignore} ${j.job_city || ''} ${j.job_state || ''}`));
    const hit = closest(same, job, (j) => `${j.job_city || ''} ${j.job_state || ''} ${j.job_location || ''}`);
    return hit ? take(hit) : { description: '', via: 'JSearch' };
  }
  if (apiKey(opts, 'SERPAPI_KEY')) {
    if (!job.company || !job.title) return { description: '', via: 'SerpApi' };
    const qs = new URLSearchParams({ engine: 'google_jobs', q: `${job.title} ${job.company}`, gl: country, hl: 'en', api_key: apiKey(opts, 'SERPAPI_KEY') });
    const d = await getJson(`https://serpapi.com/search.json?${qs}`, { timeoutMs: 30000, retries: 0, ...usage(opts, 'SERPAPI_KEY') });
    const same = (d?.jobs_results || []).filter((j) => sameCompany(j.company_name, job.company) && sameTitle(j.title, job.title, `${ignore} ${j.location || ''}`));
    const hit = closest(same, job, (j) => j.location);
    return hit
      ? { description: hit.description || '', via: 'SerpApi', url: directLink((hit.apply_options || []).map((o) => ({ url: o.link }))), form: formLink((hit.apply_options || []).map((o) => o.link)) }
      : { description: '', via: 'SerpApi' };
  }
  return null;
}
