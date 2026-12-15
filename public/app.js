(() => {
  const $ = (id) => document.getElementById(id);
  const SUGGESTIONS = ['React', 'Node', 'TypeScript', 'Next', 'Python', 'Django', 'Go', 'Java', 'Spring', 'C#', '.NET', 'Vue', 'Angular', 'PHP', 'Laravel', 'Ruby', 'Rust', 'AWS', 'Postgres', 'Docker', 'Kubernetes', 'React Native', 'Flutter'];
  const STORE_KEY = 'job-collector:last';

  let stack = [];
  let lastResult = null;

  // ---------------------------------------------------------------- stack chips
  function renderChips() {
    const box = $('chips');
    box.querySelectorAll('.chip').forEach((c) => c.remove());
    stack.forEach((s, i) => {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = s;
      const x = document.createElement('button');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${s}`);
      x.textContent = '×';
      x.onclick = () => { stack.splice(i, 1); renderChips(); };
      c.appendChild(x);
      box.insertBefore(c, $('stackInput'));
    });
    const sug = $('suggest');
    sug.innerHTML = '';
    SUGGESTIONS.filter((s) => !stack.some((t) => t.toLowerCase() === s.toLowerCase())).slice(0, 14).forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = `+ ${s}`;
      b.onclick = () => addStack(s);
      sug.appendChild(b);
    });
  }
  function addStack(raw) {
    raw.split(',').map((s) => s.trim()).filter(Boolean).forEach((s) => {
      if (stack.length < 10 && !stack.some((t) => t.toLowerCase() === s.toLowerCase())) stack.push(s);
    });
    renderChips();
  }
  $('chips').onclick = () => $('stackInput').focus();
  $('stackInput').addEventListener('keydown', (e) => {
    const v = e.target.value;
    if ((e.key === 'Enter' || e.key === ',') && v.trim()) {
      e.preventDefault();
      addStack(v);
      e.target.value = '';
    } else if (e.key === 'Enter') {
      // empty input + Enter submits the form normally
    } else if (e.key === 'Backspace' && !v && stack.length) {
      stack.pop();
      renderChips();
    }
  });
  $('stackInput').addEventListener('blur', (e) => {
    if (e.target.value.trim()) { addStack(e.target.value); e.target.value = ''; }
  });

  // ---------------------------------------------------------------- toggles
  document.querySelectorAll('#work .toggle').forEach((b) => {
    b.onclick = () => {
      b.classList.toggle('on');
      if (!document.querySelector('#work .toggle.on')) b.classList.add('on'); // keep at least one
    };
  });
  document.querySelectorAll('#match .toggle').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#match .toggle').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
    };
  });

  // ---------------------------------------------------------------- params <-> form
  function readForm() {
    const p = new URLSearchParams();
    p.set('stack', stack.join(','));
    p.set('work', [...document.querySelectorAll('#work .toggle.on')].map((b) => b.dataset.v).join(','));
    p.set('match', document.querySelector('#match .toggle.on').dataset.v);
    for (const id of ['salaryMin', 'salaryMax', 'days', 'exclude']) {
      const v = $(id).value.trim();
      if (v) p.set(id, v);
    }
    if ($('strict').checked) p.set('strict', '1');
    return p;
  }
  function fillForm(p) {
    stack = [];
    if (p.get('stack')) addStack(p.get('stack')); else renderChips();
    const work = (p.get('work') || 'remote,hybrid,onsite').split(',');
    document.querySelectorAll('#work .toggle').forEach((b) => b.classList.toggle('on', work.includes(b.dataset.v)));
    const match = p.get('match') === 'all' ? 'all' : 'any';
    document.querySelectorAll('#match .toggle').forEach((b) => b.classList.toggle('on', b.dataset.v === match));
    for (const id of ['salaryMin', 'salaryMax', 'days', 'exclude']) $(id).value = p.get(id) || '';
    $('strict').checked = p.get('strict') === '1';
  }

  // ---------------------------------------------------------------- search
  async function search(p) {
    $('formError').textContent = '';
    if (!stack.length) { $('formError').textContent = 'Add at least one technology to your stack.'; return; }
    $('go').disabled = true;
    $('loading').hidden = false;
    $('results').hidden = true;
    history.replaceState(null, '', `?${p}`);
    try { localStorage.setItem(STORE_KEY, p.toString()); } catch { /* storage unavailable */ }

    try {
      const res = await fetch(`/api/search?${p}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
      lastResult = data;
      $('csv').href = `/api/search.csv?${p}`;
      renderResults();
      $('results').hidden = false;
    } catch (e) {
      $('formError').textContent = e.message;
    } finally {
      $('go').disabled = false;
      $('loading').hidden = true;
    }
  }

  $('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('stackInput').value.trim();
    if (v) { addStack(v); $('stackInput').value = ''; }
    search(readForm());
  });

  // ---------------------------------------------------------------- results
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const k = (n) => (n == null ? '' : n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
  function salaryText(j) {
    if (j.salaryMin == null && j.salaryMax == null) return null;
    const cur = j.currency && j.currency !== 'USD' ? ` ${j.currency}` : '';
    const sym = !j.currency || j.currency === 'USD' ? '$' : '';
    if (j.salaryMin && j.salaryMax && j.salaryMin !== j.salaryMax) return `${sym}${k(j.salaryMin)} – ${sym}${k(j.salaryMax)}${cur}`;
    return `${sym}${k(j.salaryMin ?? j.salaryMax)}${cur}`;
  }
  function ago(iso) {
    if (!iso) return '';
    const d = Math.floor((Date.now() - Date.parse(iso)) / 86400000);
    if (Number.isNaN(d)) return '';
    return d <= 0 ? 'today' : d === 1 ? '1 day ago' : d < 60 ? `${d} days ago` : new Date(iso).toLocaleDateString();
  }
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');

  function renderResults() {
    const data = lastResult;
    const q = $('quick').value.trim().toLowerCase();
    let jobs = data.jobs.slice();
    if (q) jobs = jobs.filter((j) => `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q));
    const sort = $('sort').value;
    if (sort === 'newest') jobs.sort((a, b) => (Date.parse(b.postedAt) || 0) - (Date.parse(a.postedAt) || 0));
    if (sort === 'salary') jobs.sort((a, b) => (b.salaryMax ?? b.salaryMin ?? -1) - (a.salaryMax ?? a.salaryMin ?? -1));

    $('count').textContent = jobs.length;
    $('countLabel').textContent = jobs.length === 1 ? 'job' : 'jobs';
    $('fetched').textContent = q ? `(of ${data.count} matching)` : `matched out of ${data.fetched} scanned`;

    $('sources').innerHTML = data.status.map((s) => {
      if (s.skipped) return `<span class="src" title="${esc(s.skipped)}">${esc(s.source)}: skipped</span>`;
      if (!s.ok) return `<span class="src fail" title="${esc(s.error)}">${esc(s.source)}: failed</span>`;
      return `<span class="src">${esc(s.source)}: ${s.count}${s.cached ? ' (cached)' : ''}</span>`;
    }).join('');

    if (!jobs.length) {
      $('list').innerHTML = `<div class="empty">No jobs matched. Try more stack items, "Any of them", more work types, or a wider salary range.</div>`;
      return;
    }
    $('list').innerHTML = jobs.map((j) => {
      const sal = salaryText(j);
      return `<article class="job">
        <div>
          <h3><a href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">${esc(j.title)}</a></h3>
          <div class="meta">${esc(j.company || 'Unknown company')}${j.location ? ` · ${esc(j.location)}` : ''}</div>
        </div>
        <div class="right">
          <div class="salary-tag ${sal ? '' : 'none'}">${sal ? esc(sal) : 'Salary not listed'}</div>
          <div class="meta">${esc(ago(j.postedAt))}${j.postedAt ? ' · ' : ''}${esc(j.source)}</div>
        </div>
        <div class="tags">
          <span class="pill ${esc(j.workType)}">${esc(j.workType)}</span>
          ${(j.matched || []).map((m) => `<span class="pill stack">${esc(m)}</span>`).join('')}
        </div>
      </article>`;
    }).join('');
  }
  $('quick').addEventListener('input', () => lastResult && renderResults());
  $('sort').addEventListener('change', () => lastResult && renderResults());

  // ---------------------------------------------------------------- startup: URL first, then last search
  let start = new URLSearchParams(location.search);
  if (!start.get('stack')) {
    try { start = new URLSearchParams(localStorage.getItem(STORE_KEY) || ''); } catch { /* ignore */ }
  }
  fillForm(start);
  if (new URLSearchParams(location.search).get('stack')) search(readForm());
})();
