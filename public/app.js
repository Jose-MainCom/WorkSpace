(() => {
  const $ = (id) => document.getElementById(id);
  const SUGGESTIONS = ['React', 'Node', 'TypeScript', 'Next', 'Python', 'Django', 'Go', 'Java', 'Spring', 'C#', '.NET', 'Vue', 'Angular', 'PHP', 'Laravel', 'Ruby', 'Rust', 'AWS', 'Postgres', 'Docker', 'Kubernetes', 'React Native', 'Flutter'];
  const STORE_KEY = 'job-collector:last';

  let stack = [];
  let titles = [];
  let lastResult = null;

  // ---------------------------------------------------------------- job title chips (a job's title must hold one)
  function renderTitles() {
    const box = $('titleChips');
    box.querySelectorAll('.chip').forEach((c) => c.remove());
    titles.forEach((t, i) => {
      const c = document.createElement('span');
      c.className = 'chip';
      c.textContent = t;
      const x = document.createElement('button');
      x.type = 'button';
      x.setAttribute('aria-label', `Remove ${t}`);
      x.textContent = '×';
      x.onclick = () => { titles.splice(i, 1); renderTitles(); };
      c.appendChild(x);
      box.insertBefore(c, $('titleInput'));
    });
    // with titles, the stack only narrows the search (jobs must also name one of the skills)
    $('stackReq').textContent = titles.length ? 'optional: jobs must also mention one' : 'required without job titles';
    $('stackReq').className = titles.length ? 'opt' : 'req';
  }
  function addTitles(raw) {
    String(raw).split(/[,;\n]/).map((s) => s.replace(/\s+/g, ' ').trim().slice(0, 80)).filter(Boolean).forEach((t) => {
      if (titles.length < 10 && !titles.some((x) => x.toLowerCase() === t.toLowerCase())) titles.push(t);
    });
    renderTitles();
  }
  $('titleChips').onclick = () => $('titleInput').focus();
  $('titleInput').addEventListener('keydown', (e) => {
    const v = e.target.value;
    if ((e.key === 'Enter' || e.key === ',') && v.trim()) {
      e.preventDefault();
      addTitles(v);
      e.target.value = '';
    } else if (e.key === 'Backspace' && !v && titles.length) {
      titles.pop();
      renderTitles();
    }
  });
  $('titleInput').addEventListener('blur', (e) => {
    if (e.target.value.trim()) { addTitles(e.target.value); e.target.value = ''; }
  });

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
    if (typeof renderResume === 'function' && resume) renderResume();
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
  document.querySelectorAll('#platforms .toggle').forEach((b) => {
    b.onclick = () => { b.classList.toggle('on'); updatePlatformNote(); };
  });
  $('platformsOnly').addEventListener('change', () => updatePlatformNote());
  // Search depth: standard / wide (+ Google) / deep (+ Google per skill and job site)
  const DEPTH_HINT = {
    standard: 'Job boards and company career sites.',
    wide: '+ Google: LinkedIn, Indeed, ZipRecruiter, Dice, career sites.',
    deep: '+ every skill searched on ZipRecruiter, Indeed and LinkedIn one by one. Most links, most credits.',
  };
  const depth = () => document.querySelector('#depth .toggle.on')?.dataset.v || 'standard';
  function setDepth(d) {
    document.querySelectorAll('#depth .toggle').forEach((b) => b.classList.toggle('on', b.dataset.v === d));
    $('depthHint').textContent = DEPTH_HINT[d] || '';
    updatePlatformNote();
  }
  document.querySelectorAll('#depth .toggle').forEach((b) => { b.onclick = () => setDepth(b.dataset.v); });
  document.querySelectorAll('#match .toggle').forEach((b) => {
    b.onclick = () => {
      document.querySelectorAll('#match .toggle').forEach((x) => x.classList.remove('on'));
      b.classList.add('on');
    };
  });

  // ---------------------------------------------------------------- resume -> skills + fit
  // Only the detected skills and years are kept (in this browser); the resume itself is not.
  const RESUME_KEY = 'job-collector:resume';
  let resume = null; // { title, skills: [{ name, display }], years, level }
  const lc = (s) => String(s).toLowerCase();
  const inStack = (sk) => stack.some((t) => [lc(sk.name), lc(sk.display)].includes(lc(t)));

  function resumeMsg(text, isErr = false) {
    $('resumeMsg').textContent = text;
    $('resumeMsg').className = `site-msg${isErr ? ' err' : ''}`;
  }
  function renderResume() {
    $('resumeInfo').hidden = !resume;
    $('stackHint').textContent = resume ? 'filled from your resume; click skills below to add or remove' : '';
    if (!resume) return;
    $('resumeTitle').textContent = resume.title;
    $('resumeSkills').innerHTML = resume.skills.map((sk, i) =>
      `<button type="button" class="pill ${inStack(sk) ? 'in' : ''}" data-i="${i}" title="${inStack(sk) ? 'In your search stack: click to remove' : 'Click to add to your search stack'}">${esc(sk.display)}</button>`).join('');
  }
  $('resumeSkills').addEventListener('click', (e) => {
    const i = e.target.closest('[data-i]')?.dataset.i;
    if (i == null) return;
    const sk = resume.skills[i];
    if (inStack(sk)) stack = stack.filter((t) => ![lc(sk.name), lc(sk.display)].includes(lc(t)));
    else if (stack.length >= 10) { resumeMsg('The search stack holds up to 10 skills. Remove one first.', true); return; }
    else stack.push(sk.display);
    renderChips();
  });
  function saveResume() {
    try {
      if (resume) localStorage.setItem(RESUME_KEY, JSON.stringify(resume)); else localStorage.removeItem(RESUME_KEY);
    } catch { /* storage unavailable */ }
  }
  function useResume(r) {
    resume = {
      title: `${r.skills.length} skills found${r.years != null ? ` · ${r.years} years · ${r.level}` : ''}${r.contact?.name ? ` — ${r.contact.name}` : ''}`,
      skills: r.skills.slice(0, 60).map((x) => ({ name: x.name, display: x.display })),
      years: r.years,
    };
    stack = [];
    addStack(r.skills.slice(0, 10).map((x) => x.display).join(','));
    $('years').value = r.years ?? '';
    $('fitOn').checked = true;
    saveResume();
    renderResume();
    resumeMsg(`Your top ${Math.min(10, r.skills.length)} skills are in the search stack. Jobs will be ranked by how well they fit you.`);
  }
  async function parseResume(body) {
    resumeMsg('Reading your resume…');
    try {
      const res = await fetch('/api/resume/parse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
      useResume(d);
      $('resumePaste').hidden = true;
    } catch (err) {
      resumeMsg(err.message, true);
    }
  }
  function readFile(file) {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { resumeMsg('That file is over 5 MB. Upload a smaller PDF or paste the text.', true); return; }
    const fr = new FileReader();
    fr.onload = () => parseResume({ filename: file.name, data: String(fr.result).replace(/^data:[^,]*,/, '') });
    fr.onerror = () => resumeMsg('Could not read that file.', true);
    fr.readAsDataURL(file);
  }
  $('resumeFile').addEventListener('change', (e) => { readFile(e.target.files[0]); e.target.value = ''; });
  $('resumePasteToggle').onclick = () => { $('resumePaste').hidden = !$('resumePaste').hidden; if (!$('resumePaste').hidden) $('resumeTextIn').focus(); };
  $('resumePasteGo').onclick = () => {
    const text = $('resumeTextIn').value.trim();
    if (text) parseResume({ text }); else resumeMsg('Paste your resume text first.', true);
  };
  $('resumeClear').onclick = () => { resume = null; saveResume(); renderResume(); resumeMsg(''); };
  const box = $('resumeBox');
  box.addEventListener('dragover', (e) => { e.preventDefault(); box.classList.add('drag'); });
  box.addEventListener('dragleave', () => box.classList.remove('drag'));
  box.addEventListener('drop', (e) => { e.preventDefault(); box.classList.remove('drag'); readFile(e.dataTransfer.files[0]); });

  // ---------------------------------------------------------------- params <-> form
  function readForm() {
    const p = new URLSearchParams();
    if (titles.length) p.set('titles', titles.join(','));
    p.set('stack', stack.join(','));
    p.set('work', [...document.querySelectorAll('#work .toggle.on')].map((b) => b.dataset.v).join(','));
    p.set('match', document.querySelector('#match .toggle.on').dataset.v);
    for (const id of ['salaryMin', 'salaryMax', 'days', 'exclude']) {
      const v = $(id).value.trim();
      if (v) p.set(id, v);
    }
    if ($('strict').checked) p.set('strict', '1');
    if ($('platformsOnly').checked) p.set('platformsOnly', '1');
    if (depth() !== 'standard') p.set('depth', depth());
    p.set('country', $('country').value || pendingCountry); // region list may still be loading
    const plats = [...document.querySelectorAll('#platforms .toggle.on')].map((b) => b.dataset.v);
    p.set('platforms', plats.length ? plats.join(',') : 'none');
    if (resume && $('fitOn').checked) {
      p.set('fit', '1');
      p.set('known', resume.skills.map((x) => x.name).join(','));
      if (/^\d{1,2}$/.test($('years').value.trim())) p.set('years', $('years').value.trim());
      if ($('minFit').value) p.set('minFit', $('minFit').value);
    }
    return p;
  }
  function fillForm(p) {
    stack = [];
    if (p.get('stack')) addStack(p.get('stack')); else renderChips();
    titles = [];
    if (p.get('titles')) addTitles(p.get('titles')); else renderTitles();
    const work = (p.get('work') || 'remote,hybrid,onsite').split(',');
    document.querySelectorAll('#work .toggle').forEach((b) => b.classList.toggle('on', work.includes(b.dataset.v)));
    const match = p.get('match') === 'all' ? 'all' : 'any';
    document.querySelectorAll('#match .toggle').forEach((b) => b.classList.toggle('on', b.dataset.v === match));
    for (const id of ['salaryMin', 'salaryMax', 'days', 'exclude']) $(id).value = p.get(id) || '';
    $('strict').checked = p.get('strict') === '1';
    $('platformsOnly').checked = p.get('platformsOnly') === '1';
    setDepth(['wide', 'deep'].includes(p.get('depth')) ? p.get('depth') : p.get('deep') === '1' ? 'deep' : p.get('wide') === '1' ? 'wide' : 'standard');
    pendingCountry = p.get('country') || 'us';
    $('country').value = pendingCountry;
    $('country').onchange = () => { pendingCountry = $('country').value; };
    const plats = (p.get('platforms') || 'ziprecruiter,indeed,jobright,linkedin,lensa').split(',');
    document.querySelectorAll('#platforms .toggle').forEach((b) => b.classList.toggle('on', plats.includes(b.dataset.v)));
    updatePlatformNote();
    // resume fit: from this browser's saved resume skills, or from a shared link's "known" list
    try { resume = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null'); } catch { resume = null; }
    const known = (p.get('known') || '').split(',').filter(Boolean);
    if (!resume && known.length) resume = { title: `${known.length} skills from a resume`, skills: known.map((n) => ({ name: n, display: n })), years: null };
    $('fitOn').checked = !resume || p.get('fit') === '1' || !p.get('stack');
    $('years').value = p.get('years') || resume?.years || '';
    $('minFit').value = p.get('minFit') || '';
    renderResume();
  }

  // ---------------------------------------------------------------- regions + which link sources the server has keys for
  let pendingCountry = 'us';
  let linkSources = null; // [{ name, enabled, linksTo, keyHint }]
  fetch('/api/regions').then((r) => r.json()).then((regions) => {
    $('country').innerHTML = Object.entries(regions)
      .map(([code, name]) => `<option value="${esc(code)}">${esc(name)}</option>`).join('');
    $('country').value = pendingCountry;
  }).catch(() => {});
  fetch('/api/sources').then((r) => r.json()).then((list) => {
    linkSources = list.filter((s) => s.linksTo);
    updatePlatformNote();
  }).catch(() => {});

  function updatePlatformNote() {
    if (!linkSources) return;
    const wanted = [...document.querySelectorAll('#platforms .toggle.on')].map((b) => b.dataset.v);
    const usable = (s) => s.enabled && (!s.wideOnly || depth() !== 'standard');
    const missing = wanted.filter((p) => !linkSources.some((s) => usable(s) && s.linksTo.includes(p)));
    const webReady = linkSources.some((s) => s.wideOnly && s.enabled);
    const note = $('platformNote');
    if (!missing.length) { note.hidden = true; return; }
    const names = missing.map((p) => PLATFORM_NAMES[p] || p).join(', ');
    note.hidden = false;
    note.textContent = (webReady && depth() === 'standard'
      ? `Pick "Wider" or "Deep" search depth to get ${names} links through Google. `
      : `${names} links need a search API key. Add your own free SerpApi or Brave key in Settings → Gmail & account `
        + `(then pick "Wider" or "Deep"), or the administrator can set one for everyone. These sites don't allow scraping. `)
      + ($('platformsOnly').checked
        ? 'With "Only show jobs…" on, you will get no results from them until a key is set.'
        : 'Until then you get company career sites and remote job boards.');
  }

  // ---------------------------------------------------------------- search
  async function search(p) {
    $('formError').textContent = '';
    if (!stack.length && !titles.length) { $('formError').textContent = 'Add a job title or a technology to search for.'; return; }
    $('go').disabled = true;
    $('loading').hidden = false;
    $('loadingText').textContent = {
      deep: 'Deep search: job boards, then Google for every skill on ZipRecruiter, Indeed, LinkedIn and career sites… this can take up to a minute.',
      wide: 'Wider search: job boards plus Google (LinkedIn, Indeed, ZipRecruiter, career sites)… this can take up to a minute.',
    }[p.get('depth')] || 'Searching job boards… the first search can take up to 30 seconds. Repeat searches are cached.';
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
    const t = $('titleInput').value.trim();
    if (t) { addTitles(t); $('titleInput').value = ''; }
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
  const PLATFORM_NAMES = { indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', jobright: 'Jobright', linkedin: 'LinkedIn', lensa: 'Lensa', glassdoor: 'Glassdoor', dice: 'Dice', builtin: 'Built In', wellfound: 'Wellfound', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee' };
  const siteName = (j) => PLATFORM_NAMES[j.platform] || j.platform || j.source;

  function renderResults() {
    const data = lastResult;
    const q = $('quick').value.trim().toLowerCase();
    // jobs you applied to before (any profile) are hidden unless you ask to see them
    const applied = data.jobs.filter((j) => j.appliedBefore).length;
    $('appliedToggle').hidden = !applied;
    $('appliedToggle').textContent = showApplied ? `Hide the ${applied} you applied to before` : `${applied} you applied to before are hidden (show them)`;
    let jobs = data.jobs.filter((j) => showApplied || !j.appliedBefore);
    if (q) jobs = jobs.filter((j) => `${j.title} ${j.company} ${j.location}`.toLowerCase().includes(q));
    const sort = $('sort').value;
    if (sort === 'newest') jobs.sort((a, b) => (Date.parse(b.postedAt) || 0) - (Date.parse(a.postedAt) || 0));
    if (sort === 'salary') jobs.sort((a, b) => (b.salaryMax ?? b.salaryMin ?? -1) - (a.salaryMax ?? a.salaryMin ?? -1));
    if (sort === 'fit') jobs.sort((a, b) => (b.fit ?? -1) - (a.fit ?? -1));
    const hasFit = data.jobs.some((j) => j.fit != null);
    $('sortFit').hidden = !hasFit;

    $('count').textContent = jobs.length;
    $('countLabel').textContent = jobs.length === 1 ? 'job' : 'jobs';
    $('fetched').textContent = q ? `(of ${data.count - (showApplied ? 0 : applied)} matching)` : `matched out of ${data.fetched} scanned`;

    const SOURCE_LABEL = { boards: 'company boards', websearch: 'Google search', fantastic: 'Active Jobs DB', jooble: 'Jooble', apify: 'Apify' };
    $('sources').innerHTML = data.status.map((s) => {
      const label = SOURCE_LABEL[s.source] || s.source;
      if (s.skipped && s.source === 'websearch' && /wider/.test(s.skipped)) return `<span class="src" title="${esc(s.skipped)}">Google search: pick Wider or Deep</span>`;
      if (s.skipped) return `<span class="src" title="${esc(s.skipped)}">${esc(label)}: skipped</span>`;
      if (s.pending) return `<span class="src" title="${esc(s.error)}">${esc(label)}: loading…</span>`;
      if (!s.ok) return `<span class="src fail" title="${esc(s.error)}">${esc(label)}: failed</span>`;
      return `<span class="src" title="${esc(s.note || '')}">${esc(label)}: ${s.count}${s.note ? ` · ${esc(s.note.split(' company')[0])}` : ''}${s.cached ? ' (cached)' : ''}</span>`;
    }).join('');

    if (!jobs.length) {
      $('list').innerHTML = applied && !showApplied && !q
        ? `<div class="empty">Every job found is one you applied to before (${applied}). Try other job titles or skills, or a wider search.</div>`
        : `<div class="empty">No jobs matched. Try more job titles or stack items, "Any of them", more work types, or a wider salary range.</div>`;
      return;
    }
    $('list').innerHTML = jobs.map((j) => {
      const sal = salaryText(j);
      const fit = j.fit == null ? '' : `<span class="fit ${j.fit >= 70 ? 'hi' : j.fit >= 40 ? 'mid' : 'lo'}" title="Share of the skills this job asks for that are on your resume">${j.fit}% fit</span>`;
      const gaps = j.fit == null ? '' : [
        j.missingSkills?.length ? `You may lack: ${j.missingSkills.join(', ')}` : 'You have every skill it mentions',
        ...(j.fitNotes || []),
      ].join(' · ');
      return `<article class="job">
        <div>
          <h3>${fit}<a href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">${esc(j.title)}</a></h3>
          <div class="meta">${esc(j.company || 'Unknown company')}${j.location ? ` · ${esc(j.location)}` : ''}</div>
        </div>
        <div class="right">
          <div class="salary-tag ${sal ? '' : 'none'}">${sal ? esc(sal) : 'Salary not listed'}</div>
          <div class="meta">${esc(ago(j.postedAt))}${j.postedAt ? ' · ' : ''}<span class="site ${esc(j.platform)}" title="found via ${esc(j.source)}">${esc(siteName(j))}</span></div>
        </div>
        <div class="tags">
          <span class="pill ${esc(j.workType)}">${esc(j.workType)}</span>
          ${j.appliedBefore ? '<span class="pill applied-before" title="You applied to this job before (in one of your profiles)">✓ applied before</span>' : ''}
          ${j.matchedTitle ? `<span class="pill title" title="Its title matches this job title">${esc(j.matchedTitle)}</span>` : ''}
          ${(j.matchedSkills || j.matched || []).map((m) => `<span class="pill stack">${esc(m)}</span>`).join('')}
        </div>
        ${gaps ? `<div class="missing">${esc(gaps)}</div>` : ''}
      </article>`;
    }).join('');
  }
  $('quick').addEventListener('input', () => lastResult && renderResults());
  let showApplied = false;
  $('appliedToggle').addEventListener('click', () => { showApplied = !showApplied; if (lastResult) renderResults(); });

  // ---------------------------------------------------------------- job sites (company boards DB)
  let sites = [];
  const ATS_LABEL = { greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee' };
  function siteMsg(text, isErr = false) {
    $('siteMsg').textContent = text;
    $('siteMsg').className = `site-msg${isErr ? ' err' : ''}`;
  }
  async function loadSites() {
    try {
      const res = await fetch('/api/sites');
      const d = await res.json();
      sites = d.sites || [];
      $('sitesSummary').textContent = `${d.enabled} boards · ${d.techJobs.toLocaleString()} tech jobs at last check`;
      renderSites();
    } catch { $('sitesSummary').textContent = 'could not load'; }
  }
  function renderSites() {
    const q = $('siteFilter').value.trim().toLowerCase();
    const list = q ? sites.filter((s) => `${s.company} ${s.id}`.toLowerCase().includes(q)) : sites;
    $('siteRows').innerHTML = list.map((s) => {
      const status = !s.enabled ? `off${s.lastError ? `: ${s.lastError}` : ''}` : s.lastError ? `error: ${s.lastError}` : s.lastChecked ? `ok · ${ago(s.lastChecked)}` : 'not checked yet';
      return `<tr class="${s.enabled ? '' : 'off'}">
        <td>${esc(s.company || s.token)}</td>
        <td><a href="${esc(safeUrl(s.url))}" target="_blank" rel="noopener noreferrer">${esc(ATS_LABEL[s.ats] || s.ats)}</a></td>
        <td class="num">${s.jobs ?? '–'}</td>
        <td>${esc(s.addedBy || '')}</td>
        <td title="${esc(s.lastError || '')}">${esc(status)}</td>
        <td><button type="button" data-id="${esc(s.id)}" aria-label="Remove ${esc(s.company || s.id)}" title="Remove">×</button></td>
      </tr>`;
    }).join('') || '<tr><td colspan="6" class="off">No sites.</td></tr>';
  }
  $('sitesPanel').addEventListener('toggle', () => { if ($('sitesPanel').open) loadSites(); });
  $('siteFilter').addEventListener('input', renderSites);
  $('siteRows').addEventListener('click', async (e) => {
    const id = e.target.closest('button[data-id]')?.dataset.id;
    if (!id || !confirm(`Stop checking ${id}?`)) return;
    const res = await fetch(`/api/sites?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
    siteMsg(res.ok ? `Removed ${id}.` : 'Could not remove it.', !res.ok);
    loadSites();
  });
  $('addSite').addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = $('siteInput').value.trim();
    if (!v) return;
    $('siteAdd').disabled = true;
    siteMsg(/^https?:\/\//i.test(v) ? 'Checking that board…' : `Looking for ${v} on Greenhouse, Lever, Ashby and Workable…`);
    try {
      const res = await fetch('/api/sites', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(/^https?:\/\//i.test(v) ? { url: v } : { company: v }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || `Request failed (${res.status})`);
      const added = d.added || [];
      siteMsg(added.length
        ? `Added ${added.map((s) => `${s.company || s.token} (${ATS_LABEL[s.ats]}, ${s.jobs} tech jobs)`).join(', ')}.`
        : `Already in the list: ${d.existing.map((s) => s.id).join(', ')}.`);
      $('siteInput').value = '';
      loadSites();
    } catch (err) {
      siteMsg(err.message, true);
    } finally {
      $('siteAdd').disabled = false;
    }
  });
  $('sort').addEventListener('change', () => lastResult && renderResults());

  // ---------------------------------------------------------------- startup: URL first, then last search
  let start = new URLSearchParams(location.search);
  if (!start.get('stack') && !start.get('titles')) {
    try { start = new URLSearchParams(localStorage.getItem(STORE_KEY) || ''); } catch { /* ignore */ }
  }
  fillForm(start);
  const asked = new URLSearchParams(location.search);
  if (asked.get('stack') || asked.get('titles')) search(readForm());
})();
