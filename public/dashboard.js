(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const k = (n) => (n == null ? '' : `$${Math.round(n / 1000)}k`);
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString() : '');
  const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');
  const PLATFORM = { indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', jobright: 'Jobright', linkedin: 'LinkedIn', glassdoor: 'Glassdoor', dice: 'Dice', builtin: 'Built In', wellfound: 'Wellfound', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee' };
  const STATUS_LABEL = { new: 'New', saved: 'Saved', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', skipped: 'Skipped' };

  const STAGES = ['new', 'saved', 'applied', 'interview', 'offer'];
  const initials = (name) => String(name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join('') || '?';
  const since = (iso) => {
    if (!iso) return 'never';
    const s = (Date.now() - Date.parse(iso)) / 1000;
    if (s < 0) return `in ${Math.max(1, Math.round(-s / 3600))} h`;
    if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
    if (s < 86400) return `${Math.round(s / 3600)} h ago`;
    return `${Math.round(s / 86400)} d ago`;
  };

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  const me = await window.currentUser;

  // Page header (top bar): title, subtitle, breadcrumb links [[text, href]], extra buttons (HTML).
  function header(title, sub = '', crumbs = [], actions = '') {
    $('pageTitle').textContent = title;
    $('hello').textContent = sub;
    $('crumbs').innerHTML = crumbs.map(([t, h]) => (h ? `<a href="${esc(h)}">${esc(t)}</a>` : esc(t))).join(' / ');
    $('topActions').innerHTML = actions;
    document.title = `${title} · Job Collector`;
  }

  function flash(text, err = false, keepMs = 6000) {
    $('flash').textContent = text;
    $('flash').className = `site-msg${err ? ' err' : ''}`;
    if (text && !err && keepMs) setTimeout(() => { if ($('flash').textContent === text) flash(''); }, keepMs);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { location.href = '/login.html'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }
  const counts = () => window.refreshNavCounts?.(me);

  // ---------------------------------------------------------------- routing
  // #overview, #profiles, #edit/<id>, #queue[/<id>], #pipeline, #account, #admin
  let lastView = '';
  async function route() {
    const [view, id] = (location.hash.slice(1) || 'overview').split('/');
    document.querySelectorAll('.view').forEach((v) => { v.hidden = true; });
    if (view !== lastView) flash('');
    lastView = view;
    try {
      if (view === 'edit') { await showEditor(id); $('view-edit').hidden = false; }
      else if (view === 'queue') { $('view-queue').hidden = false; await showQueue(id); }
      else if (view === 'pipeline') { $('view-pipeline').hidden = false; await showBoard(); }
      else if (view === 'profiles') { $('view-profiles').hidden = false; await showProfiles(); }
      else if (view === 'account') { $('view-account').hidden = false; header('Gmail & account', 'Job-search API keys, Gmail job alerts, sign-in, API token and password', [['Settings']]); await showAccount(); }
      else if (view === 'admin' && me.role === 'admin') { $('view-admin').hidden = false; await showAdmin(); }
      else { $('view-overview').hidden = false; await showOverview(); }
    } catch (e) { flash(e.message, true); }
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  // Messages sent back from Google (connect / sign-in), e.g. /app.html?notice=...#account
  {
    const q = new URLSearchParams(location.search);
    if (q.get('error') || q.get('notice')) history.replaceState(null, '', `${location.pathname}${location.hash}`);
    setTimeout(() => {
      if (q.get('error')) flash(q.get('error'), true);
      else if (q.get('notice')) flash(q.get('notice'), false, 15000);
    }, 0);
  }

  const lastRunText = (run) => (!run ? 'Not searched yet'
    : run.error ? `Failed ${since(run.at)}: ${run.error}`
      : `${since(run.at)} · ${run.found} found, ${run.added} new`);
  const DEPTH_NAME = { wide: ' + Google', deep: ' + deep Google' };
  const autoDepth = (a) => a?.depth || (a?.wide ? 'wide' : 'standard');
  const autoText = (p) => (p.auto?.enabled ? `Every ${p.auto.everyHours} h${DEPTH_NAME[autoDepth(p.auto)] || ''}` : 'Off');

  // Deployment setup still missing (e.g. Vercel without Redis): admins only.
  function showSetup(setup = []) {
    document.querySelectorAll('[data-setup]').forEach((el) => {
      el.innerHTML = setup.map((w) => `<p class="note"><b>Setup:</b> ${esc(w)}</p>`).join('');
    });
  }

  // ---------------------------------------------------------------- overview
  async function showOverview() {
    if (me.role === 'admin') api('/api/admin/overview').then((o) => showSetup(o.setup)).catch(() => {});
    header('Overview', `Welcome back, ${me.name.split(' ')[0]}. Here is where every profile stands.`, [['Workspace']],
      '<a class="btn" href="/">Find jobs</a><a class="primary" href="#edit/new">+ New profile</a>');
    const { profiles } = await api('/api/profiles');
    const sum = (s) => profiles.reduce((n, p) => n + (p.counts?.[s] || 0), 0);
    const auto = profiles.filter((p) => p.auto?.enabled).length;
    const tile = (label, value, foot, href, cls = '') => `<a class="kpi ${cls}" href="${href}"><div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-foot">${foot}</div></a>`;
    $('kpis').innerHTML = [
      tile('Profiles', profiles.length, `${auto} on autopilot`, '#profiles'),
      tile('To review', sum('new'), 'new matches in the queues', '#queue', 'accent'),
      tile('Saved', sum('saved'), 'opened, not applied yet', '#queue'),
      tile('Applied', sum('applied'), 'waiting for an answer', '#pipeline'),
      tile('Interviews', sum('interview'), plural(sum('offer'), 'offer'), '#pipeline'),
    ].join('');

    // Workflow: the first step that isn't done is "current".
    const hasResume = profiles.some((p) => p.resumeText || p.knownSkills?.length);
    const searched = profiles.some((p) => p.lastRun && !p.lastRun.error);
    const applied = sum('applied') + sum('interview') + sum('offer') > 0;
    const steps = [
      { done: profiles.length > 0 && hasResume, title: 'Profile & resume', text: 'Create a profile and upload the resume: skills and contact details are read from it.',
        state: profiles.length ? `${profiles.length} profile${profiles.length === 1 ? '' : 's'}${hasResume ? ', resume read' : ', no resume yet'}` : 'Not started',
        cta: profiles.length ? '<a class="btn" href="#profiles">Manage profiles</a>' : '<a class="primary" href="#edit/new">Create profile</a>' },
      { done: searched, title: 'Find jobs', text: 'Search now, or let autopilot search on a schedule. Job boards, Google, LinkedIn, Indeed and Gmail alerts.',
        state: searched ? `${auto} on autopilot` : 'No search yet',
        cta: profiles.length ? `<a class="btn" href="#queue/${esc(profiles[0].id)}">Search now</a>` : '<a class="btn" href="/">Try a search</a>' },
      { done: applied, title: 'Review & apply', text: 'Open each match, copy the cover letter and answers, apply on the job site, then mark it applied.',
        state: `${sum('new')} waiting for review`, cta: '<a class="btn" href="#queue">Open queue</a>' },
      { done: sum('interview') + sum('offer') > 0, title: 'Track applications', text: 'Move applications through interview and offer on the board.',
        state: `${sum('applied')} applied · ${plural(sum('interview'), 'interview')}`, cta: '<a class="btn" href="#pipeline">Open board</a>' },
    ];
    const current = steps.findIndex((s) => !s.done);
    $('flow').innerHTML = steps.map((s, i) => `<div class="flow-step ${s.done ? 'done' : i === current ? 'current' : ''}">
        <span class="s-num">${s.done ? '✓' : i + 1}</span>
        <div class="s-title">${s.title}</div>
        <div class="s-text">${s.text}</div>
        <div class="s-state">${esc(s.state)}</div>
        ${s.cta}
      </div>`).join('');

    $('profileTable').innerHTML = profiles.map((p) => {
      const c = p.counts || {};
      const total = STAGES.reduce((n, s) => n + (c[s] || 0), 0);
      const bar = total ? STAGES.map((s) => (c[s] ? `<span class="f-${s}" style="width:${(c[s] / total) * 100}%" title="${STATUS_LABEL[s]}: ${c[s]}"></span>` : '')).join('') : '';
      return `<tr>
        <td><a href="#queue/${esc(p.id)}"><b>${esc(p.label)}</b></a><div class="meta">${esc(p.fullName)}</div></td>
        <td><span class="dot ${p.auto?.enabled ? 'on' : ''}"></span>${esc(autoText(p))}</td>
        <td class="${p.lastRun?.error ? 'error' : 'meta'}">${esc(lastRunText(p.lastRun))}</td>
        <td><div class="funnel">${bar}</div></td>
        <td class="num">${c.new || 0}</td><td class="num">${c.applied || 0}</td><td class="num">${c.interview || 0}</td>
        <td><a class="btn small" href="#queue/${esc(p.id)}">Queue</a></td>
      </tr>`;
    }).join('') || '<tr><td colspan="8" class="off">No profiles yet. <a href="#edit/new">Create the first one</a>: upload a resume and the rest is filled in.</td></tr>';
  }

  // ---------------------------------------------------------------- profiles list
  async function showProfiles() {
    header('Profiles & resume', 'Step 1: who you are searching for, and what they want', [['Workflow'], ['1 · Profiles']]);
    const { profiles } = await api('/api/profiles');
    if (!profiles.length) {
      $('profileList').innerHTML = '<div class="empty" style="grid-column:1/-1"><strong>No profiles yet</strong>Create one with the candidate\'s resume and the skills to search for.<br><a class="primary" href="#edit/new">+ New profile</a></div>';
      return;
    }
    $('profileList').innerHTML = profiles.map((p) => {
      const c = p.counts || {};
      const owner = me.role === 'admin' && p.userId !== me.id ? ' · customer profile' : '';
      return `<article class="panel profile-card">
        <div class="pc-head">
          <span class="avatar">${esc(initials(p.fullName))}</span>
          <div style="min-width:0">
            <h3 style="margin:0"><a href="#queue/${esc(p.id)}" style="color:inherit;text-decoration:none">${esc(p.label)}</a></h3>
            <div class="meta">${esc(p.fullName)} · ${esc(p.workTypes.join(' / '))} · ${esc(p.country.toUpperCase())}${owner}</div>
          </div>
        </div>
        <div class="pc-skills">${p.skills.map((s) => `<span class="pill stack">${esc(s)}</span>`).join('')}</div>
        <div class="pc-stats">
          <div><b>${c.new || 0}</b><span>New</span></div><div><b>${c.applied || 0}</b><span>Applied</span></div>
          <div><b>${c.interview || 0}</b><span>Interview</span></div><div><b>${c.offer || 0}</b><span>Offer</span></div>
        </div>
        <div class="pc-foot">
          <div class="meta"><span class="dot ${p.lastRun?.error ? 'bad' : p.auto?.enabled ? 'on' : ''}"></span>Autopilot ${esc(autoText(p).toLowerCase())} · last search ${esc(lastRunText(p.lastRun).toLowerCase())}</div>
          <a class="primary" href="#queue/${esc(p.id)}">Open queue</a>
          <a class="btn" href="#edit/${esc(p.id)}">Edit</a>
        </div>
      </article>`;
    }).join('');
  }
  $('newProfile').onclick = () => { location.hash = 'edit/new'; };

  // ---------------------------------------------------------------- profile editor
  let regionsLoaded = false;
  async function loadRegions() {
    if (regionsLoaded) return;
    const regions = await api('/api/regions');
    $('pCountry').innerHTML = Object.entries(regions).filter(([c]) => c !== 'any')
      .map(([c, n]) => `<option value="${esc(c)}">${esc(n)}</option>`).join('');
    regionsLoaded = true;
  }
  document.querySelectorAll('#pWork .toggle').forEach((b) => {
    b.onclick = () => {
      b.classList.toggle('on');
      if (!document.querySelector('#pWork .toggle.on')) b.classList.add('on');
    };
  });

  let editing = null;
  let editingResumeText = ''; // resume text kept with the profile (not shown in the form)
  async function showEditor(id) {
    await loadRegions();
    $('formError').textContent = '';
    let p = { country: 'us', days: 7, workTypes: ['remote', 'hybrid', 'onsite'], auto: { enabled: false, everyHours: 6, maxPerRun: 25 }, links: {}, answers: {}, skills: [], exclude: [], platforms: [] };
    if (id && id !== 'new') p = (await api(`/api/profiles/${encodeURIComponent(id)}`)).profile;
    editing = id && id !== 'new' ? p.id : null;
    $('editTitle').textContent = editing ? `Edit: ${p.label}` : 'New profile';
    header(editing ? p.label : 'New profile', editing ? 'Edit the candidate, what to search for and autopilot' : 'Start with the resume: most fields fill themselves in',
      [['Workflow'], ['1 · Profiles', '#profiles'], [editing ? 'Edit' : 'New']],
      editing ? `<a class="btn" href="#queue/${esc(p.id)}">Open queue</a>` : '');
    $('deleteProfile').hidden = !editing;
    const set = (el, v) => { $(el).value = v ?? ''; };
    set('pLabel', p.label); set('pFullName', p.fullName); set('pEmail', p.email); set('pPhone', p.phone);
    set('pLocation', p.location); set('pHeadline', p.headline); set('pYears', p.yearsExperience); set('pSummary', p.summary);
    set('pLinkedin', p.links?.linkedin); set('pGithub', p.links?.github); set('pPortfolio', p.links?.portfolio); set('pResume', p.links?.resume);
    set('pSkills', (p.skills || []).join(', ')); set('pMatch', p.match || 'any'); set('pCountry', p.country || 'us');
    set('pKnown', (p.knownSkills || []).join(', ')); set('pMinFit', String(p.minFit || 0));
    editingResumeText = p.resumeText || '';
    $('pResumeMsg').textContent = '';
    set('pDays', String(p.days || 7)); set('pSalMin', p.salaryMin); set('pSalMax', p.salaryMax);
    set('pExclude', (p.exclude || []).join(', ')); set('pPlatforms', (p.platforms || []).join(', '));
    set('aAuth', p.answers?.workAuthorization); set('aSponsor', p.answers?.needsSponsorship); set('aRelocate', p.answers?.willingToRelocate);
    set('aNotice', p.answers?.noticePeriod); set('aSalary', p.answers?.salaryExpectation); set('aExtra', p.answers?.extra);
    set('pCover', p.coverLetter || '');
    $('autoOn').checked = Boolean(p.auto?.enabled);
    $('autoDepth').value = autoDepth(p.auto);
    set('autoEvery', String(p.auto?.everyHours || 6)); set('autoMax', p.auto?.maxPerRun || 25);
    document.querySelectorAll('#pWork .toggle').forEach((b) => b.classList.toggle('on', (p.workTypes || []).includes(b.dataset.v)));
  }

  function readEditor() {
    const v = (id) => $(id).value.trim();
    return {
      label: v('pLabel'), fullName: v('pFullName'), email: v('pEmail'), phone: v('pPhone'), location: v('pLocation'),
      headline: v('pHeadline'), yearsExperience: v('pYears'), summary: v('pSummary'),
      links: { linkedin: v('pLinkedin'), github: v('pGithub'), portfolio: v('pPortfolio'), resume: v('pResume') },
      skills: v('pSkills'), match: v('pMatch'), country: v('pCountry'), days: Number(v('pDays')),
      knownSkills: v('pKnown'), minFit: Number(v('pMinFit')), resumeText: editingResumeText,
      workTypes: [...document.querySelectorAll('#pWork .toggle.on')].map((b) => b.dataset.v),
      salaryMin: v('pSalMin'), salaryMax: v('pSalMax'), exclude: v('pExclude'), platforms: v('pPlatforms'),
      answers: {
        workAuthorization: v('aAuth'), needsSponsorship: v('aSponsor'), willingToRelocate: v('aRelocate'),
        noticePeriod: v('aNotice'), salaryExpectation: v('aSalary'), extra: v('aExtra'),
      },
      coverLetter: $('pCover').value,
      auto: { enabled: $('autoOn').checked, everyHours: Number(v('autoEvery')), maxPerRun: Number(v('autoMax')), depth: $('autoDepth').value },
    };
  }

  // Fill from resume: empty fields get the resume's values; skills and years always follow the resume.
  function fillFromResume(r) {
    const filled = [];
    const fill = (id, value, label) => {
      if (value == null || value === '' || $(id).value.trim()) return;
      $(id).value = value;
      filled.push(label);
    };
    fill('pFullName', r.contact?.name, 'name'); fill('pEmail', r.contact?.email, 'email'); fill('pPhone', r.contact?.phone, 'phone');
    fill('pLocation', r.contact?.location, 'location'); fill('pHeadline', r.headline, 'headline'); fill('pSummary', r.summary, 'summary');
    fill('pLinkedin', r.contact?.linkedin, 'LinkedIn'); fill('pGithub', r.contact?.github, 'GitHub');
    if (!$('pLabel').value.trim() && r.skills.length) $('pLabel').value = `${r.skills.slice(0, 2).map((x) => x.display).join(' + ')} roles`;
    $('pSkills').value = r.skills.slice(0, 10).map((x) => x.display).join(', ');
    $('pKnown').value = r.skills.slice(10, 60).map((x) => x.display).join(', ');
    if (r.years != null) $('pYears').value = r.years;
    editingResumeText = r.text || '';
    $('pResumeMsg').className = 'site-msg';
    $('pResumeMsg').textContent = `Found ${r.skills.length} skills${r.years != null ? `, ${r.years} years (${r.level})` : ''}.`
      + ` Top 10 went into Skills, the rest into Other skills.${filled.length ? ` Also filled: ${filled.join(', ')}.` : ''} Check them, then save.`;
  }
  $('pResumeFile').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const msg = (t, err) => { $('pResumeMsg').textContent = t; $('pResumeMsg').className = `site-msg${err ? ' err' : ''}`; };
    if (file.size > 5 * 1024 * 1024) { msg('That file is over 5 MB.', true); return; }
    msg('Reading the resume…');
    const fr = new FileReader();
    fr.onload = async () => {
      try {
        fillFromResume(await api('/api/resume/parse', { method: 'POST', body: { filename: file.name, data: String(fr.result).replace(/^data:[^,]*,/, '') } }));
      } catch (err) { msg(err.message, true); }
    };
    fr.onerror = () => msg('Could not read that file.', true);
    fr.readAsDataURL(file);
  });

  document.querySelectorAll('.toc a').forEach((a) => {
    a.onclick = (e) => { e.preventDefault(); $(a.dataset.sec).scrollIntoView({ behavior: 'smooth', block: 'start' }); };
  });

  $('profileForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('formError').textContent = '';
    try {
      const body = readEditor();
      const { profile } = editing
        ? await api(`/api/profiles/${encodeURIComponent(editing)}`, { method: 'PUT', body })
        : await api('/api/profiles', { method: 'POST', body });
      flash(`Saved "${profile.label}".${profile.auto.enabled ? ' Autopilot will search for it shortly.' : ''}`);
      location.hash = `queue/${profile.id}`;
    } catch (err) { $('formError').textContent = err.message; }
  });

  $('deleteProfile').onclick = async () => {
    if (!editing || !confirm('Delete this profile and its whole apply queue?')) return;
    try {
      await api(`/api/profiles/${encodeURIComponent(editing)}`, { method: 'DELETE' });
      flash('Profile deleted.');
      location.hash = 'profiles';
    } catch (err) { flash(err.message, true); }
  };

  // ---------------------------------------------------------------- apply queue (review & apply)
  let queueProfile = null;
  let queueStatus = 'new';
  let profileCache = [];
  async function showQueue(id) {
    if (!id) {
      // #queue with no profile: the last one opened, else the first.
      profileCache = (await api('/api/profiles')).profiles;
      if (!profileCache.length) {
        header('Review & apply', 'Step 3: the jobs found for each profile', [['Workflow'], ['3 · Review & apply']]);
        $('queueInfo').textContent = '';
        $('queueTabs').innerHTML = '';
        $('queueProfileSel').innerHTML = '';
        $('queueCsv').hidden = true;
        $('queueFilters').hidden = true;
        $('queueList').innerHTML = '<div class="empty"><strong>No profiles yet</strong>The apply queue fills up once a profile has searched.<br><a class="primary" href="#edit/new">+ New profile</a></div>';
        return;
      }
      const last = localStorage.getItem('jc.queueProfile');
      const pick = profileCache.find((x) => x.id === last) || profileCache[0];
      history.replaceState(null, '', `#queue/${pick.id}`);
      id = pick.id;
    }
    if (queueProfile?.id !== id) queueStatus = 'new';
    queueProfile = (await api(`/api/profiles/${encodeURIComponent(id)}`)).profile;
    localStorage.setItem('jc.queueProfile', id);
    const p = queueProfile;
    $('queueTitle').textContent = `Apply queue: ${p.label}`;
    header(p.label, `Step 3: review the matches for ${p.fullName}, apply on the job site, then mark them`, [['Workflow'], ['3 · Review & apply', '#queue'], [p.label]]);
    if (!profileCache.some((x) => x.id === p.id)) profileCache = (await api('/api/profiles')).profiles;
    $('queueProfileSel').innerHTML = profileCache.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('');
    $('queueProfileSel').value = p.id;
    $('queueEdit').href = `#edit/${p.id}`;
    $('queueCsv').hidden = false;
    $('queueFilters').hidden = false;
    updateCsvLink();
    const run = p.lastRun;
    $('queueInfo').innerHTML = `<span class="dot ${run?.error ? 'bad' : p.auto?.enabled ? 'on' : ''}"></span>`
      + esc(`${p.skills.join(', ')} · ${p.workTypes.join('/')} · ${p.country.toUpperCase()} · `
      + (p.auto?.enabled ? `autopilot every ${p.auto.everyHours} h, next ${when(p.nextRunAt)}` : 'autopilot off')
      + (run ? ` · last search ${when(run.at)}${run.error ? ` (failed: ${run.error})` : `: ${run.added} new`}` : ''));
    const c = p.counts || {};
    $('queueTabs').innerHTML = `<div class="stages" role="tablist">${STAGES.map((s) =>
      `<button type="button" class="stage ${s === queueStatus ? 'on' : ''}" data-v="${s}" role="tab"><span class="st-label">${STATUS_LABEL[s]}</span><span class="st-count">${c[s] || 0}</span></button>`).join('')}</div>
      <div class="substages">${['skipped', 'rejected', ''].map((s) =>
      `<button type="button" class="toggle ${s === queueStatus ? 'on' : ''}" data-v="${s}">${s ? `${STATUS_LABEL[s]} (${c[s] || 0})` : 'Everything'}</button>`).join('')}</div>`;
    $('queueTabs').querySelectorAll('[data-v]').forEach((b) => { b.onclick = () => { queueStatus = b.dataset.v; showQueue(p.id); }; });
    await loadMatches();
  }
  $('queueProfileSel').addEventListener('change', () => { location.hash = `queue/${$('queueProfileSel').value}`; });

  const NEXT_STEP = { new: 'Open it, then apply on the job site', saved: 'Apply, then mark it applied', applied: 'Waiting for an answer', interview: 'Interviewing', offer: 'Offer received' };

  // ---------------------------------------------------------------- queue search and filters
  // Filtered on the server (queue-filter.js), so the CSV export downloads exactly what is listed. The filters
  // stay set while you switch stages and profiles.
  const WORK_TYPES = ['remote', 'hybrid', 'onsite'];
  const qf = { q: '', platform: '', work: [], minFit: '', salary: '', since: '', sort: 'best' };
  const filtersOn = () => Boolean(qf.q.trim() || qf.platform || qf.work.length || qf.minFit || qf.salary || qf.since);
  function queueParams() {
    const ps = new URLSearchParams();
    if (queueStatus) ps.set('status', queueStatus);
    if (qf.q.trim()) ps.set('q', qf.q.trim());
    if (qf.platform) ps.set('platform', qf.platform);
    if (qf.work.length) ps.set('work', qf.work.join(','));
    for (const key of ['minFit', 'salary', 'since']) if (qf[key]) ps.set(key, qf[key]);
    if (qf.sort !== 'best') ps.set('sort', qf.sort);
    return ps;
  }
  function updateCsvLink() {
    const ps = queueParams();
    $('queueCsv').href = `/api/profiles/${encodeURIComponent(queueProfile.id)}/matches.csv${String(ps) ? `?${ps}` : ''}`;
    $('queueCsv').title = filtersOn() ? 'Download the jobs listed below (with your filters) as a spreadsheet (CSV)'
      : `Download the ${queueStatus ? `"${STATUS_LABEL[queueStatus]}"` : 'whole queue\'s'} job links as a spreadsheet (CSV)`;
  }

  // The search words, highlighted in titles, companies, places and skills (escaped piece by piece).
  let hlRe = null;
  function setHighlight() {
    const words = [];
    for (const [, neg, phrase, word] of qf.q.toLowerCase().matchAll(/(-?)(?:"([^"]+)"|(\S+))/g)) {
      const t = (phrase ?? word).trim();
      if (!neg && t && t !== '-') words.push(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    }
    hlRe = words.length ? new RegExp(`(${words.sort((a, b) => b.length - a.length).join('|')})`, 'gi') : null;
  }
  const hl = (text) => (!hlRe ? esc(text) : String(text ?? '').split(hlRe).map((part, i) => (i % 2 ? `<mark class="hl">${esc(part)}</mark>` : esc(part))).join(''));

  function renderFacets(f, matched, total) {
    // job sites: every site in this stage, most first (the selected one stays even at 0)
    const sites = Object.entries(f.platform).sort((a, b) => b[1] - a[1]);
    if (qf.platform && !f.platform[qf.platform]) sites.push([qf.platform, 0]);
    $('qfSite').innerHTML = `<option value="">All job sites (${total})</option>`
      + sites.map(([site, n]) => `<option value="${esc(site)}">${esc(PLATFORM[site] || site)} (${n})</option>`).join('');
    $('qfSite').value = qf.platform;
    $('qfWork').innerHTML = WORK_TYPES.map((w) => `<button type="button" class="toggle ${qf.work.includes(w) ? 'on' : ''}" data-w="${w}" aria-pressed="${qf.work.includes(w)}">`
      + `${w[0].toUpperCase()}${w.slice(1)}<span class="n">${f.workType[w] || 0}</span></button>`).join('');
    $('qfFit').hidden = !f.withFit && !qf.minFit;
    for (const id of ['qfSite', 'qfFit', 'qfSalary', 'qfSince']) $(id).classList.toggle('on', Boolean($(id).value));
    const where = queueStatus ? `in ${STATUS_LABEL[queueStatus]}` : 'in the whole queue';
    $('qfCount').innerHTML = filtersOn()
      ? `<b>${matched}</b> of ${plural(total, 'job')} ${esc(where)} match`
      : `${plural(total, 'job')} ${esc(where)}`;
    $('qfClear').hidden = !filtersOn();
  }

  let qfTimer;
  let loadSeq = 0;
  const reload = (delay = 0) => {
    clearTimeout(qfTimer);
    qfTimer = setTimeout(() => { updateCsvLink(); loadMatches().catch((err) => flash(err.message, true)); }, delay);
  };
  $('qfText').addEventListener('input', () => { qf.q = $('qfText').value; reload(250); });
  $('qfText').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('qfText').value) { e.preventDefault(); $('qfText').value = ''; qf.q = ''; reload(); }
  });
  $('queueFilters').addEventListener('submit', (e) => { e.preventDefault(); qf.q = $('qfText').value; reload(); });
  for (const [id, key] of [['qfSite', 'platform'], ['qfFit', 'minFit'], ['qfSalary', 'salary'], ['qfSince', 'since'], ['qfSort', 'sort']]) {
    $(id).addEventListener('change', () => { qf[key] = $(id).value; reload(); });
  }
  $('qfWork').addEventListener('click', (e) => {
    const b = e.target.closest('[data-w]');
    if (!b) return;
    const w = b.dataset.w;
    qf.work = qf.work.includes(w) ? qf.work.filter((x) => x !== w) : [...qf.work, w];
    reload();
  });
  function clearFilters() {
    Object.assign(qf, { q: '', platform: '', work: [], minFit: '', salary: '', since: '' });
    for (const id of ['qfText', 'qfFit', 'qfSalary', 'qfSince']) $(id).value = '';
    reload();
  }
  $('qfClear').onclick = clearFilters;
  // "/" jumps to the search box (when not typing somewhere else)
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || $('view-queue').hidden || $('queueFilters').hidden) return;
    if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    $('qfText').focus();
  });

  let matchesById = {};
  async function loadMatches() {
    const seq = ++loadSeq;
    const ps = queueParams();
    const data = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/matches${String(ps) ? `?${ps}` : ''}`);
    if (seq !== loadSeq) return; // a newer search started meanwhile
    const { matches, facets: f, matched, total } = data;
    setHighlight();
    renderFacets(f, matched, total);
    matchesById = Object.fromEntries(matches.map((m) => [m.id, m]));
    if (!matches.length) {
      const msg = total && filtersOn()
        ? `<strong>No jobs match these filters</strong>${plural(total, 'job')} in this stage. Try fewer words or another filter.<br><button type="button" class="btn" data-act="clear-filters">Clear filters</button>`
        : {
          new: '<strong>Nothing new to review</strong>Click "Search now" for a deep search, or turn on autopilot in the profile.',
          saved: '<strong>No saved jobs</strong>Jobs you open from "New" move here until you mark them applied.',
          applied: '<strong>No applications yet</strong>After applying on the job site, click "Mark applied".',
        }[queueStatus] || '<strong>Nothing here</strong>';
      $('queueList').innerHTML = `<div class="empty">${msg}</div>`;
      return;
    }
    const more = matched > matches.length ? `<p class="meta spaced">Showing the first ${matches.length} of ${matched}. Narrow the search to see the rest.</p>` : '';
    $('queueList').innerHTML = matches.map((m) => {
      const j = m.job;
      const sal = j.salaryMin || j.salaryMax ? `${k(j.salaryMin)}${j.salaryMax && j.salaryMax !== j.salaryMin ? `–${k(j.salaryMax)}` : ''}` : '';
      return `<article class="job" data-id="${esc(m.id)}">
        <div>
          <h3>${j.fit != null ? `<span class="fit ${j.fit >= 70 ? 'hi' : j.fit >= 40 ? 'mid' : 'lo'}" title="Share of the skills this job asks for that the profile has">${j.fit}% fit</span>` : ''}<a href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">${hl(j.title)}</a></h3>
          <div class="meta">${hl(j.company || '')}${j.location ? ` · ${hl(j.location)}` : ''} · ${esc(PLATFORM[j.platform] || j.platform || j.source)} · found ${esc(day(m.createdAt))}</div>
        </div>
        <div class="right">
          <div class="salary-tag ${sal ? '' : 'none'}">${sal || 'Salary not listed'}</div>
          <div class="meta"><span class="pill status-${esc(m.status)}">${esc(STATUS_LABEL[m.status] || m.status)}</span>${m.appliedAt ? ` · applied ${esc(day(m.appliedAt))}` : ''}</div>
        </div>
        <div class="tags">
          <span class="pill ${esc(j.workType)}">${esc(j.workType)}</span>
          ${m.foundBy === 'gmail' ? `<span class="pill alert" title="From a job-alert email in your Gmail">${esc(PLATFORM[j.platform] || j.platform)} alert</span>` : ''}
          ${(j.matchedSkills || j.matched || []).map((s) => `<span class="pill stack">${hl(s)}</span>`).join('')}
          ${j.missingSkills?.length ? `<span class="muted">lacks ${esc(j.missingSkills.join(', '))}</span>` : ''}
        </div>
        <div class="tags actions-row">
          <a class="btn" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">Open job ↗</a>
          <button type="button" class="btn" data-act="copy">Copy cover letter</button>
          <button type="button" class="btn" data-act="packet">Application details</button>
          ${['new', 'saved'].includes(m.status) ? '<button type="button" class="btn good" data-act="applied">✓ Mark applied</button>' : ''}
          ${m.status === 'new' ? '<button type="button" class="btn ghost" data-act="skip">Skip</button>' : ''}
          <span class="meta">${esc(NEXT_STEP[m.status] || '')}</span>
          <select data-act="status" aria-label="Status">${Object.entries(STATUS_LABEL).map(([s, l]) => `<option value="${s}" ${s === m.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
        </div>
        <div class="packet" hidden></div>
      </article>`;
    }).join('') + more;
  }

  async function setStatus(id, status) {
    await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
    flash(`Marked as ${STATUS_LABEL[status]}.`);
    counts();
    await showQueue(queueProfile.id);
  }

  async function copy(text) {
    try { await navigator.clipboard.writeText(text); flash('Copied.'); } catch { flash('Copy failed; select the text and copy it by hand.', true); }
  }

  $('queueList').addEventListener('click', async (e) => {
    const el = e.target.closest('[data-act]');
    if (!el || el.tagName === 'SELECT') return;
    const card = e.target.closest('.job');
    const m = matchesById[card?.dataset.id];
    if (!m) return;
    const act = el.dataset.act;
    try {
      if (act === 'open' && m.status === 'new') {
        api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { status: 'saved' } }).catch(() => {});
      } else if (act === 'copy') {
        await copy(m.packet.coverLetter);
      } else if (act === 'packet') {
        const box = card.querySelector('.packet');
        if (!box.hidden) { box.hidden = true; return; }
        const rows = Object.entries(m.packet.fields).filter(([, v]) => v)
          .map(([label, v]) => `<tr><th>${esc(label)}</th><td>${esc(v)}</td><td><button type="button" class="btn small" data-copy="${esc(v)}">Copy</button></td></tr>`).join('');
        box.innerHTML = `<table class="site-table packet-table">${rows}</table>
          <h4>Cover letter</h4><textarea rows="10" readonly>${esc(m.packet.coverLetter)}</textarea>
          ${m.packet.extra ? `<h4>Other answers</h4><pre>${esc(m.packet.extra)}</pre>` : ''}`;
        box.hidden = false;
      } else if (act === 'applied') {
        await setStatus(m.id, 'applied');
      } else if (act === 'skip') {
        await setStatus(m.id, 'skipped');
      }
    } catch (err) { flash(err.message, true); }
  });
  $('queueList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (b) copy(b.dataset.copy);
    if (e.target.closest('[data-act="clear-filters"]')) clearFilters();
  });
  $('queueList').addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'status') return;
    const id = e.target.closest('.job')?.dataset.id;
    try { await setStatus(id, e.target.value); } catch (err) { flash(err.message, true); }
  });

  $('runNow').onclick = async () => {
    $('runNow').disabled = true;
    flash('Deep search: job boards, then Google for every skill on ZipRecruiter, Indeed, LinkedIn and career sites… this can take up to a minute.', false, 0);
    try {
      const { run } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/run`, { method: 'POST', body: {} });
      const web = run.sources?.find((x) => x.source === 'websearch');
      const webText = !web ? ''
        : web.ok ? ` Google search: ${web.count} job pages (${web.note}).`
          : web.pending ? ' Google search is still loading: its jobs come with the next run.'
            : /API key/.test(web.skipped || '') ? ' Google search is off: set SERPER_API_KEY (or BRAVE_API_KEY / SERPAPI_KEY) on the server.'
              : web.error ? ` Google search failed: ${web.error}` : '';
      const pending = (run.sources || []).filter((x) => x.pending && x.source !== 'websearch').map((x) => x.source);
      const sites = Object.entries(run.byPlatform || {}).sort((a, b) => b[1] - a[1]).slice(0, 6)
        .map(([k, n]) => `${PLATFORM[k] || k} ${n}`).join(', ');
      flash(`Found ${run.found} matching jobs${sites ? ` (${sites})` : ''}, ${run.added} new in the queue.${webText}`
        + (pending.length ? ` Still loading: ${pending.join(', ')} (next run picks them up).` : ''), false, 20000);
      queueStatus = 'new';
      counts();
      await showQueue(queueProfile.id);
    } catch (err) { flash(err.message, true); } finally { $('runNow').disabled = false; }
  };

  // ---------------------------------------------------------------- pipeline board (track applications)
  const COLUMNS = [
    { key: 'saved', label: 'Saved', color: '#38bdf8' },
    { key: 'applied', label: 'Applied', color: '#a78bfa' },
    { key: 'interview', label: 'Interview', color: '#facc15' },
    { key: 'offer', label: 'Offer', color: '#22c55e' },
    { key: 'rejected', label: 'Closed', color: '#94a3b8' },
  ];
  let boardItems = {};
  async function showBoard() {
    header('Track applications', 'Step 4: every application from Saved to Offer, across your profiles', [['Workflow'], ['4 · Track applications']]);
    const { profiles } = await api('/api/profiles');
    const sel = $('boardProfile');
    const keep = sel.value;
    sel.innerHTML = '<option value="">All profiles</option>' + profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    sel.value = profiles.some((p) => p.id === keep) ? keep : '';
    const shown = sel.value ? profiles.filter((p) => p.id === sel.value) : profiles;
    const lists = await Promise.all(shown.map((p) =>
      api(`/api/profiles/${encodeURIComponent(p.id)}/matches?status=${COLUMNS.map((c) => c.key).join(',')}&limit=500`)
        .then((r) => r.matches.map((m) => ({ ...m, profileLabel: p.label })))));
    const all = lists.flat().sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    boardItems = Object.fromEntries(all.map((m) => [m.id, m]));
    $('board').innerHTML = COLUMNS.map((col) => {
      const items = all.filter((m) => m.status === col.key);
      return `<div class="col" data-status="${col.key}">
        <div class="col-head"><span><i style="background:${col.color}"></i>${col.label}</span><span class="c-count">${items.length}</span></div>
        ${items.map((m) => `<div class="card" draggable="true" data-id="${esc(m.id)}">
            <a class="c-title" href="${esc(safeUrl(m.job.url))}" target="_blank" rel="noopener noreferrer">${esc(m.job.title)}</a>
            <div class="c-meta">${esc(m.job.company || '')}${m.job.location ? ` · ${esc(m.job.location)}` : ''}</div>
            <div class="c-meta">${esc(PLATFORM[m.job.platform] || m.job.platform || m.job.source || '')}${shown.length > 1 ? ` · ${esc(m.profileLabel)}` : ''}${m.appliedAt ? ` · applied ${esc(day(m.appliedAt))}` : ''}</div>
            <div class="c-foot">
              ${m.job.fit != null ? `<span class="fit ${m.job.fit >= 70 ? 'hi' : m.job.fit >= 40 ? 'mid' : 'lo'}">${m.job.fit}%</span>` : '<span></span>'}
              <select data-board-status aria-label="Status">${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${v === m.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
            </div>
          </div>`).join('') || `<div class="c-empty">${col.key === 'saved' ? 'Jobs you open from the queue' : 'Drop a card here'}</div>`}
      </div>`;
    }).join('');
  }
  $('boardProfile').addEventListener('change', () => showBoard().catch((e) => flash(e.message, true)));
  async function moveCard(id, status) {
    const m = boardItems[id];
    if (!m || m.status === status) return;
    try {
      await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
      flash(`"${m.job.title}" moved to ${STATUS_LABEL[status]}.`);
      counts();
    } catch (err) { flash(err.message, true); }
    await showBoard();
  }
  $('board').addEventListener('change', (e) => {
    if (e.target.matches('[data-board-status]')) moveCard(e.target.closest('.card').dataset.id, e.target.value);
  });
  $('board').addEventListener('dragstart', (e) => {
    const card = e.target.closest('.card');
    if (!card) return;
    e.dataTransfer.setData('text/plain', card.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  $('board').addEventListener('dragend', (e) => e.target.closest('.card')?.classList.remove('dragging'));
  $('board').addEventListener('dragover', (e) => {
    const col = e.target.closest('.col');
    if (!col) return;
    e.preventDefault();
    document.querySelectorAll('.col.drop').forEach((c) => c !== col && c.classList.remove('drop'));
    col.classList.add('drop');
  });
  $('board').addEventListener('dragleave', (e) => {
    const col = e.target.closest('.col');
    if (col && !col.contains(e.relatedTarget)) col.classList.remove('drop');
  });
  $('board').addEventListener('drop', (e) => {
    const col = e.target.closest('.col');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('drop');
    moveCard(e.dataTransfer.getData('text/plain'), col.dataset.status);
  });

  // ---------------------------------------------------------------- account
  async function showAccount() {
    const [{ user }, gmail, { profiles }, { keys }] = await Promise.all([api('/api/me'), api('/api/gmail'), api('/api/profiles'), api('/api/me/keys')]);
    renderKeys(keys);
    $('tokenInfo').textContent = user.hasApiToken ? `You have a token (created ${when(user.apiTokenCreatedAt)}).` : 'No token yet.';
    $('revokeToken').hidden = !user.hasApiToken;
    $('tokenOut').hidden = true;
    // password: accounts made with Google have none until one is set
    $('pwTitle').textContent = user.hasPassword ? 'Change password' : 'Set a password (to log in without Google too)';
    $('pwCurField').hidden = !user.hasPassword;
    // Google sign-in
    $('googlePanel').hidden = !gmail.configured && !user.google;
    $('googleInfo').textContent = user.google ? `On: you can sign in with Google (${user.google.email}).` : 'Off: you sign in with your email and password.';
    $('googleLink').hidden = Boolean(user.google);
    $('googleUnlink').hidden = !user.google;
    renderGmail(gmail, profiles);
  }

  // ---------------------------------------------------------------- the customer's job-search API keys
  // One row per service: what it adds, your key's state, free credits left (where the service reports it, else
  // how many requests this service made with your key), and Add / Change, Check, Remove. Keys are never sent
  // back: the edit form starts empty and a saved key shows only its last 4 characters.
  let keysData = {};
  let keyEditing = null;
  const n0 = (x) => Number(x).toLocaleString();

  function keyQuota(k) {
    if (!k.set) {
      return k.server ? '<span class="meta">Using the service\'s key</span>' : `<span class="meta">${esc(k.free)}</span>`;
    }
    const u = k.usage || {};
    const q = u.quota;
    const parts = [];
    if (u.refusedAt) parts.push('<span class="status-bad">Key refused</span>');
    if (q && q.remaining != null) {
      const pct = q.limit ? Math.max(0, Math.min(100, Math.round((q.remaining / q.limit) * 100))) : null;
      const cls = q.remaining <= 0 || u.exhaustedAt ? 'out' : pct != null && pct < 20 ? 'low' : '';
      parts.push(`<div class="big">${n0(q.remaining)}${q.limit ? ` of ${n0(q.limit)}` : ''} left${q.period === 'month' ? ' this month' : ''}</div>`);
      if (pct != null) parts.push(`<div class="bar ${cls}"><span style="width:${pct}%"></span></div>`);
      parts.push(`<div class="meta">checked ${esc(since(q.at))}${u.calls ? ` · ${n0(u.calls)} used here` : ''}</div>`);
    } else {
      if (u.exhaustedAt) parts.push('<div class="status-bad">Credits used up or rate-limited</div>');
      const why = k.reports === 'headers' ? 'shown after the first search with it (or Check)' : `${esc(k.label)} doesn't report what's left`;
      parts.push(`<div class="big">${n0(u.calls || 0)} used here</div>`);
      parts.push(`<div class="meta">${u.since ? `since ${esc(day(u.since))} · ` : ''}${why}</div>`);
      parts.push(`<div class="meta">${esc(k.free)}</div>`);
    }
    return parts.join('');
  }

  function keyStateCell(k) {
    if (k.set) {
      const tail = Object.values(k.hint).filter(Boolean).map((h) => `…${h}`).join(' / ');
      return `<span class="pill ok">Your key${tail ? ` ${esc(tail)}` : ''}</span>`
        + `<div class="meta">${k.updatedAt ? `saved ${esc(day(k.updatedAt))}` : 'saved'}${k.usage?.lastUsedAt ? ` · last used ${esc(since(k.usage.lastUsedAt))}` : ''}</div>`;
    }
    if (k.unreadable) return '<span class="pill bad">Enter it again</span><div class="meta">the server\'s secret changed</div>';
    return `<span class="pill">Not set</span>${k.server ? '<div class="meta">the service has one</div>' : ''}`;
  }

  function renderKeys(keys) {
    keysData = keys;
    const head = '<div class="key-row head" role="row"><div role="columnheader">Service</div><div role="columnheader">Your key</div>'
      + '<div role="columnheader">Free credits left</div><div role="columnheader"><span class="sr-only">Actions</span></div></div>';
    $('keyList').innerHTML = head + Object.entries(keys).map(([service, k]) => {
      const link = k.url ? ` · <a href="${esc(safeUrl(k.url))}" target="_blank" rel="noopener noreferrer">get a key</a>` : '';
      const edit = keyEditing === service ? `
        <form class="key-edit" data-service="${esc(service)}" autocomplete="off">
          <div class="row">${Object.entries(k.fields).map(([f, label]) => `
            <div class="field"><label for="key-${esc(service)}-${esc(f)}">${esc(k.label)} ${esc(label)}</label>
              <input id="key-${esc(service)}-${esc(f)}" data-field="${esc(f)}" type="password" autocomplete="off" spellcheck="false"
                placeholder="${k.set ? 'Paste a new one to replace the saved one' : `Paste your ${esc(label)}`}" required></div>`).join('')}
          </div>
          <div class="actions"><button class="primary" type="submit">Save</button><button class="btn" type="button" data-act="cancel">Cancel</button>
            <span class="meta">Free: ${esc(k.free)}</span></div>
        </form>` : '';
      return `<div class="key-row" role="row" data-service="${esc(service)}">
        <div class="key-name" role="cell"><b>${esc(k.label)}</b><div class="meta">${esc(k.adds)}${link}</div></div>
        <div class="key-state" role="cell">${keyStateCell(k)}</div>
        <div class="key-quota" role="cell">${keyQuota(k)}</div>
        <div class="key-actions" role="cell">
          <button type="button" class="btn small" data-act="edit">${k.set || k.unreadable ? 'Change' : 'Add key'}</button>
          ${k.set ? '<button type="button" class="btn small" data-act="check" title="Checks the key with one small request and updates the credits left">Check</button>' : ''}
          ${k.set || k.unreadable ? '<button type="button" class="btn small danger" data-act="remove">Remove</button>' : ''}
        </div>
        ${edit}
      </div>`;
    }).join('');
    if (keyEditing) $('keyList').querySelector('.key-edit input')?.focus();
  }

  $('keyList').addEventListener('click', async (e) => {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const service = btn.closest('[data-service]').dataset.service;
    const k = keysData[service];
    const act = btn.dataset.act;
    if (act === 'edit') { keyEditing = keyEditing === service ? null : service; renderKeys(keysData); return; }
    if (act === 'cancel') { keyEditing = null; renderKeys(keysData); return; }
    if (act === 'check') {
      btn.disabled = true;
      flash(`Checking your ${k.label} key…`, false, 0);
      try {
        const r = await api('/api/me/keys/test', { method: 'POST', body: { service } });
        renderKeys(r.keys);
        flash(r.note, false, 12000);
      } catch (err) {
        flash(err.message, true);
        renderKeys((await api('/api/me/keys')).keys);
      }
      return;
    }
    if (act === 'remove') {
      if (!confirm(`Remove your ${k.label} key from this service?`)) return;
      const body = { [service]: Object.fromEntries(Object.keys(k.fields).map((f) => [f, ''])) };
      try { keyEditing = null; renderKeys((await api('/api/me/keys', { method: 'PUT', body })).keys); flash(`${k.label} key removed.`); } catch (err) { flash(err.message, true); }
    }
  });
  $('keyList').addEventListener('submit', async (e) => {
    e.preventDefault();
    const form = e.target.closest('.key-edit');
    const { service } = form.dataset;
    const values = Object.fromEntries([...form.querySelectorAll('input[data-field]')].map((i) => [i.dataset.field, i.value.trim()]));
    try {
      const { keys } = await api('/api/me/keys', { method: 'PUT', body: { [service]: values } });
      keyEditing = null;
      renderKeys(keys);
      flash(`${keys[service].label} key saved. Your searches use it from now on. Click Check to test it.`, false, 10000);
    } catch (err) { flash(err.message, true); }
  });

  // ---------------------------------------------------------------- Gmail job alerts
  function renderGmail(g, profiles) {
    $('gmailOff').hidden = g.configured || g.connected;
    $('gmailNew').hidden = !g.configured || g.connected;
    $('gmailOn').hidden = !g.connected;
    if (!g.connected) return;
    const mine = profiles.filter((p) => p.userId === me?.id);
    $('gmailEmail').textContent = g.email;
    const ok = g.status === 'ok';
    $('gmailState').innerHTML = ok ? `<span class="status-ok">connected</span> · checked every ${g.everyHours} h`
      : `<span class="status-bad">needs reconnecting</span> ${esc(g.error || '')}`;
    $('gmailReconnect').hidden = ok;
    $('gmailSync').disabled = !ok;
    $('gmailProfile').innerHTML = (g.profileId ? '' : '<option value="">Choose a profile…</option>')
      + mine.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    $('gmailProfile').value = g.profileId || '';
    const l = g.lastSync;
    $('gmailLast').textContent = !mine.length ? 'Create a profile first: alert jobs go into a profile\'s apply queue.'
      : !l ? 'Not imported yet.'
        : l.error ? `Last import ${when(l.at)} failed: ${l.error}`
          : `Last import ${when(l.at)}: ${l.alerts} alert emails, ${l.jobs} jobs, ${l.added} new in the queue.`;
  }
  $('gmailProfile').addEventListener('change', async () => {
    try { await api('/api/gmail', { method: 'PUT', body: { profileId: $('gmailProfile').value } }); flash('Saved: alert jobs go to this profile.'); } catch (err) { flash(err.message, true); }
  });
  $('gmailSync').onclick = async () => {
    $('gmailSync').disabled = true;
    flash('Reading your job-alert emails…', false, 0);
    try {
      const { sync } = await api('/api/gmail/sync', { method: 'POST', body: {} });
      flash(`${sync.alerts} alert emails, ${sync.jobs} jobs, ${sync.added} new in the queue.`, false, 15000);
    } catch (err) { flash(err.message, true); }
    showAccount();
  };
  $('gmailDisconnect').onclick = async () => {
    if (!confirm('Disconnect Gmail? The service stops reading your job alerts and Google access is revoked. Jobs already imported stay in the queue.')) return;
    try { await api('/api/gmail', { method: 'DELETE' }); flash('Gmail disconnected.'); } catch (err) { flash(err.message, true); }
    showAccount();
  };
  $('googleUnlink').onclick = async () => {
    try { await api('/api/me/google', { method: 'DELETE' }); flash('Google sign-in removed.'); } catch (err) { flash(err.message, true); }
    showAccount();
  };
  $('newToken').onclick = async () => {
    if (!confirm('Create a new token? Any old token stops working.')) return;
    try {
      const { token } = await api('/api/me/token', { method: 'POST', body: {} });
      $('tokenOut').textContent = `${token}\n\nCopy it now; it won't be shown again.\nExample:\ncurl -H "Authorization: Bearer ${token}" "${location.origin}/api/profiles"`;
      $('tokenOut').hidden = false;
      $('tokenInfo').textContent = 'New token created.';
      $('revokeToken').hidden = false;
    } catch (err) { flash(err.message, true); }
  };
  $('revokeToken').onclick = async () => {
    try { await api('/api/me/token', { method: 'DELETE' }); flash('Token revoked.'); showAccount(); } catch (err) { flash(err.message, true); }
  };
  $('pwForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api('/api/me/password', { method: 'POST', body: { current: $('pwCur').value, next: $('pwNew').value } });
      $('pwForm').reset();
      flash('Password changed. Other devices were logged out.');
    } catch (err) { flash(err.message, true); }
  });
  $('logoutAll').onclick = async () => {
    await api('/api/auth/logout', { method: 'POST', body: { everywhere: true } });
    location.href = '/login.html';
  };

  // ---------------------------------------------------------------- admin
  let adminStatus = 'pending';
  async function showAdmin() {
    header('Admin', 'Approve accounts and see how the service is used', [['Settings'], ['Admin']]);
    const o = await api('/api/admin/overview');
    showSetup(o.setup);
    const tile = (label, value, foot, cls = '') => `<div class="kpi ${cls}"><div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-foot">${foot}</div></div>`;
    $('adminOverview').innerHTML = [
      tile('Waiting for approval', o.users.pending, `${plural(o.users.total, 'account')} in all`, o.users.pending ? 'accent' : ''),
      tile('Approved accounts', o.users.approved, 'can use the service'),
      tile('Profiles', o.profiles.total, `${o.profiles.autopilot} on autopilot`),
      tile('New matches', o.matches.new || 0, 'waiting for review'),
      tile('Applied', o.matches.applied || 0, `${plural(o.matches.interview || 0, 'interview')} · ${plural(o.matches.offer || 0, 'offer')}`),
    ].join('');
    $('adminTabs').querySelectorAll('.toggle').forEach((b) => {
      b.classList.toggle('on', b.dataset.v === adminStatus);
      b.onclick = () => { adminStatus = b.dataset.v; showAdmin(); };
    });
    const { users } = await api(`/api/admin/users${adminStatus ? `?status=${adminStatus}` : ''}`);
    $('userRows').innerHTML = users.map((u) => {
      const actions = u.role === 'admin' ? '<span class="meta">admin</span>' : [
        u.status !== 'approved' ? `<button type="button" class="btn small good" data-user="${esc(u.id)}" data-status="approved">Approve</button>` : '',
        u.status === 'pending' ? `<button type="button" class="btn small" data-user="${esc(u.id)}" data-status="rejected">Reject</button>` : '',
        u.status === 'approved' ? `<button type="button" class="btn small" data-user="${esc(u.id)}" data-status="suspended">Suspend</button>` : '',
      ].join(' ');
      return `<tr>
        <td>${esc(u.name)}</td><td>${esc(u.email)}</td>
        <td>${esc(u.company || '')}${u.note ? `<div class="meta">${esc(u.note)}</div>` : ''}</td>
        <td class="num">${u.profiles}</td><td>${esc(day(u.createdAt))}</td>
        <td>${esc(u.status)}</td><td>${actions}</td>
      </tr>`;
    }).join('') || '<tr><td colspan="7" class="off">No accounts here.</td></tr>';
  }
  $('userRows').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-user]');
    if (!b) return;
    try {
      const { user } = await api(`/api/admin/users/${encodeURIComponent(b.dataset.user)}`, { method: 'PATCH', body: { status: b.dataset.status } });
      flash(`${user.email}: ${user.status}`);
      counts();
      showAdmin();
    } catch (err) { flash(err.message, true); }
  });

  route();
})();
