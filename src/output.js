import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

const fmtMoney = (n) => (n == null ? '' : `${Math.round(n / 1000)}k`);
export const salaryLabel = (j) =>
  j.salaryKnown
    ? `${fmtMoney(j.salaryMin)}${j.salaryMax && j.salaryMax !== j.salaryMin ? `–${fmtMoney(j.salaryMax)}` : ''} ${j.currency || ''}`.trim()
    : (j.salaryText || 'not listed');

// Text from job sites could start with = + - @ and run as a formula in Excel / Sheets: prefix it with '.
export const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export function jobsToCsv(jobs) {
  const withFit = jobs.some((j) => j.fit != null);
  const cols = ['title', 'company', 'workType', 'location', 'salary', 'matched', 'platform', 'source', 'postedAt', 'url',
    ...(withFit ? ['fit', 'missingSkills'] : [])];
  const rows = jobs.map((j) => [
    j.title, j.company, j.workType, j.location, salaryLabel(j), (j.matched || []).join(' '), j.platform, j.source, j.postedAt?.slice(0, 10), j.url,
    ...(withFit ? [j.fit, (j.missingSkills || []).join(' ')] : []),
  ].map(csvCell).join(','));
  return [cols.join(','), ...rows].join('\n');
}

/** Apply-queue items (matches) as CSV: one row per job link, with its status and dates. */
export function matchesToCsv(matches, { profile } = {}) {
  const cols = ['status', 'fit', 'title', 'company', 'location', 'workType', 'salary', 'platform', 'url',
    'matchedSkills', 'missingSkills', 'postedAt', 'foundAt', 'foundBy', 'appliedAt', 'note', ...(profile ? ['profile'] : [])];
  const rows = matches.map((m) => {
    const j = m.job || {};
    return [
      m.status, j.fit, j.title, j.company, j.location, j.workType, salaryLabel(j), j.platform || j.source, j.url,
      (j.matchedSkills || j.matched || []).join(' '), (j.missingSkills || []).join(' '),
      j.postedAt?.slice(0, 10), m.createdAt?.slice(0, 10), m.foundBy || 'search', m.appliedAt?.slice(0, 10), m.note,
      ...(profile ? [profile] : []),
    ].map(csvCell).join(',');
  });
  // BOM so Excel reads it as UTF-8 (en dashes, accented company names)
  return `\uFEFF${[cols.join(','), ...rows].join('\r\n')}\r\n`;
}

export async function writeOutputs(jobs, { outDir, formats, opts }) {
  await mkdir(outDir, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 10);
  const base = path.join(outDir, `jobs-${stamp}`);
  const written = [];

  const slim = jobs.map(({ description, ...rest }) => rest);

  if (formats.includes('json')) {
    await writeFile(`${base}.json`, JSON.stringify({ generatedAt: new Date().toISOString(), filters: opts, count: slim.length, jobs: slim }, null, 2));
    written.push(`${base}.json`);
  }

  if (formats.includes('csv')) {
    await writeFile(`${base}.csv`, jobsToCsv(jobs));
    written.push(`${base}.csv`);
  }

  if (formats.includes('html')) {
    const rows = jobs.map((j) => `
      <tr data-type="${esc(j.workType)}">
        <td><a href="${esc(j.url)}" target="_blank" rel="noopener">${esc(j.title)}</a></td>
        <td>${esc(j.company)}</td>
        <td><span class="pill ${esc(j.workType)}">${esc(j.workType)}</span></td>
        <td>${esc(j.location)}</td>
        <td>${esc(salaryLabel(j))}</td>
        <td>${esc(j.matched.join(', '))}</td>
        <td>${esc(j.postedAt?.slice(0, 10) || '')}</td>
        <td class="muted">${esc(j.platform || j.source)}</td>
      </tr>`).join('');
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Jobs ${stamp}</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;color:#1f2328}
h1{font-size:20px;margin:0 0 4px} .muted{color:#6b7280}
table{border-collapse:collapse;width:100%;margin-top:16px}
th,td{padding:8px 10px;border-bottom:1px solid #e5e7eb;text-align:left;vertical-align:top}
th{background:#f9fafb;font-weight:600;position:sticky;top:0}
a{color:#2563eb;text-decoration:none} a:hover{text-decoration:underline}
.pill{padding:2px 8px;border-radius:10px;font-size:12px}
.remote{background:#dcfce7}.hybrid{background:#fef3c7}.onsite{background:#e0e7ff}
input{padding:6px 10px;width:280px;border:1px solid #d1d5db;border-radius:6px}
</style></head><body>
<h1>${slim.length} jobs for ${esc(opts.stack.join(', '))}</h1>
<div class="muted">Work type: ${esc(opts.workTypes.join(', '))} · Salary: ${esc(opts.salaryMin ?? 'any')} – ${esc(opts.salaryMax ?? 'any')} · ${esc(new Date().toLocaleString())}</div>
<p><input id="q" placeholder="Filter by title, company, location…"></p>
<table><thead><tr><th>Title</th><th>Company</th><th>Type</th><th>Location</th><th>Salary</th><th>Matched</th><th>Posted</th><th>Site</th></tr></thead>
<tbody id="rows">${rows}</tbody></table>
<script>
document.getElementById('q').addEventListener('input', e => {
  const q = e.target.value.toLowerCase();
  for (const tr of document.querySelectorAll('#rows tr'))
    tr.style.display = tr.textContent.toLowerCase().includes(q) ? '' : 'none';
});
</script></body></html>`;
    await writeFile(`${base}.html`, html);
    written.push(`${base}.html`);
  }

  return written;
}
