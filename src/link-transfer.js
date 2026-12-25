// Export and import a member's job links (JSON or CSV). Importing never adds a job they already have in any of their
// profiles (same link, or same title + company), nor one twice from the same file; imported jobs land in the chosen
// profile's apply queue as new, fitted to that profile. Statuses, notes, letters and descriptions are not exported.

import { getDb } from './store.js';
import { normalizeUrl, boardJobKey, platformOf, detectWorkType } from './normalize.js';
import { queueJobs } from './autopilot.js';
import { refitJob } from './tailor.js';
import { UserError } from './options.js';

export const MAX_IMPORT = 1000;
export const COLUMNS = ['title', 'company', 'url', 'companyUrl', 'location', 'workType', 'salaryMin', 'salaryMax', 'currency',
  'salaryText', 'postedAt', 'platform', 'source', 'status', 'foundAt', 'profile'];
const titleKey = (j) => `${j.title}|${j.company}`.toLowerCase().replace(/\s+/g, ' ');

/** A member's links as export rows (newest first). */
export function exportRows(matches, profilesById = new Map()) {
  return [...matches].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || '')).map((m) => {
    const j = m.job || {};
    return {
      title: j.title || '', company: j.company || '', url: j.url || '', companyUrl: j.companyUrl || '', location: j.location || '',
      workType: j.workType || '', salaryMin: j.salaryMin ?? '', salaryMax: j.salaryMax ?? '', currency: j.currency || '',
      salaryText: j.salaryText || '', postedAt: j.postedAt || '', platform: j.platform || '', source: j.via || j.source || '', logo: j.logo || '',
      status: m.status || '', foundAt: m.createdAt || '', profile: profilesById.get(m.profileId)?.label || '',
    };
  });
}

/** The export file: { format, version, exportedAt, links } as JSON. */
export const exportJson = (rows) => `${JSON.stringify({ format: 'job-collector-links', version: 1, exportedAt: new Date().toISOString(), count: rows.length, links: rows }, null, 2)}\n`;

const cell = (v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // spreadsheet formulas never run from a cell
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const exportCsv = (rows) => `${[COLUMNS.join(','), ...rows.map((r) => COLUMNS.map((c) => cell(r[c])).join(','))].join('\r\n')}\r\n`;

/** RFC 4180 CSV -> rows of cells. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') quoted = false; else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(cur); cur = '';
      if (row.some((x) => x !== '')) rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.some((x) => x !== '')) rows.push(row);
  return rows;
}

const str = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const link = (v) => { const s = str(v, 2000).replace(/^'/, ''); try { const u = new URL(s); return /^https?:$/.test(u.protocol) ? u.href : ''; } catch { return ''; } };
const num = (v) => { const n = Number(String(v ?? '').replace(/[$,\s]/g, '')); return v !== '' && v != null && Number.isFinite(n) && n > 0 ? n : null; };

/** One imported row as a job ({} fields from our export or any file with title + url columns), or null. */
export function importedJob(r) {
  const title = str(r.title ?? r.Title ?? r['job title'] ?? r.position, 200).replace(/^'/, '');
  const url = link(r.url ?? r.URL ?? r.link ?? r['job url'] ?? r.Link);
  if (!title || !url) return null;
  const company = str(r.company ?? r.Company ?? r.employer, 120).replace(/^'/, '');
  const location = str(r.location ?? r.Location, 120).replace(/^'/, '');
  const wt = str(r.workType ?? r['work type'], 10).toLowerCase();
  const posted = str(r.postedAt ?? r.posted, 40);
  return {
    source: 'import', via: str(r.source, 30), id: `import:${normalizeUrl(url)}`, title, company, url,
    companyUrl: link(r.companyUrl), location,
    workType: ['remote', 'hybrid', 'onsite'].includes(wt) ? wt : detectWorkType({ title, location }),
    salaryMin: num(r.salaryMin), salaryMax: num(r.salaryMax), currency: str(r.currency, 5), salaryText: str(r.salaryText, 80),
    postedAt: posted && !Number.isNaN(Date.parse(posted)) ? new Date(posted).toISOString() : null,
    platform: platformOf(url), tags: [], description: '', ...(link(r.logo) && { logo: link(r.logo) }),
  };
}

/**
 * The jobs in an uploaded file: our JSON export (or a JSON array of links), or CSV with a header row naming at least
 * title and url. Returns { jobs, invalid }.
 */
export function parseLinks(text) {
  const t = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!t) throw new UserError('The file is empty.');
  let rows;
  if (t.startsWith('{') || t.startsWith('[')) {
    let d;
    try { d = JSON.parse(t); } catch { throw new UserError('That JSON file could not be read.'); }
    rows = Array.isArray(d) ? d : Array.isArray(d?.links) ? d.links : null;
    if (!rows) throw new UserError('No "links" list in that JSON file: use a file exported from Job Collector.');
    rows = rows.filter((x) => x && typeof x === 'object');
  } else {
    const [head, ...body] = parseCsv(t);
    const cols = (head || []).map((h) => h.trim());
    const lower = cols.map((h) => h.toLowerCase());
    if (!lower.includes('url') && !lower.includes('link') && !lower.includes('job url')) throw new UserError('The CSV needs a header row with at least "title" and "url" columns.');
    rows = body.map((cells) => Object.fromEntries(cols.map((c, i) => [/^(url|title|company|location|link|source)$/i.test(c) ? c.toLowerCase() : c, cells[i] ?? ''])));
  }
  if (rows.length > MAX_IMPORT) throw new UserError(`At most ${MAX_IMPORT} links at a time: split the file.`);
  const jobs = [];
  let invalid = 0;
  for (const r of rows) { const j = importedJob(r); if (j) jobs.push(j); else invalid++; }
  return { jobs, invalid };
}

/**
 * Add jobs to a profile's queue, leaving out every job the member already has in ANY of their profiles (link, or
 * title + company) and repeats within the file. Returns { added, duplicates, blocked, matches }.
 */
export function importJobs(user, profile, jobs, { reason = 'import' } = {}) {
  const { matches } = getDb();
  const known = new Set();
  const owner = profile.userId || user.id; // the profile owner's links (an admin may import for someone)
  for (const m of matches.filter((x) => x.userId === owner)) {
    known.add(m.urlKey); known.add(m.titleKey);
    const id = boardJobKey(m.job?.url);
    if (id) known.add(id);
  }
  const fresh = [];
  let duplicates = 0;
  for (const j of jobs) {
    const keys = [normalizeUrl(j.url), titleKey(j), boardJobKey(j.url)].filter(Boolean);
    if (keys.some((k) => known.has(k))) { duplicates++; continue; }
    keys.forEach((k) => known.add(k));
    fresh.push(refitJob(profile, { job: j, description: j.description || '' }));
  }
  // best fit first, like a search
  fresh.sort((a, b) => (b.fit || 0) - (a.fit || 0));
  const { added } = queueJobs(profile, fresh, { reason });
  return { added: added.length, duplicates, blocked: fresh.length - added.length, matches: added };
}
