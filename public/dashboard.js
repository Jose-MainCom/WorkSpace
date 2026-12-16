(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const k = (n) => (n == null ? '' : `$${Math.round(n / 1000)}k`);
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString() : '');
  const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');
  const PLATFORM = { indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', jobright: 'Jobright', linkedin: 'LinkedIn', glassdoor: 'Glassdoor', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee' };
  const STATUS_LABEL = { new: 'New', saved: 'Saved', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', skipped: 'Skipped' };

  const me = await window.currentUser;
  $('hello').textContent = `Logged in as ${me.name} (${me.email})${me.role === 'admin' ? ' · administrator' : ''}`;

  function flash(text, err = false) {
    $('flash').textContent = text;
    $('flash').className = `site-msg${err ? ' err' : ''}`;
    if (text && !err) setTimeout(() => { if ($('flash').textContent === text) flash(''); }, 6000);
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

  // ---------------------------------------------------------------- routing (#profiles, #edit/<id>, #queue/<id>, #account, #admin)
  async function route() {
    const [view, id] = (location.hash.slice(1) || 'profiles').split('/');
    document.querySelectorAll('.view').forEach((v) => { v.hidden = true; });
    flash('');
    try {
      if (view === 'edit') { await showEditor(id); $('view-edit').hidden = false; }
      else if (view === 'queue') { $('view-queue').hidden = false; await showQueue(id); }
      else if (view === 'account') { $('view-account').hidden = false; showAccount(); }
      else if (view === 'admin' && me.role === 'admin') { $('view-admin').hidden = false; await showAdmin(); }
      else { $('view-profiles').hidden = false; await showProfiles(); }
    } catch (e) { flash(e.message, true); }
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);

  // ---------------------------------------------------------------- profiles list
  async function showProfiles() {
    const { profiles } = await api('/api/profiles');
    if (!profiles.length) {
      $('profileList').innerHTML = '<div class="empty">No profiles yet. Create one with the candidate\'s details and the skills to search for.</div>';
      return;
    }
    $('profileList').innerHTML = profiles.map((p) => {
      const c = p.counts || {};
      const run = p.lastRun;
      const runText = !run ? 'Not run yet'
        : run.error ? `Last run failed: ${run.error}`
          : `Last run ${when(run.at)}: ${run.found} matches, ${run.added} new`;
      const owner = me.role === 'admin' && p.userId !== me.id ? ' · customer profile' : '';
      return `<article class="job profile-card">
        <div>
          <h3><a href="#queue/${esc(p.id)}">${esc(p.label)}</a></h3>
          <div class="meta">${esc(p.fullName)} · ${esc(p.skills.join(', '))} · ${esc(p.workTypes.join('/'))} · ${esc(p.country.toUpperCase())}${owner}</div>
          <div class="meta">${esc(runText)}${p.auto?.enabled ? ` · next run ${esc(when(p.nextRunAt))}` : ''}</div>
        </div>
        <div class="right">
          <div><span class="pill ${p.auto?.enabled ? 'remote' : 'stack'}">${p.auto?.enabled ? `Autopilot every ${p.auto.everyHours}h` : 'Autopilot off'}</span></div>
          <div class="meta">${c.new || 0} new · ${c.applied || 0} applied · ${c.interview || 0} interviews</div>
        </div>
        <div class="tags">
          <a class="btn" href="#queue/${esc(p.id)}">Open queue</a>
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
      auto: { enabled: $('autoOn').checked, everyHours: Number(v('autoEvery')), maxPerRun: Number(v('autoMax')) },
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

  // ---------------------------------------------------------------- apply queue
  let queueProfile = null;
  let queueStatus = 'new';
  async function showQueue(id) {
    queueProfile = (await api(`/api/profiles/${encodeURIComponent(id)}`)).profile;
    const p = queueProfile;
    $('queueTitle').textContent = `Apply queue: ${p.label}`;
    const run = p.lastRun;
    $('queueInfo').textContent = `${p.fullName} · ${p.skills.join(', ')} · ${p.workTypes.join('/')} · ${p.country.toUpperCase()} · `
      + (p.auto?.enabled ? `autopilot every ${p.auto.everyHours}h, next ${when(p.nextRunAt)}` : 'autopilot off')
      + (run ? ` · last run ${when(run.at)}${run.error ? ` (failed: ${run.error})` : `: ${run.added} new`}` : '');
    const c = p.counts || {};
    $('queueTabs').innerHTML = [...Object.keys(STATUS_LABEL), ''].map((s) =>
      `<button type="button" class="toggle ${s === queueStatus ? 'on' : ''}" data-v="${s}">${s ? STATUS_LABEL[s] : 'All'}${s ? ` (${c[s] || 0})` : ''}</button>`).join('');
    $('queueTabs').querySelectorAll('.toggle').forEach((b) => { b.onclick = () => { queueStatus = b.dataset.v; showQueue(p.id); }; });
    await loadMatches();
  }

  let matchesById = {};
  async function loadMatches() {
    const q = queueStatus ? `?status=${queueStatus}` : '';
    const { matches } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/matches${q}`);
    matchesById = Object.fromEntries(matches.map((m) => [m.id, m]));
    if (!matches.length) {
      $('queueList').innerHTML = `<div class="empty">Nothing here. ${queueStatus === 'new' ? 'Click "Search now", or turn on autopilot in the profile.' : ''}</div>`;
      return;
    }
    $('queueList').innerHTML = matches.map((m) => {
      const j = m.job;
      const sal = j.salaryMin || j.salaryMax ? `${k(j.salaryMin)}${j.salaryMax && j.salaryMax !== j.salaryMin ? `–${k(j.salaryMax)}` : ''}` : '';
      return `<article class="job" data-id="${esc(m.id)}">
        <div>
          <h3><a href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">${esc(j.title)}</a></h3>
          <div class="meta">${esc(j.company || '')}${j.location ? ` · ${esc(j.location)}` : ''} · ${esc(PLATFORM[j.platform] || j.platform || j.source)} · found ${esc(day(m.createdAt))}</div>
        </div>
        <div class="right">
          <div class="salary-tag ${sal ? '' : 'none'}">${sal || 'Salary not listed'}</div>
          <div class="meta"><span class="pill status-${esc(m.status)}">${esc(STATUS_LABEL[m.status] || m.status)}</span>${m.appliedAt ? ` · applied ${esc(day(m.appliedAt))}` : ''}</div>
        </div>
        <div class="tags">
          <span class="pill ${esc(j.workType)}">${esc(j.workType)}</span>
          ${j.fit != null ? `<span class="fit ${j.fit >= 70 ? 'hi' : j.fit >= 40 ? 'mid' : 'lo'}" title="Share of the skills this job asks for that the profile has">${j.fit}% fit</span>` : ''}
          ${(j.matchedSkills || j.matched || []).map((s) => `<span class="pill stack">${esc(s)}</span>`).join('')}
          ${j.missingSkills?.length ? `<span class="muted">lacks ${esc(j.missingSkills.join(', '))}</span>` : ''}
        </div>
        <div class="tags actions-row">
          <a class="btn" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">Open job</a>
          <button type="button" class="btn" data-act="copy">Copy cover letter</button>
          <button type="button" class="btn" data-act="packet">Application details</button>
          ${m.status !== 'applied' ? '<button type="button" class="btn good" data-act="applied">Mark applied</button>' : ''}
          <select data-act="status" aria-label="Status">${Object.entries(STATUS_LABEL).map(([s, l]) => `<option value="${s}" ${s === m.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${m.status === 'new' ? '<button type="button" class="btn" data-act="skip">Skip</button>' : ''}
        </div>
        <div class="packet" hidden></div>
      </article>`;
    }).join('');
  }

  async function setStatus(id, status) {
    await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status } });
    flash(`Marked as ${STATUS_LABEL[status]}.`);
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
  });
  $('queueList').addEventListener('change', async (e) => {
    if (e.target.dataset.act !== 'status') return;
    const id = e.target.closest('.job')?.dataset.id;
    try { await setStatus(id, e.target.value); } catch (err) { flash(err.message, true); }
  });

  $('runNow').onclick = async () => {
    $('runNow').disabled = true;
    flash('Searching… this can take up to half a minute.');
    try {
      const { run } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/run`, { method: 'POST', body: {} });
      flash(`Found ${run.found} matching jobs, ${run.added} new in the queue.`);
      queueStatus = 'new';
      await showQueue(queueProfile.id);
    } catch (err) { flash(err.message, true); } finally { $('runNow').disabled = false; }
  };

  // ---------------------------------------------------------------- account
  async function showAccount() {
    const { user } = await api('/api/me');
    $('tokenInfo').textContent = user.hasApiToken ? `You have a token (created ${when(user.apiTokenCreatedAt)}).` : 'No token yet.';
    $('revokeToken').hidden = !user.hasApiToken;
    $('tokenOut').hidden = true;
  }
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
    const o = await api('/api/admin/overview');
    $('adminOverview').textContent = `${o.users.total} accounts (${o.users.pending} waiting, ${o.users.approved} approved) · `
      + `${o.profiles.total} profiles (${o.profiles.autopilot} on autopilot) · ${o.matches.new} new matches, ${o.matches.applied} applied, ${o.matches.interview} interviews`;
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
      showAdmin();
    } catch (err) { flash(err.message, true); }
  });

  route();
})();
