(async () => {
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '#');
  const k = (n) => (n == null ? '' : `$${Math.round(n / 1000)}k`);
  const day = (iso) => (iso ? new Date(iso).toLocaleDateString() : '');
  // a job's posted date: "today", "yesterday", "5 days ago", else the date (local calendar days)
  const ago = (iso) => {
    const t = new Date(iso);
    if (Number.isNaN(t.getTime())) return '';
    const n = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(t).setHours(0, 0, 0, 0)) / 86400000);
    return n <= 0 ? 'today' : n === 1 ? 'yesterday' : n <= 30 ? `${n} days ago` : t.toLocaleDateString();
  };
  const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');
  // a company's badge: its initials on a color picked from its name (the same company always gets the same one)
  // Company icons (2026-12-25): the listing's own logo, else the icon of the company's own site (server: /api/logo,
  // src/logos.js), over the initials (shown when there is none: the image removes itself on error).
  const BOARD_HOST = /(^|\.)(linkedin|lnkd|indeed|glassdoor|ziprecruiter|greenhouse|lever|ashbyhq|workable|smartrecruiters|recruitee|myworkdayjobs|myworkdaysite|workday|icims|jobvite|bamboohr|breezy|breezyhr|himalayas|remoteok|remotive|jobicy|arbeitnow|themuse|dice|lensa|jobright|adzuna|jooble|google|wellfound|angel|builtin|otta|welcometothejungle|simplyhired|monster|careerbuilder|taleo|successfactors|oraclecloud|paylocity|ultipro|dayforcehcm|rippling|gem|dover|teamtailor|personio|comeet|freshteam|zohorecruit|applytojob|jazzhr|eightfold|phenompeople|avature|weworkremotely|workingnomads|remote|flexjobs|nodesk|jobgether|careerjet|talent|ladders|hired|turing|toptal|upwork|crossover|apify|serpapi|bit)\.[a-z.]+$/i;
  const nameKey = (s) => String(s || '').toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|the|group|holdings|technologies|labs)\b\.?/g, '').replace(/[^a-z0-9]/g, '');
  /** The company's own domain from the job's links (never a job board / ATS), when it looks like the company's name. */
  function companyDomain(j = {}) {
    const name = nameKey(j.company);
    if (name.length < 2) return '';
    for (const u of [j.companyUrl, j.url, ...(j.links || []).map((l) => l?.url || l)]) {
      let h = '';
      try { h = new URL(u).hostname.toLowerCase().replace(/^www\./, ''); } catch { continue; }
      if (BOARD_HOST.test(h)) continue;
      const parts = h.split('.');
      const n = parts.length > 2 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2]) && parts[parts.length - 1].length === 2 ? 3 : 2;
      const domain = parts.slice(-n).join('.');
      const label = parts[parts.length - n].replace(/[^a-z0-9]/g, '');
      // its site, not an agency's or an aggregator's: the domain and the name share their start
      if (label.length >= 2 && (label.includes(name.slice(0, Math.min(4, name.length))) || name.includes(label))) return domain;
    }
    return '';
  }
  function avatar(name, job = null, size = '') {
    const n = String(name || '').replace(/\b(inc|llc|ltd|corp|corporation|co|gmbh|the)\b\.?/gi, '').trim();
    const words = n.split(/[\s&.,/-]+/).filter(Boolean);
    const ini = (words.length > 1 ? words[0][0] + words[1][0] : (words[0] || '?').slice(0, 2)).toUpperCase();
    let h = 0;
    for (const c of n.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) % 360;
    const logo = job && /^https:\/\//.test(job.logo || '') ? job.logo : '';
    const domain = job && !logo ? companyDomain(job) : '';
    const src = logo || (domain ? `/api/logo?d=${encodeURIComponent(domain)}` : '');
    return `<span class="avatar${size ? ` ${size}` : ''}" style="--h:${h}" aria-hidden="true">${esc(ini)}${src ? `<img class="avatar-img" src="${esc(src)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</span>`;
  }
  // a logo that doesn't load leaves the initials
  document.addEventListener('error', (e) => { if (e.target?.classList?.contains('avatar-img')) e.target.remove(); }, true);
  const platformName = (p) => PLATFORM[p] || { themuse: 'The Muse', remoteok: 'Remote OK', usajobs: 'USAJOBS', jsearch: 'Google for Jobs', serpapi: 'Google for Jobs' }[p] || String(p || '').replace(/^\w/, (c) => c.toUpperCase());
  const skeletonCards = (n) => Array.from({ length: n }, () => `<div class="job skeleton" aria-hidden="true"><div class="job-main"><span class="avatar skel"></span>
    <div style="flex:1"><div class="skel line" style="width:55%"></div><div class="skel line" style="width:35%"></div></div></div>
    <div class="right"><div class="skel" style="width:48px;height:48px;border-radius:50%"></div></div></div>`).join('');
  const PLATFORM = { indeed: 'Indeed', ziprecruiter: 'ZipRecruiter', jobright: 'Jobright', linkedin: 'LinkedIn', lensa: 'Lensa', glassdoor: 'Glassdoor', dice: 'Dice', builtin: 'Built In', wellfound: 'Wellfound', greenhouse: 'Greenhouse', lever: 'Lever', ashby: 'Ashby', workable: 'Workable', smartrecruiters: 'SmartRecruiters', recruitee: 'Recruitee' };
  const STATUS_LABEL = { new: 'New', applied: 'Applied', interview: 'Interview', offer: 'Offer', rejected: 'Rejected', skipped: 'Skipped' };

  const STAGES = ['new', 'applied', 'interview', 'offer'];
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

  /** A message under the header; `action` {label, run}: a button after it (e.g. Undo), gone with the message. */
  function flash(text, err = false, keepMs = 6000, action = null) {
    const el = $('flash');
    el.textContent = text;
    el.className = `site-msg${err ? ' err' : ''}`;
    if (text && action) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'btn small flash-act', textContent: action.label });
      b.onclick = () => { b.disabled = true; flash(''); action.run(); };
      el.append(' ', b);
    }
    if (text) { // a toast: errors stay until closed
      const x = Object.assign(document.createElement('button'), { type: 'button', className: 'flash-x', textContent: '✕', title: 'Close' });
      x.setAttribute('aria-label', 'Close');
      x.onclick = () => flash('');
      el.append(x);
    }
    const shown = el.textContent;
    if (text && !err && keepMs) setTimeout(() => { if (el.textContent === shown) flash(''); }, keepMs);
  }

  async function api(path, { method = 'GET', body } = {}) {
    const res = await fetch(path, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401) { location.href = '/login.html'; throw new Error('Please log in.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const err = new Error(data.error || `Request failed (${res.status})`);
      err.status = res.status;
      throw err;
    }
    return data;
  }
  const counts = () => window.refreshNavCounts?.(me);

  // ---------------------------------------------------------------- tabs on busy settings pages
  // A container with data-tabs="<name>" shows one group of its children at a time: those whose data-tab is the picked
  // label. The pick is kept for the session. revealTab(el) switches to the tab that holds el.
  function tabify(box) {
    const kids = [...box.children].filter((c) => c.dataset.tab);
    const labels = [...new Set(kids.map((c) => c.dataset.tab))];
    if (labels.length < 2) return;
    const bar = document.createElement('div');
    bar.className = 'view-tabs';
    bar.setAttribute('role', 'tablist');
    bar.innerHTML = labels.map((l) => `<button type="button" role="tab" data-label="${esc(l)}">${esc(l)}</button>`).join('');
    box.before(bar);
    const key = `jc.tab.${box.dataset.tabs}`;
    const pick = (label) => {
      for (const c of kids) c.classList.toggle('tab-off', c.dataset.tab !== label);
      for (const b of bar.children) b.setAttribute('aria-selected', String(b.dataset.label === label));
      try { sessionStorage.setItem(key, label); } catch { /* fine */ }
      window.JCUI?.clampHints(box);
    };
    bar.addEventListener('click', (e) => { const b = e.target.closest('[data-label]'); if (b) pick(b.dataset.label); });
    bar.addEventListener('keydown', (e) => { // ← → between tabs
      if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
      const i = labels.indexOf(bar.querySelector('[aria-selected="true"]')?.dataset.label);
      const next = labels[(i + (e.key === 'ArrowRight' ? 1 : labels.length - 1)) % labels.length];
      pick(next);
      bar.querySelector(`[data-label="${CSS.escape(next)}"]`).focus();
    });
    box.jcPick = pick;
    let saved = '';
    try { saved = sessionStorage.getItem(key) || ''; } catch { /* fine */ }
    pick(labels.includes(saved) ? saved : labels[0]);
  }
  document.querySelectorAll('[data-tabs]').forEach(tabify);
  function revealTab(el) {
    const kid = el?.closest('[data-tab]');
    const box = kid?.parentElement;
    if (box?.jcPick) box.jcPick(kid.dataset.tab);
  }

  // ---------------------------------------------------------------- Overview charts
  // by day, week, month or year (src/activity.js; 2026-12-22 user request), the unit kept in localStorage
  const ACT = {
    day: { per: 'day', n: '14 days', now: 'today', label: (iso) => MON(iso), tip: (iso) => MON(iso) },
    week: { per: 'week', n: '8 weeks', now: 'this week', label: (iso) => MON(iso), tip: (iso) => `Week of ${MON(iso)}` },
    month: { per: 'month', n: '12 months', now: 'this month', label: (iso) => monthName(iso, iso.slice(5, 7) === '01'), tip: (iso) => monthName(iso, true, 'long') },
    year: { per: 'year', n: '5 years', now: 'this year', label: (iso) => iso.slice(0, 4), tip: (iso) => iso.slice(0, 4) },
  };
  const MON = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  const monthName = (iso, withYear, len = 'short') => new Date(`${iso}T12:00:00Z`).toLocaleDateString(undefined, { month: len, ...(withYear && { year: len === 'long' ? 'numeric' : '2-digit' }), timeZone: 'UTC' });
  let actUnit = (() => { try { return localStorage.getItem('jc.activityUnit') || 'week'; } catch { return 'week'; } })();
  if (!ACT[actUnit]) actUnit = 'week';
  /** Columns per period (one series): 4px rounded tops on one baseline, the latest one labelled, a tooltip on hover. */
  function periodColumns(box, title, rows, field, unit, u) {
    const W = 300; const H = 118; const top = 14; const base = 96;
    const max = Math.max(1, ...rows.map((r) => r[field]));
    const band = W / rows.length;
    const bw = Math.min(22, band - Math.min(8, band / 3));
    const total = rows.reduce((n, r) => n + r[field], 0);
    const last = rows.at(-1)[field];
    const every = rows.length > 8 ? Math.ceil(rows.length / 7) : rows.length > 6 ? 2 : 1; // axis labels that fit
    const bars = rows.map((r, i) => {
      const v = r[field];
      const h = v ? Math.max(3, ((base - top) * v) / max) : 0;
      const x = i * band + (band - bw) / 2;
      const y = base - h;
      const rad = Math.min(4, h, bw / 2);
      const path = h ? `M${x},${base} V${y + rad} Q${x},${y} ${x + rad},${y} H${x + bw - rad} Q${x + bw},${y} ${x + bw},${y + rad} V${base} Z` : '';
      return `<g data-i="${i}"><path class="bar-m" d="${path}"></path><rect class="bar-hit" x="${i * band}" y="${top - 10}" width="${band}" height="${base - top + 10}"></rect>
        ${i === rows.length - 1 && v ? `<text class="val" x="${x + bw / 2}" y="${y - 4}" text-anchor="middle">${v}</text>` : ''}
        ${(rows.length - 1 - i) % every ? '' : `<text class="axis" x="${x + bw / 2}" y="${base + 14}" text-anchor="middle">${esc(u.label(r.start))}</text>`}</g>`;
    }).join('');
    box.innerHTML = `<h3>${esc(title)}</h3><div class="big">${total}<small>${esc(unit)} in ${u.n} · ${last} ${u.now}</small></div>
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}: ${rows.map((r) => `${u.tip(r.start)} ${r[field]}`).join(', ')}">
        <line class="gl" x1="0" x2="${W}" y1="${base}" y2="${base}"></line>${bars}</svg>
      <details><summary>Numbers</summary><table><thead><tr><th>${esc(u.per[0].toUpperCase() + u.per.slice(1))}</th><th class="n">${esc(unit)}</th></tr></thead><tbody>
        ${rows.map((r) => `<tr><td>${esc(u.tip(r.start))}</td><td class="n">${r[field]}</td></tr>`).join('')}</tbody></table></details>`;
    const svg = box.querySelector('svg');
    const tip = document.createElement('div');
    tip.className = 'chart-tip';
    tip.hidden = true;
    box.append(tip);
    svg.addEventListener('mousemove', (e) => {
      const g = e.target.closest('g[data-i]');
      box.querySelectorAll('.bar-m.hot').forEach((b) => b.classList.remove('hot'));
      if (!g) { tip.hidden = true; return; }
      const r = rows[Number(g.dataset.i)];
      g.querySelector('.bar-m').classList.add('hot');
      const rect = g.querySelector('.bar-hit').getBoundingClientRect();
      const host = box.getBoundingClientRect();
      tip.textContent = `${u.tip(r.start)}: ${r[field]} ${unit}`;
      tip.style.left = `${rect.left - host.left + rect.width / 2}px`;
      tip.style.top = `${svg.getBoundingClientRect().top - host.top + 4}px`;
      tip.hidden = false;
    });
    svg.addEventListener('mouseleave', () => { tip.hidden = true; box.querySelectorAll('.bar-m.hot').forEach((b) => b.classList.remove('hot')); });
  }
  function sourceBars(box, sources, total, span = '') {
    const max = Math.max(1, ...sources.map((x) => x.count));
    box.innerHTML = `<h3>Where the jobs came from</h3><div class="big">${sources.length ? esc(sources[0].name) : '–'}<small>${sources.length ? `${Math.round((sources[0].count / Math.max(total, 1)) * 100)}% of ${total} jobs${span ? ` in ${span}` : ''}` : 'no jobs yet'}</small></div>
      ${sources.length ? `<ul class="src-list">${sources.map((x) => `<li title="${esc(x.name)}: ${x.count} jobs"><span class="nm">${esc(x.name)}</span>
        <span class="tr"><i style="width:${(x.count / max) * 100}%"></i></span><span class="n">${x.count}</span></li>`).join('')}</ul>` : '<div class="chart-empty">Run a search to see where jobs come from.</div>'}`;
  }
  async function showActivity() {
    const u = ACT[actUnit];
    for (const b of document.querySelectorAll('#activityUnit [data-unit]')) {
      b.classList.toggle('on', b.dataset.unit === actUnit);
      b.setAttribute('aria-pressed', String(b.dataset.unit === actUnit));
    }
    $('activityRange').textContent = `The last ${u.n}, every profile`;
    try {
      const a = await api(`/api/me/activity?unit=${actUnit}&offset=${-new Date().getTimezoneOffset()}`);
      $('activity').hidden = false;
      periodColumns($('chFound'), `Jobs found per ${u.per}`, a.periods, 'found', 'jobs', u);
      periodColumns($('chApplied'), `Applications sent per ${u.per}`, a.periods, 'applied', 'applied', u);
      sourceBars($('chSources'), a.sources, a.totals.found);
    } catch { $('activity').hidden = true; }
  }
  $('activityUnit').addEventListener('click', (e) => {
    const b = e.target.closest('[data-unit]');
    if (!b || b.dataset.unit === actUnit) return;
    actUnit = b.dataset.unit;
    try { localStorage.setItem('jc.activityUnit', actUnit); } catch { /* not kept */ }
    showActivity();
  });

  // ---------------------------------------------------------------- 🦊 Bots (bots.js): Kit the job-seeking fox
  // #bots: adopt Kit, its schedule / profiles / direct-link settings, Sniff now, the last run and its diary, the
  // desktop fox's key (bot routes only). Re-polls every 4 s while Kit is out sniffing.
  // Kit on this page is the desktop fox: the same drawing (public/foxart.js, a copy of desktop/fox/foxart.py) and the
  // same act for the same moment (JCFox.actFor on the server's clock), so both work, play and cheer together.
  // data-fox="kit" follows the bot; "hero" (before Kit is adopted) just plays.
  const foxArt = (size, who = 'kit') => `<canvas class="fox-canvas" data-fox="${who}" width="${size}" height="${size}" style="width:${size}px;height:${size}px" role="img" aria-label="Kit the fox"></canvas>`;
  const ACT_TEXT = { search: 'sniffing through job boards', dig: 'digging out apply links', happy: 'found jobs!', sad: 'that sniff went wrong',
    sleep: 'napping', sit: 'waiting for the next sniff', ball: 'playing with yarn', butterfly: 'watching a butterfly', chase: 'chasing its tail',
    stretch: 'having a stretch', read: 'reading a little book', wash: 'washing its face',
    research: 'using its spare time on jobs already in your list' };
  let foxSkew = 0;     // server clock - this clock (ms)
  let foxTimer = 0;
  let foxActNow = '';
  function foxLoop() {
    foxTimer = 0;
    const canvases = [...document.querySelectorAll('canvas[data-fox]')];
    if (!window.JCFox || !canvases.length || location.hash.split('/')[0] !== '#bots') return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const now = (Date.now() + foxSkew) / 1000;
    const kit = botsData.bots.find((b) => b.role === 'seeker') || null;
    for (const c of canvases) {
      const [act, at] = window.JCFox.actFor(c.dataset.fox === 'hero' ? { state: 'idle' } : kit, now);
      window.JCFox.paint(c, reduce ? 1 : now % 3600, act, reduce ? 1 : at);
      if (c.dataset.fox === 'kit' && act !== foxActNow) { foxActNow = act; if ($('botAct')) $('botAct').textContent = `${kit?.name || 'Kit'} is ${ACT_TEXT[act] || act}`; }
    }
    if (reduce) foxTimer = setTimeout(() => requestAnimationFrame(foxLoop), 1000);
    else foxTimer = requestAnimationFrame(foxLoop);
  }
  function startFox() { foxActNow = ''; if (!foxTimer) foxTimer = requestAnimationFrame(foxLoop); }
  // Live on this page too: the same stream the desktop fox reads (local server; on Vercel it fails and the page polls)
  let botsES = null;
  function botsStream() {
    if (botsES || !window.EventSource) return;
    const es = new EventSource('/api/bots/stream');
    botsES = es;
    es.addEventListener('status', (e) => {
      if (location.hash.split('/')[0] !== '#bots') { stopBotsStream(); return; }
      let st;
      try { st = JSON.parse(e.data); } catch { return; }
      if (st.now) foxSkew = Date.parse(st.now) - Date.now();
      const live = (st.bots || []).find((b) => b.role === 'seeker');
      const kit = botsData.bots.find((b) => b.role === 'seeker');
      if (!live || !kit) return;
      const was = kit.state;
      const hadChore = Boolean(kit.chore);
      Object.assign(kit, { state: live.state, progress: live.progress, lastRun: live.lastRun, lastRunAt: live.lastRunAt, nextRunAt: live.nextRunAt, chore: live.chore });
      if (was !== live.state || (hadChore && !live.chore)) { if (!$('botForm')?.contains(document.activeElement)) showBots().catch(() => {}); return; }
      if (live.chore && live.state !== 'running' && $('botLive')) { $('botLive').hidden = false; $('botLive').innerHTML = choreLiveHtml(live.chore); return; }
      if (live.state === 'running' && $('botLive')) {
        $('botLive').hidden = false; $('botLive').innerHTML = botLiveHtml(kit);
        $('botState').textContent = kit.progress?.phase === 'dig' ? 'Digging out apply links…' : 'Sniffing out jobs…';
      }
    });
    es.onerror = () => {
      if (es.readyState !== EventSource.CLOSED) return; // it reconnects by itself
      if (botsES === es) botsES = null;
      const kit = botsData.bots.find((b) => b.role === 'seeker');
      if (kit?.state === 'running' && !botsTimer) botsTimer = setTimeout(botsLive, 1500);
    };
  }
  function stopBotsStream() { if (botsES) { botsES.close(); botsES = null; } }
  const ROLE_ART = { owl: '🦉', rabbit: '🐰', fox: '🦊' };
  let botsTimer = null;
  const botsData = { bots: [], roles: [], profiles: [], fox: {} };
  function untilText(iso) {
    if (!iso) return '';
    const ms = Date.parse(iso) - Date.now();
    if (ms <= 60_000) return 'any minute now';
    const d = new Date(iso);
    const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const day = new Date().toDateString() === d.toDateString() ? 'today' : d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
    return `${day} at ${time}`;
  }
  async function showBots() {
    header('Bots', 'Little helpers that work while you do other things. They search and look things up; they never apply for you.', [['Helpers']]);
    clearTimeout(botsTimer);
    botsTimer = null;
    Object.assign(botsData, await api('/api/bots'));
    if (botsData.now) foxSkew = Date.parse(botsData.now) - Date.now();
    renderBots();
  }
  function renderBots() {
    const box = $('botsBody');
    const kit = botsData.bots.find((b) => b.role === 'seeker');
    const later = botsData.roles.filter((r) => !r.ready);
    const laterHtml = `<div class="panel spaced"><h3>More helpers on the way</h3><div class="bot-later">${later.map((r) => `
      <div class="bot-mini"><span class="bot-mini-art" aria-hidden="true">${ROLE_ART[r.animal] || '🤖'}</span><div><b>${esc(r.defaultName)}</b> · ${esc(r.name)}<p class="meta">${esc(r.blurb.replace(/ \(Coming next\)$/, ''))}</p></div><span class="tag">coming next</span></div>`).join('')}</div></div>`;
    if (!kit) {
      box.innerHTML = `<div class="panel bot-hero">
        <div class="bot-art">${foxArt(170, 'hero')}</div>
        <div><h2>Meet Kit, your job-seeking fox</h2>
          <p>Kit searches for new jobs on the schedule you pick, then digs out each job's <b>direct apply link</b>: the
          company's own application page behind the Apply button, not the job board's listing.</p>
          <ul class="bot-list"><li>Runs your profiles' searches every few hours, or on chosen days and times</li>
          <li>Finds company links for LinkedIn, Indeed and Glassdoor jobs, and follows Apply buttons on career sites</li>
          <li>Sits on your desktop and tells you when it found something</li></ul>
          <button type="button" class="primary" id="botAdopt">🦊 Adopt Kit</button>
          ${botsData.profiles.length ? '' : '<p class="hint">Make a profile first (Profiles &amp; resume): Kit searches with its skills and job titles.</p>'}</div></div>${laterHtml}`;
      $('botAdopt').onclick = async () => {
        try { await api('/api/bots', { method: 'POST', body: { role: 'seeker', everyHours: 6, tz: browserTz } }); flash('Kit moved in. First sniff in about a minute.'); await showBots(); } catch (e) { flash(e.message, true); }
      };
      startFox();
      return;
    }
    const status = kit.state === 'running' ? 'Sniffing out jobs…' : kit.state === 'off' ? 'Napping (turned off)' : `Next sniff ${untilText(kit.nextRunAt)}`;
    const r = kit.lastRun;
    const dir = r?.direct;
    const covered = botsData.profiles.filter((p) => p.auto && (!kit.profileIds.length || kit.profileIds.includes(p.id)));
    const VIA = { board: 'company board', page: 'Apply button on the career site', linkedin: 'LinkedIn listing', indeed: 'Indeed listing', ai: 'Codex web search', listing: 'the listing', form: 'application form', company: 'company site', ats: 'hiring system' };
    box.innerHTML = `<div class="bot-grid">
      <div class="panel bot-card">
        <div class="bot-art">${foxArt(170)}</div>
        <h2>${esc(kit.name)}</h2><p class="bot-role">Job seeker</p><p class="bot-act" id="botAct" aria-live="polite"></p>
        <p class="bot-state ${kit.state}" aria-live="polite" id="botState">${esc(status)}</p>
        <div class="bot-live" id="botLive" ${kit.state === 'running' || kit.chore ? '' : 'hidden'}>${kit.state !== 'running' && kit.chore ? choreLiveHtml(kit.chore) : botLiveHtml(kit)}</div>
        <div class="bot-actions"><button type="button" class="primary" id="botRun" ${kit.state === 'running' ? 'disabled' : ''}>${kit.state === 'running' ? 'Sniffing…' : '🔎 Sniff now'}</button>
          <a class="btn" href="#queue">See the jobs</a></div>
        ${r ? `<div class="bot-last"><div class="kpis"><div class="kpi"><div class="k-label">Found</div><div class="k-value">${r.found ?? 0}</div></div>
          <div class="kpi accent"><div class="k-label">New</div><div class="k-value">${r.added ?? 0}</div></div>
          <div class="kpi"><div class="k-label">Direct links</div><div class="k-value">${dir ? dir.found : '–'}</div>${dir?.pending ? `<div class="k-foot">${dir.pending} still digging</div>` : ''}</div></div>
          <p class="meta">Last sniff ${esc(new Date(r.at).toLocaleString())} · ${Math.round((r.ms || 0) / 1000)} s${dir && Object.keys(dir.byVia || {}).length ? ` · links from ${Object.entries(dir.byVia).map(([k, n]) => `${esc(VIA[k] || k)} ${n}`).join(', ')}` : ''}</p>
          ${(r.profiles || []).filter((p) => p.error || p.skipped).map((p) => `<p class="meta warn">${esc(p.label)}: ${esc(p.error || p.skipped)}</p>`).join('')}</div>` : ''}
        ${spareHtml(kit)}
      </div>
      <form class="panel bot-settings" id="botForm">
        <h3>Kit's settings</h3>
        <div class="row"><div class="field"><label for="bName">Name</label><input id="bName" maxlength="24" value="${esc(kit.name)}"></div>
          <div class="field small"><label class="check"><input type="checkbox" id="bOn" ${kit.enabled ? 'checked' : ''}> On</label></div></div>
        <div class="row"><div class="field small"><label for="bMode">Look for jobs</label><select id="bMode"><option value="every">Every few hours</option><option value="weekly">On days and times</option></select></div>
          <div class="field" id="bEveryBox"><label for="bEveryN">Every</label>
            <div class="bot-every"><input id="bEveryN" type="number" min="1" step="1" value="${kit.everyMinutes % 60 === 0 && kit.everyMinutes >= 60 ? kit.everyMinutes / 60 : kit.everyMinutes}">
              <select id="bEveryU" aria-label="Unit"><option value="1">minutes</option><option value="60">hours</option></select></div>
            <div class="sched-quick">${[[15, '15 min'], [30, '30 min'], [60, '1 h'], [180, '3 h'], [360, '6 h'], [720, '12 h'], [1440, '24 h']].map(([m, l]) => `<button type="button" class="aa-link" data-min="${m}">${l}</button>`).join(' · ')}</div></div></div>
        <div id="bWeekly" hidden>
          <div class="field"><span class="label">Days</span><div class="toggles" id="bDays">${[1, 2, 3, 4, 5, 6, 0].map((d) => `<button type="button" class="toggle${kit.days.includes(d) ? ' on' : ''}" data-v="${d}">${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d]}</button>`).join('')}</div></div>
          <div class="row"><div class="field"><span class="label">Times <span class="opt">up to 4 a day</span></span><div class="sched-times" id="bTimes">${kit.times.map((t) => `<span class="t"><input type="time" value="${esc(t)}" aria-label="Time"><button type="button" class="x" aria-label="Remove this time">×</button></span>`).join('')}</div>
            <button type="button" class="aa-link" id="bTimeAdd">+ Add a time</button></div>
            <div class="field"><label for="bTz">Time zone</label><select id="bTz">${[...new Set([kit.tz, browserTz, ...ZONES])].map((z) => `<option value="${esc(z)}">${esc(z.replace(/_/g, ' '))}${z === browserTz ? ' (this computer)' : ''}</option>`).join('')}</select></div></div>
        </div>
        <div class="field"><span class="label">For these profiles</span>
          <label class="check"><input type="checkbox" id="bAll" ${kit.profileIds.length ? '' : 'checked'}> All my profiles (new ones too)</label>
          <div class="bot-profiles" id="bProfiles" ${kit.profileIds.length ? '' : 'hidden'}>${botsData.profiles.map((p) => `<label class="check"><input type="checkbox" value="${esc(p.id)}" ${kit.profileIds.includes(p.id) ? 'checked' : ''}> ${esc(p.label)}</label>`).join('') || '<span class="meta">No profiles yet.</span>'}</div>
          ${covered.length && kit.enabled ? `<p class="hint">${esc(kit.name)} looks after ${covered.map((p) => esc(p.label)).join(', ')} now: ${covered.length === 1 ? 'its' : 'their'} own autopilot schedule waits while ${esc(kit.name)} is on.</p>` : ''}</div>
        <div class="field"><label for="bDepth">How far to search</label><select id="bDepth">
          <option value="">Each profile's own autopilot setting</option><option value="standard">Standard: job boards and career sites (no search credits)</option>
          <option value="wide">Wider: + Google (LinkedIn, Indeed, ZipRecruiter…), about 10 credits a run</option><option value="deep">Deep: + every skill on each job site, up to 40 credits a run</option></select>
          <p class="hint">Paid sources (Apify, SerpApi…) are asked only when the free ones and JobLink Shared didn't bring enough new jobs (Save credits in JobLink Shared).</p></div>
        <div class="row"><div class="field"><label class="check"><input type="checkbox" id="bDirect" ${kit.direct ? 'checked' : ''}> Dig out the direct apply link of each new job</label>
          <p class="hint">The company's own application page: its hiring system's form, the company link behind LinkedIn/Indeed/Glassdoor listings (Apify, Codex), or the page an Apply button leads to on the company's career site. Job boards are never read.</p></div>
          <div class="field small"><label for="bMax">Up to (per sniff)</label><input id="bMax" type="number" min="0" max="200" value="${kit.maxLinks}"></div></div>
        <div class="row"><div class="field"><label for="bSpare">In spare time between sniffs</label><select id="bSpare">
          <option value="all">Look up missing company links and descriptions of jobs already in my list</option>
          <option value="free">The same, with free lookups only (company boards; no Apify, AI or Google credits)</option>
          <option value="off">Nothing: just wait</option></select>
          <p class="hint">Jobs that only have a LinkedIn, Indeed or Glassdoor link (not Easy Apply) get the company's own apply page: the listing's outside link, the company board, or a web search with the job description (checked before it's kept). Each job is tried at most once a week.</p></div>
          <div class="field small"><label for="bSparePer">Jobs a pass</label><input id="bSparePer" type="number" min="1" max="${botsData.spareMax || 30}" value="${kit.sparePer || 8}"></div></div>
        <p class="meta" id="bNext"></p>
        <div class="bot-actions"><button class="primary" type="submit">Save</button><button type="button" class="btn danger" id="bDelete">Say goodbye to ${esc(kit.name)}</button></div>
      </form>
      <div class="panel bot-diary"><h3>${esc(kit.name)}'s diary</h3>
        <ol class="diary">${[...kit.log].reverse().map((e) => `<li class="${esc(e.kind)}"><span class="when">${esc(new Date(e.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}</span> ${esc(e.text)}</li>`).join('') || '<li class="meta">Nothing yet.</li>'}</ol></div>
      <div class="panel bot-desktop"><h3>🖥 Put ${esc(kit.name)} on your desktop</h3>
        <p>${esc(kit.name)} can sit on your desktop as a little fox that always stays in view: it wags its tail, naps between sniffs,
        and pops up a bubble when it finds jobs. Click it to see the news, double-click to sniff now.</p>
        <p class="bot-fox-state" id="bFoxState">Looking for ${esc(kit.name)} on this computer…</p>
        <div class="bot-actions"><button type="button" class="primary" id="bFoxConnect" hidden>🦊 Connect ${esc(kit.name)}</button>
          <button type="button" class="btn small" id="bFoxRecheck">↻ Check again</button></div>
        <ol class="steps"><li>Start it: <code>npm run fox</code> in the project folder (<code>npm run fox:install</code> also starts it with your computer).</li>
          <li>Click <b>Connect ${esc(kit.name)}</b>: this page makes a fox key and hands it to ${esc(kit.name)}. The key only lets the fox read ${esc(kit.name)}'s news and start a sniff: no profiles, jobs or settings.</li></ol>
        <details class="bot-key"><summary>Paste a key instead</summary>
        <div class="bot-actions"><button type="button" class="btn" id="bFoxKey">${botsData.fox.hasToken ? 'Make a new fox key' : 'Make a fox key'}</button>
          ${botsData.fox.hasToken ? `<span class="meta">A key was made ${esc(new Date(botsData.fox.createdAt).toLocaleDateString())}; a new one replaces it.</span><button type="button" class="aa-link" id="bFoxOff">Turn the key off</button>` : ''}</div>
        <div id="bFoxShow" hidden><input id="bFoxToken" readonly class="mono"><button type="button" class="btn small" id="bFoxCopy">Copy</button><p class="hint">Shown once. Paste it into the fox now (right-click ${esc(kit.name)} → Connect…).</p></div>
        </details>
      </div>
    </div>${laterHtml}`;
    $('bMode').value = kit.mode; $('bEveryU').value = kit.everyMinutes % 60 === 0 && kit.everyMinutes >= 60 ? '60' : '1'; $('bDepth').value = kit.depth || ''; $('bSpare').value = kit.spare || 'all';
    const everyMin = () => Math.round(Number($('bEveryN').value || 0) * Number($('bEveryU').value));
    $('bEveryBox').querySelectorAll('[data-min]').forEach((b) => { b.onclick = () => { const m = Number(b.dataset.min); const h = m % 60 === 0; $('bEveryU').value = h ? '60' : '1'; $('bEveryN').value = h ? m / 60 : m; sync(); }; });
    if (kit.tz) $('bTz').value = kit.tz;
    const sync = () => {
      const weekly = $('bMode').value === 'weekly';
      $('bWeekly').hidden = !weekly; $('bEveryBox').hidden = weekly; $('bProfiles').hidden = $('bAll').checked;
      const m = everyMin();
      const every = m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` : `${m} min`;
      $('bNext').textContent = !$('bOn').checked ? `${kit.name} is off: no sniffing until you turn it on.` : weekly ? 'Sniffs on the days and times above.'
        : m < botsData.minMinutes ? `The shortest is every ${botsData.minMinutes} minutes.`
          : `Sniffs every ${every} while the server runs${m < 60 ? ' (each sniff is a real search: paid sources only when the free ones bring too little)' : ''}.`;
    };
    sync();
    for (const id of ['bMode', 'bEveryN', 'bEveryU', 'bAll', 'bOn']) $(id).addEventListener('input', sync);
    for (const id of ['bMode', 'bEveryU', 'bAll', 'bOn']) $(id).addEventListener('change', sync);
    $('bDays').onclick = (e) => { const b = e.target.closest('.toggle'); if (b) b.classList.toggle('on'); };
    $('bTimeAdd').onclick = () => { if ($('bTimes').children.length < 4) $('bTimes').insertAdjacentHTML('beforeend', '<span class="t"><input type="time" value="12:00" aria-label="Time"><button type="button" class="x" aria-label="Remove this time">×</button></span>'); };
    $('bTimes').onclick = (e) => { if (e.target.closest('.x') && $('bTimes').children.length > 1) e.target.closest('.t').remove(); };
    $('botForm').onsubmit = async (e) => {
      e.preventDefault();
      const body = {
        name: $('bName').value, enabled: $('bOn').checked, mode: $('bMode').value, everyMinutes: everyMin(),
        days: [...document.querySelectorAll('#bDays .toggle.on')].map((b) => Number(b.dataset.v)),
        times: [...document.querySelectorAll('#bTimes input')].map((i) => i.value).filter(Boolean), tz: $('bTz').value,
        profileIds: $('bAll').checked ? [] : [...document.querySelectorAll('#bProfiles input:checked')].map((i) => i.value),
        depth: $('bDepth').value, direct: $('bDirect').checked, maxLinks: Number($('bMax').value),
        spare: $('bSpare').value, sparePer: Number($('bSparePer').value),
      };
      try { await api(`/api/bots/${kit.id}`, { method: 'PUT', body }); flash('Saved.'); await showBots(); } catch (err) { flash(err.message, true); }
    };
    $('botRun').onclick = async () => {
      try {
        const r = await api(`/api/bots/${kit.id}/run`, { method: 'POST', body: {} });
        flash(r.busy ? `${kit.name} is already out sniffing.` : `${kit.name} is off sniffing. This page updates when it's back.`);
        await showBots();
      } catch (e) { flash(e.message, true); }
    };
    if ($('botChores')) $('botChores').onclick = async () => {
      try {
        const r = await api(`/api/bots/${kit.id}/chores`, { method: 'POST', body: {} });
        flash(r.busy ? `${kit.name} is busy right now; try again in a moment.` : `${kit.name} is looking through your list.`);
        if (r.chores) await showBots();
      } catch (e) { flash(e.message, true); }
    };
    $('bDelete').onclick = async () => {
      if (!confirm(`Say goodbye to ${kit.name}? Its settings and diary go; the jobs it found stay.`)) return;
      try { await api(`/api/bots/${kit.id}`, { method: 'DELETE' }); await showBots(); } catch (e) { flash(e.message, true); }
    };
    $('bFoxKey').onclick = async () => {
      if (botsData.fox.hasToken && !confirm('Make a new fox key? The fox using the old one has to be given the new one.')) return;
      try {
        const r = await api('/api/bots/fox-token', { method: 'POST', body: {} });
        $('bFoxShow').hidden = false; $('bFoxToken').value = r.token; $('bFoxToken').select();
        botsData.fox = { hasToken: true, createdAt: new Date().toISOString() };
      } catch (e) { flash(e.message, true); }
    };
    $('bFoxCopy').onclick = async () => { try { await navigator.clipboard.writeText($('bFoxToken').value); flash('Copied. Paste it into the fox.'); } catch { $('bFoxToken').select(); } };
    if ($('bFoxOff')) $('bFoxOff').onclick = async () => { await api('/api/bots/fox-token', { method: 'DELETE' }); await showBots(); };
    $('bFoxRecheck').onclick = () => showBots().catch((e) => flash(e.message, true));
    $('bFoxConnect').onclick = async () => {
      const btn = $('bFoxConnect');
      btn.disabled = true;
      try {
        const { token } = await api('/api/bots/fox-token', { method: 'POST', body: {} });
        const r = await fetch(`${FOX_LOCAL}/pair`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, server: location.origin }), signal: AbortSignal.timeout(15000) });
        const j = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(j.error || `${kit.name} said no (HTTP ${r.status}).`);
        flash(`Connected! ${kit.name} now shows what it's doing on your desktop. 🦊`);
        setTimeout(() => showBots().catch(() => {}), 2500);
      } catch (e) {
        flash(e.name === 'TypeError' ? `Couldn't reach ${kit.name} on this computer: is it running (npm run fox)?` : e.message, true);
      } finally { btn.disabled = false; }
    };
    // while Kit is out: its progress, live (every 1.5 s, just the card); back home -> the whole page again
    botsStream();
    if (kit.state === 'running' && !botsES) botsTimer = setTimeout(botsLive, 1500);
    startFox();
    foxCheck(kit);
  }
  function botLiveHtml(kit) {
    const p = kit.progress || {};
    const secs = p.startedAt ? Math.max(0, Math.round((Date.now() - p.startedAt) / 1000)) : 0;
    const took = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const dig = p.phase === 'dig';
    const pct = dig ? (p.total ? p.done / p.total : 0) : (p.n ? Math.max(0, (p.i || 1) - 1) / p.n : 0);
    const text = dig ? `⛏ Digging out apply links: ${p.done || 0} of ${p.total || 0} · ${p.found || 0} found`
      : `🔎 ${esc(p.text || 'Getting ready')}${p.n > 1 ? ` (${p.i} of ${p.n})` : ''}${p.added ? ` · ${p.added} new so far` : ''}`;
    return `<div class="bot-live-text">${text}<span class="meta"> · ${took}</span></div><div class="bot-bar"><span style="width:${Math.round(pct * 100)}%"></span></div>`;
  }
  function choreLiveHtml(c) {
    const secs = c.startedAt ? Math.max(0, Math.round((Date.now() + foxSkew - c.startedAt) / 1000)) : 0;
    const took = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`;
    const text = c.kind === 'desc' ? `📄 Finding missing job descriptions: ${c.done || 0} of ${c.total || 0} · ${c.found || 0} found`
      : `🔗 Finding company apply links: ${c.done || 0} of ${c.total || 0} · ${c.found || 0} found`;
    return `<div class="bot-live-text">${text}<span class="meta"> · ${took}</span></div><div class="bot-bar"><span style="width:${Math.round((c.total ? (c.done || 0) / c.total : 0) * 100)}%"></span></div>`;
  }
  // spare time: what Kit did with the jobs already in the list, what's left, and "do it now"
  function spareHtml(kit) {
    const c = kit.choreLast;
    const left = kit.left || { descs: 0, links: 0 };
    const leftText = left.descs || left.links ? `Still to look up: ${[left.links && `${left.links} company link${left.links === 1 ? '' : 's'}`, left.descs && `${left.descs} description${left.descs === 1 ? '' : 's'}`].filter(Boolean).join(', ')}.`
      : 'Every job in the list has been looked at this week.';
    const last = c ? `Last look ${esc(new Date(c.at).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }))}: ${c.links.found} of ${c.links.checked} company links, ${c.descs.found} of ${c.descs.checked} descriptions found.` : 'Not yet.';
    return `<div class="bot-spare"><h4>🔗 Spare time</h4>
      <p class="meta">${kit.spare === 'off' ? `Off: ${esc(kit.name)} just waits between sniffs.` : `Between sniffs ${esc(kit.name)} finds the company's own apply link and the missing description of jobs already in your list.`}</p>
      <p class="meta">${last} ${esc(leftText)}</p>
      ${kit.spare === 'off' ? '' : `<button type="button" class="btn small" id="botChores" ${kit.state === 'running' || kit.chore ? 'disabled' : ''}>Look through my list now</button>`}</div>`;
  }
  async function botsLive() {
    if (location.hash.split('/')[0] !== '#bots') return;
    try {
      const d = await api('/api/bots');
      const kit = d.bots.find((b) => b.role === 'seeker');
      if (!kit || kit.state !== 'running') { if (!$('botForm')?.contains(document.activeElement)) { await showBots(); return; } }
      else if ($('botLive')) { $('botLive').hidden = false; $('botLive').innerHTML = botLiveHtml(kit); $('botState').textContent = kit.progress?.phase === 'dig' ? 'Digging out apply links…' : 'Sniffing out jobs…'; }
    } catch { /* try again */ }
    botsTimer = setTimeout(botsLive, 1500);
  }
  // Is Kit on this computer's desktop? (kit.py answers on 127.0.0.1:47877) + is it connected (the server saw its key)
  const FOX_LOCAL = 'http://127.0.0.1:47877';
  async function foxCheck(kit) {
    const box = $('bFoxState');
    if (!box) return;
    let local = null;
    try { local = await (await fetch(`${FOX_LOCAL}/kit`, { signal: AbortSignal.timeout(1200) })).json(); } catch { local = null; }
    if (!$('bFoxState')) return;
    const connected = botsData.fox.connected;
    box.className = `bot-fox-state ${connected ? 'ok' : local ? 'warn' : ''}`;
    box.innerHTML = connected ? `🦊 ${esc(kit.name)} is on your desktop and connected: it shows what it's doing live.`
      : local ? `🦊 ${esc(kit.name)} is running on this computer but isn't connected yet.`
        : `${esc(kit.name)} isn't running on this computer. In the project folder run <code>npm run fox</code>, then come back here.`;
    $('bFoxConnect').hidden = !local;
    $('bFoxConnect').textContent = connected ? 'Connect again' : `🦊 Connect ${kit.name}`;
  }

  // ---------------------------------------------------------------- routing
  // #overview, #profiles, #edit/<id>, #queue[/<id>], #pipeline, #tailor, #account, #admin
  let lastView = '';
  async function route() {
    const [view, id] = (location.hash.slice(1) || 'overview').split('/');
    document.querySelectorAll('.view').forEach((v) => { v.hidden = true; });
    if (view !== lastView) flash('');
    if (view !== 'bots') stopBotsStream();
    lastView = view;
    document.body.classList.add('loading');
    try {
      if (view === 'edit') { await showEditor(id); $('view-edit').hidden = false; }
      else if (view === 'queue') { $('view-queue').hidden = false; await showQueue(id); }
      else if (view === 'pipeline') { $('view-pipeline').hidden = false; await showBoard(); }
      else if (view === 'profiles') { $('view-profiles').hidden = false; await showProfiles(); }
      else if (view === 'tailor') { $('view-tailor').hidden = false; header('Tailor (AI)', 'How job descriptions are read and cover letters are written: mode, AI service and key, model and letter style', [['Settings']]); await showTailorSettings(); }
      else if (view === 'share') { $('view-share').hidden = false; await showShareView(id); }
      else if (view === 'shared') { $('view-shared').hidden = false; header('JobLink Shared', 'Job links other members\' paid searches found (free to use), and export / import of your own links', [['Settings']]); await showShared(); }
      else if (view === 'account') { $('view-account').hidden = false; header('Gmail & account', 'Job-search API keys, blocked job sites, Gmail job alerts, sign-in, API token and password', [['Settings']]); await showAccount(); if (id === 'gmail') revealTab($('gmailPanel')); }
      else if (view === 'bots') { $('view-bots').hidden = false; await showBots(); }
      else if (view === 'admin' && me.role === 'admin') { $('view-admin').hidden = false; await showAdmin(); }
      else { $('view-overview').hidden = false; await showOverview(); }
    } catch (e) { flash(e.message, true); } finally { document.body.classList.remove('loading'); window.JCUI?.clampHints(); }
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
  const autoText = (p) => (p.auto?.enabled ? `${p.scheduleText || `Every ${p.auto.everyHours} h`}${DEPTH_NAME[autoDepth(p.auto)] || ''}` : 'Off');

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
      '<a class="btn" href="#queue">Review &amp; apply</a><a class="primary" href="#edit/new">+ New profile</a>');
    const [{ profiles }, replies] = await Promise.all([api('/api/profiles'), api('/api/gmail/replies').catch(() => null)]);
    showSharedAlert();
    showActivity();
    const sum = (s) => profiles.reduce((n, p) => n + (p.counts?.[s] || 0), 0);
    const auto = profiles.filter((p) => p.auto?.enabled).length;
    const rate = replies?.trackReplies && replies.stats.responseRate != null ? `${replies.stats.responseRate}% got an answer` : 'waiting for an answer';
    const tile = (label, value, foot, href, cls = '') => `<a class="kpi ${cls}" href="${href}"><div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-foot">${foot}</div></a>`;
    $('kpis').innerHTML = [
      tile('Profiles', profiles.length, `${auto} on autopilot`, '#profiles'),
      tile('To review', sum('new'), 'new matches in the queues', '#queue', 'accent'),
      tile('Applied', sum('applied'), rate, '#pipeline'),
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
      { done: applied, title: 'Review & apply', text: 'Search now or let autopilot search on a schedule, tailor each match, then apply (the extension fills company forms and marks them applied).',
        state: searched ? `${sum('new')} waiting for review · ${auto} on autopilot` : 'No search yet',
        cta: profiles.length ? `<a class="btn" href="#queue/${esc(profiles[0].id)}">${searched ? 'Open queue' : 'Search now'}</a>` : '<a class="btn" href="#edit/new">Create a profile first</a>' },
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
        <div class="pc-skills">${(p.titles || []).map((t) => `<span class="pill title">${esc(t)}</span>`).join('')}${p.skills.map((s) => `<span class="pill stack">${esc(s)}</span>`).join('')}</div>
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

  // ---------------------------------------------------------------- autopilot schedule (every N hours | weekdays + times)
  const DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const ZONES = ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Phoenix', 'America/Los_Angeles', 'America/Anchorage',
    'Pacific/Honolulu', 'America/Toronto', 'America/Vancouver', 'America/Mexico_City', 'America/Sao_Paulo', 'Europe/London', 'Europe/Berlin',
    'Europe/Paris', 'Europe/Kyiv', 'Asia/Kolkata', 'Asia/Manila', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'UTC'];
  const browserTz = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; } })();
  function schedTimes() { return [...document.querySelectorAll('#autoTimes input')].map((i) => i.value).filter(Boolean); }
  function renderTimes(times) {
    $('autoTimes').innerHTML = times.map((t) => `<span class="t"><input type="time" value="${esc(t)}" aria-label="Time"><button type="button" class="x" title="Remove this time" aria-label="Remove this time">×</button></span>`).join('');
    $('autoTimeAdd').hidden = times.length >= 4;
  }
  function schedRead() {
    return {
      mode: $('autoMode').value, everyHours: Number($('autoEvery').value),
      days: [...document.querySelectorAll('#autoDays .toggle.on')].map((b) => Number(b.dataset.v)),
      times: schedTimes(), tz: $('autoTz').value,
    };
  }
  // "Next run: Mon, Dec 21, 9:00 AM (your time)": the same rule as the server's (src/schedule.js), shown in this browser's time
  function schedPreview() {
    const s = schedRead();
    $('autoWeekly').hidden = s.mode !== 'weekly';
    $('autoEveryBox').hidden = s.mode === 'weekly';
    if (s.mode !== 'weekly') return;
    if (!s.days.length || !s.times.length) { $('autoNext').textContent = 'Pick at least one day and one time.'; return; }
    const next = nextWeekly(s, Date.now());
    $('autoNext').textContent = next ? `Next run: ${new Date(next).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} in your browser's time${s.tz !== browserTz ? ` (${s.times[0]} in ${s.tz})` : ''}. The server must be running then (on Vercel, runs happen at its daily cron).` : '';
  }
  function zoneOffset(ts, tz) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })
      .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
  }
  function nextWeekly(s, from) {
    try {
      const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: s.tz, year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date(from)).map((x) => [x.type, x.value]));
      for (let i = 0; i <= 7; i++) {
        const day = new Date(Date.UTC(p.year, p.month - 1, Number(p.day) + i, 12));
        if (!s.days.includes(day.getUTCDay())) continue;
        for (const t of [...s.times].sort()) {
          const [h, mi] = t.split(':').map(Number);
          const guess = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), h, mi);
          let at = guess - zoneOffset(guess, s.tz);
          at = guess - zoneOffset(at, s.tz);
          if (at > from) return at;
        }
      }
    } catch { /* unknown zone */ }
    return 0;
  }
  $('autoTz').innerHTML = [...new Set([browserTz, ...ZONES])].map((z) => `<option value="${esc(z)}">${esc(z.replace(/_/g, ' '))}${z === browserTz ? ' (this computer)' : ''}</option>`).join('');
  $('autoMode').onchange = schedPreview;
  $('autoTz').onchange = schedPreview;
  document.querySelectorAll('#autoDays .toggle').forEach((b) => { b.onclick = () => { b.classList.toggle('on'); schedPreview(); }; });
  document.querySelectorAll('#autoWeekly [data-days]').forEach((b) => {
    b.onclick = () => { const on = b.dataset.days.split(','); document.querySelectorAll('#autoDays .toggle').forEach((t) => t.classList.toggle('on', on.includes(t.dataset.v))); schedPreview(); };
  });
  $('autoTimes').addEventListener('change', schedPreview);
  $('autoTimes').addEventListener('click', (e) => {
    if (!e.target.closest('.x')) return;
    e.target.closest('.t').remove();
    if (!schedTimes().length) renderTimes(['09:00']);
    $('autoTimeAdd').hidden = schedTimes().length >= 4;
    schedPreview();
  });
  $('autoTimeAdd').onclick = () => { const t = schedTimes(); renderTimes([...t, t.length ? '17:00' : '09:00'].slice(0, 4)); schedPreview(); };
  function schedLoad(a = {}) {
    $('autoMode').value = a.mode === 'weekly' ? 'weekly' : 'every';
    const days = a.days?.length ? a.days.map(String) : ['1', '2', '3', '4', '5'];
    document.querySelectorAll('#autoDays .toggle').forEach((b) => b.classList.toggle('on', days.includes(b.dataset.v)));
    renderTimes(a.times?.length ? a.times : ['09:00']);
    const tz = a.mode === 'weekly' && a.tz ? a.tz : browserTz;
    if (![...$('autoTz').options].some((o) => o.value === tz)) $('autoTz').insertAdjacentHTML('afterbegin', `<option value="${esc(tz)}">${esc(tz.replace(/_/g, ' '))}</option>`);
    $('autoTz').value = tz;
    schedPreview();
  }

  let editing = null;
  let editingResumeText = ''; // resume text kept with the profile (not shown in the form)
  // answers the autofill extension learned (profile.learnedAnswers); sent back on save only when edited here
  let editingLearned = [];
  let learnedDirty = false;
  // "Experience by skill" (profile.skillNotes): written from the resume, edited here, used by the extension's answers
  let editingNotes = [];
  function renderNotes() {
    $('notesCount').textContent = editingNotes.length ? `(${editingNotes.length})` : '';
    const list = $('notesList');
    if (!editingNotes.length) {
      list.innerHTML = '<p class="meta empty-learned">None yet. Click ✨ Write from my resume, or add one yourself.</p>';
      return;
    }
    list.innerHTML = editingNotes.map((n, i) => `<div class="learned-row note-row">
        <div class="lq"><input maxlength="60" data-nskill="${i}" value="${esc(n.skill)}" aria-label="Skill" placeholder="Skill">
          <label class="meta">Years <input type="number" min="0" max="60" step="0.5" data-nyears="${i}" value="${n.years ?? ''}" aria-label="Years with ${esc(n.skill)}"></label></div>
        <textarea rows="3" maxlength="1200" data-ntext="${i}" aria-label="Experience with ${esc(n.skill)}">${esc(n.text)}</textarea>
        <button type="button" class="btn ghost small" data-ndel="${i}" aria-label="Remove ${esc(n.skill)}">✕</button>
      </div>`).join('');
    list.querySelectorAll('[data-nskill]').forEach((el) => { el.oninput = () => { editingNotes[Number(el.dataset.nskill)].skill = el.value; }; });
    list.querySelectorAll('[data-nyears]').forEach((el) => { el.oninput = () => { editingNotes[Number(el.dataset.nyears)].years = el.value === '' ? null : Number(el.value); }; });
    list.querySelectorAll('[data-ntext]').forEach((el) => { el.oninput = () => { editingNotes[Number(el.dataset.ntext)].text = el.value; }; });
    list.querySelectorAll('[data-ndel]').forEach((b) => { b.onclick = () => { editingNotes.splice(Number(b.dataset.ndel), 1); renderNotes(); }; });
  }
  $('notesAdd').onclick = () => { editingNotes.push({ skill: '', years: null, text: '' }); renderNotes(); $('notesList').querySelector('[data-nskill]:last-of-type')?.focus(); };
  $('notesGen').onclick = async () => {
    const msg = (t, err) => { $('notesMsg').textContent = t; $('notesMsg').className = `site-msg${err ? ' err' : ''}`; };
    if (!editing) { msg('Save the profile first (with its resume), then click again.', true); return; }
    if (editingNotes.some((n) => n.text.trim()) && !confirm('Replace these notes with new ones written from the saved resume?')) return;
    $('notesGen').disabled = true;
    msg('Writing from your resume…');
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(editing)}/skill-notes`, { method: 'POST', body: {} });
      editingNotes = r.notes.map((n) => ({ ...n }));
      renderNotes();
      msg(r.notes.length
        ? `${r.engine === 'ai' ? `Written by ${r.who}` : 'Made from your resume\'s bullets'}: ${r.notes.length} skill${r.notes.length === 1 ? '' : 's'}. Check them, then save the profile.${r.engine !== 'ai' && r.why ? ` (${r.why})` : ''}`
        : 'The saved resume doesn\'t show your skills in its job bullets. Add notes yourself.', !r.notes.length);
    } catch (err) { msg(err.message, true); }
    $('notesGen').disabled = false;
  };

  function renderLearned() {
    const box = $('learnedBox');
    box.hidden = !editing;
    $('learnedCount').textContent = editingLearned.length ? `(${editingLearned.length})` : '';
    $('learnedClear').hidden = !editingLearned.length;
    const list = $('learnedList');
    if (!editingLearned.length) {
      list.innerHTML = '<p class="meta empty-learned">None yet. When you answer a question on an application form yourself, the extension remembers it here.</p>';
      return;
    }
    list.innerHTML = editingLearned.map((a, i) => `<div class="learned-row">
        <div class="lq"><b>${esc(a.label || a.q)}</b><span class="meta">${a.company ? `${esc(a.company)} · ` : ''}${esc(String(a.at || '').slice(0, 10))}</span></div>
        ${a.value.length > 80 || a.value.includes('\n')
    ? `<textarea rows="3" maxlength="3000" data-li="${i}" aria-label="Answer">${esc(a.value)}</textarea>`
    : `<input maxlength="3000" data-li="${i}" value="${esc(a.value)}" aria-label="Answer">`}
        <button type="button" class="btn ghost small" data-ldel="${i}" aria-label="Forget this answer">✕</button>
      </div>`).join('');
    list.querySelectorAll('[data-li]').forEach((el) => {
      el.oninput = () => { editingLearned[Number(el.dataset.li)].value = el.value; learnedDirty = true; };
    });
    list.querySelectorAll('[data-ldel]').forEach((b) => {
      b.onclick = () => { editingLearned.splice(Number(b.dataset.ldel), 1); learnedDirty = true; renderLearned(); };
    });
  }
  $('learnedClear').onclick = () => {
    if (!confirm('Forget all the answers the extension remembered for this profile? (Saved when you save the profile.)')) return;
    editingLearned = [];
    learnedDirty = true;
    renderLearned();
  };
  async function showEditor(id) {
    await loadRegions();
    $('formError').textContent = '';
    let p = { country: 'us', days: 7, workTypes: ['remote', 'hybrid', 'onsite'], auto: { enabled: false, everyHours: 6, maxPerRun: 0 }, links: {}, answers: {}, skills: [], exclude: [], platforms: [] };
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
    set('pTitles', (p.titles || []).join(', '));
    set('pSkills', (p.skills || []).join(', ')); set('pMatch', p.match || 'any'); set('pCountry', p.country || 'us');
    set('pKnown', (p.knownSkills || []).join(', ')); set('pMinFit', String(p.minFit || 0));
    editingResumeText = p.resumeText || '';
    set('pResumeName', p.resumeFileName || '');
    editingLearned = (p.learnedAnswers || []).map((a) => ({ ...a }));
    editingNotes = (p.skillNotes || []).map((n) => ({ ...n }));
    $('notesMsg').textContent = '';
    renderNotes();
    learnedDirty = false;
    renderLearned();
    $('pResumeMsg').textContent = '';
    set('pDays', String(p.days || 7)); set('pSalMin', p.salaryMin); set('pSalMax', p.salaryMax);
    set('pExclude', (p.exclude || []).join(', ')); set('pPlatforms', (p.platforms || []).join(', '));
    set('aAuth', p.answers?.workAuthorization); set('aSponsor', p.answers?.needsSponsorship); set('aRelocate', p.answers?.willingToRelocate);
    set('aNotice', p.answers?.noticePeriod); set('aSalary', p.answers?.salaryExpectation); set('aExtra', p.answers?.extra);
    set('aHeard', p.answers?.heardFrom); set('aPolicies', p.answers?.acknowledgePolicies);
    set('aPreferred', p.answers?.preferredName); set('aPronouns', p.answers?.pronouns); set('aOver18', p.answers?.over18);
    set('aAddress', p.answers?.address); set('aPostal', p.answers?.postalCode);
    for (const [id, k] of EEO_FIELDS) set(id, p.eeo?.[k]);
    set('pCover', p.coverLetter || '');
    $('autoOn').checked = Boolean(p.auto?.enabled);
    $('autoDepth').value = autoDepth(p.auto);
    set('autoEvery', String(p.auto?.everyHours || 6)); set('autoMax', String(p.auto?.maxPerRun || 0));
    if (![...$('autoMax').options].some((o) => o.value === String(p.auto?.maxPerRun || 0))) $('autoMax').add(new Option(String(p.auto.maxPerRun), String(p.auto.maxPerRun), true, true));
    schedLoad(p.auto);
    set('autoTailor', p.auto?.tailor || 'off'); set('autoTailorMax', p.auto?.tailorMax || 5);
    document.querySelectorAll('#pWork .toggle').forEach((b) => b.classList.toggle('on', (p.workTypes || []).includes(b.dataset.v)));
  }

  // profile editor id -> profile.eeo key (Voluntary self-identification)
  const EEO_FIELDS = [['eGender', 'gender'], ['eHispanic', 'hispanic'], ['eRace', 'race'], ['eVeteran', 'veteran'],
    ['eDisability', 'disability'], ['eTransgender', 'transgender'], ['eOrientation', 'orientation']];

  function readEditor() {
    const v = (id) => $(id).value.trim();
    return {
      label: v('pLabel'), fullName: v('pFullName'), email: v('pEmail'), phone: v('pPhone'), location: v('pLocation'),
      headline: v('pHeadline'), yearsExperience: v('pYears'), summary: v('pSummary'),
      links: { linkedin: v('pLinkedin'), github: v('pGithub'), portfolio: v('pPortfolio'), resume: v('pResume') },
      titles: v('pTitles'), skills: v('pSkills'), match: v('pMatch'), country: v('pCountry'), days: Number(v('pDays')),
      knownSkills: v('pKnown'), minFit: Number(v('pMinFit')), resumeText: editingResumeText, resumeFileName: v('pResumeName'),
      workTypes: [...document.querySelectorAll('#pWork .toggle.on')].map((b) => b.dataset.v),
      salaryMin: v('pSalMin'), salaryMax: v('pSalMax'), exclude: v('pExclude'), platforms: v('pPlatforms'),
      answers: {
        workAuthorization: v('aAuth'), needsSponsorship: v('aSponsor'), willingToRelocate: v('aRelocate'),
        noticePeriod: v('aNotice'), salaryExpectation: v('aSalary'), extra: v('aExtra'),
        heardFrom: v('aHeard'), acknowledgePolicies: v('aPolicies'),
        preferredName: v('aPreferred'), pronouns: v('aPronouns'), over18: v('aOver18'),
        address: v('aAddress'), postalCode: v('aPostal'),
      },
      eeo: Object.fromEntries(EEO_FIELDS.map(([id, k]) => [k, v(id)]).filter(([, x]) => x)),
      coverLetter: $('pCover').value,
      auto: { enabled: $('autoOn').checked, ...schedRead(), maxPerRun: Number(v('autoMax')), depth: $('autoDepth').value, tailor: v('autoTailor'), tailorMax: Number(v('autoTailorMax')) },
      // only when edited here: the extension may have learned new answers since the editor opened
      ...(learnedDirty && { learnedAnswers: editingLearned.filter((a) => a.value.trim()) }),
      skillNotes: editingNotes.filter((n) => n.skill.trim() && n.text.trim()),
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
    // what applicant systems would trip over in this file (the text read from it is what they get too)
    if (r.readability?.length) {
      $('pResumeMsg').className = 'site-msg warn';
      $('pResumeMsg').innerHTML = `${esc($('pResumeMsg').textContent)}<br><b>⚠ This file may not read cleanly in applicant systems:</b><ul>${r.readability.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`;
    }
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
        $('pResumeName').value = file.name.replace(/\.[^.]+$/, ''); // tailored resumes keep the uploaded file's name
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
  // Replies by email: when the job list opens and Gmail wasn't read for half an hour, it is read now (in the
  // background), so Interview / Rejected / the interview links show without waiting for the next scheduled import
  async function gmailKick() {
    const last = Number(sessionStorage.getItem('jc.gmailKick') || 0);
    if (Date.now() - last < 30 * 60_000) return;
    sessionStorage.setItem('jc.gmailKick', String(Date.now()));
    const g = await api('/api/gmail').catch(() => null);
    if (!g?.connected || g.status !== 'ok' || g.trackReplies === false) return;
    if (g.lastSyncAt && Date.now() - Date.parse(g.lastSyncAt) < 30 * 60_000) return;
    const r = await api('/api/gmail/sync', { method: 'POST', body: {} }).catch(() => null);
    if (r?.sync?.replies?.matched && location.hash.startsWith('#queue') && !busy()) reload();
  }
  async function showQueue(id) {
    gmailKick().catch(() => {});
    if (!id) {
      // #queue with no profile: the last one opened, else the first.
      profileCache = (await api('/api/profiles')).profiles;
      if (!profileCache.length) {
        header('Review & apply', 'Step 2: the jobs found for each profile', [['Workflow'], ['2 · Review & apply']]);
        $('queueInfo').textContent = '';
        $('queueTabs').innerHTML = '';
        $('queueProfileSel').innerHTML = '';
        $('autoApplyBtn').hidden = true;
        $('queueFilters').hidden = true;
        $('queuePager').hidden = true;
        $('queueList').innerHTML = '<div class="empty" data-icon="👤"><strong>No profiles yet</strong>The apply queue fills up once a profile has searched.<br><a class="primary" href="#edit/new">+ New profile</a></div>';
        return;
      }
      const last = localStorage.getItem('jc.queueProfile');
      const pick = profileCache.find((x) => x.id === last) || profileCache[0];
      history.replaceState(null, '', `#queue/${pick.id}`);
      id = pick.id;
    }
    if (queueProfile?.id !== id) {
      queueStatus = 'new';
      matchesById = {};
      if (!aa.running) { $('autoApply').hidden = true; aa.results = []; }
    }
    queueProfile = (await api(`/api/profiles/${encodeURIComponent(id)}`)).profile;
    localStorage.setItem('jc.queueProfile', id);
    const p = queueProfile;
    $('queueTitle').textContent = `Apply queue: ${p.label}`;
    header(p.label, `Step 2: search, review the matches for ${p.fullName} and apply`, [['Workflow'], ['2 · Review & apply', '#queue'], [p.label]]);
    if (!profileCache.some((x) => x.id === p.id)) profileCache = (await api('/api/profiles')).profiles;
    $('queueProfileSel').innerHTML = profileCache.map((x) => `<option value="${esc(x.id)}">${esc(x.label)}</option>`).join('');
    $('queueProfileSel').value = p.id;
    $('queueEdit').href = `#edit/${p.id}`;
    $('autoApplyBtn').hidden = false;
    $('queueFilters').hidden = false;
    const run = p.lastRun;
    $('queueInfo').innerHTML = `<span class="dot ${run?.error ? 'bad' : p.auto?.enabled ? 'on' : ''}"></span>`
      + esc(`${[...(p.titles || []), ...p.skills].join(', ')} · ${p.workTypes.join('/')} · ${p.country.toUpperCase()} · `
      + (p.auto?.enabled ? `autopilot ${p.auto.mode === 'weekly' ? (p.scheduleText || 'weekly') : `every ${p.auto.everyHours} h`}, next ${when(p.nextRunAt)}` : 'autopilot off')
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

  // LinkedIn / Indeed jobs: the company's own application link (company-link.js) and where it came from
  const LINK_VIA = { linkedin: 'the LinkedIn listing\'s apply link (Apify)', indeed: 'the Indeed listing\'s apply link (Apify)', board: 'the company\'s job board', ai: 'AI web search, checked', apify: 'the company\'s career site, via Apify', openai: 'OpenAI web search, checked', listing: 'the listing' };
  const isLinkedIn = (j) => (j.platform || '') === 'linkedin' || /linkedin\.com\/(comm\/)?jobs\/view/i.test(j.url || '');
  const isIndeed = (j) => (j.platform || '') === 'indeed' || /(^|\.)indeed\.[a-z.]+\/(viewjob|rc\/clk|m\/viewjob)/i.test(String(j.url || '').replace(/^https?:\/\//, ''));
  const isGlassdoor = (j) => (j.platform || '') === 'glassdoor' && /[?&]jl=\d/.test(j.url || '');
  const linkSiteOf = (j) => (isLinkedIn(j) ? 'linkedin' : isIndeed(j) ? 'indeed' : isGlassdoor(j) ? 'glassdoor' : '');
  const SITE_MARK = { linkedin: ['in', 'LinkedIn'], indeed: ['i', 'Indeed'], glassdoor: ['g', 'Glassdoor'] };
  function linkPill(m) {
    const c = m.companyLink;
    if (!c) return '';
    const [mark, siteName] = SITE_MARK[c.from || linkSiteOf(m.job)] || SITE_MARK.linkedin;
    if (c.state === 'pending') return `<span class="pill pending" title="Looking for this job on the company's own site: ${siteName === 'LinkedIn' ? 'its LinkedIn job page (Apify), ' : ''}its job board, then the Codex AI (web search) with the ${siteName} description">🔎 finding company link…</span>`;
    if (c.state === 'none') return `<span class="pill muted" title="${esc(c.why || 'Not found on the company\'s board, career sites or the web')}">no company link</span>`;
    if (c.via === 'ai' || c.via === 'openai') return `<span class="pill clink ai" title="${siteName} listing → ${esc(c.who || (c.via === 'openai' ? 'OpenAI' : 'AI'))} web search found the company's own posting (${esc(c.checked === 'board' ? 'checked on its job board' : 'checked: the page names this job')})">🤖 company link · ${esc(c.who || (c.via === 'openai' ? 'OpenAI' : 'AI'))}</span>`;
    const from = c.via === c.from || c.via === 'linkedin' || c.via === 'indeed' ? `The ${siteName} listing's own apply link (read through Apify): it sends applicants to the company's site`
      : `From the ${siteName} listing: the same job found on ${LINK_VIA[c.via] || 'the company\'s site'}`;
    return `<span class="pill clink" title="${esc(from)}"><b class="${mark === 'i' ? 'indeed' : mark === 'g' ? 'glassdoor' : ''}">${mark}</b> ${siteName} → company link</span>`;
  }
  function linkButton(m) {
    if (m.status !== 'new' || !linkSiteOf(m.job) || m.companyLink?.state === 'found' || m.companyLink?.state === 'pending') return '';
    if (m.job.companyUrl && !m.companyLink) return '';
    return `<button type="button" class="btn" data-act="find-link" title="Look for this job on the company's own site: ${linkSiteOf(m.job) === 'linkedin' ? 'its LinkedIn job page (Apify), ' : ''}its job board, then the Codex AI's web search with the listing's description and link">🔎 ${m.companyLink ? 'Try again' : 'Find company link'}</button>`;
  }
  // the latest email about this job (Gmail reply tracking, gmail-replies.js): what it said, and its interview /
  // scheduling / assessment link (2026-12-24 user request: "see the jobs applied with status from invite / interview /
  // reject mails in the Review & apply job list")
  const REPLY_LINE = { offer: ['🎉', 'Offer', 'ok'], rejected: ['✕', 'Rejected', 'bad'], interview: ['📅', 'Interview invite', 'ok'], assessment: ['📝', 'Assessment', 'warn'], received: ['📨', 'Application received', ''], viewed: ['👀', 'Application viewed', ''], other: ['✉', 'Email', ''] };
  const LINK_TEXT = { meeting: 'Join the call ↗', schedule: 'Pick a time ↗', assessment: 'Start the assessment ↗' };
  function replyLink(r) {
    const l = r?.link || (r?.links || [])[0];
    if (!l || !/^https:\/\//.test(l.url || '')) return '';
    return `<a class="btn small ${l.kind === 'assessment' ? '' : 'primary-soft'}" href="${esc(l.url)}" target="_blank" rel="noopener noreferrer" title="${esc(l.host || '')}${r.verified === false ? ' — the sender was not verified by Gmail: check it is real before you open it' : ''}">${LINK_TEXT[l.kind] || 'Open link ↗'}</a>`;
  }
  function replyLine(m) {
    if (!m.lastReply) return '';
    const first = m.replies?.[0] || {};
    const r = { ...first, ...m.lastReply, subject: m.lastReply.subject || first.subject || '', verified: m.lastReply.verified ?? first.verified };
    if (!r.link && r.kind !== 'rejected') r.link = (m.replies || []).find((x) => x.links?.length)?.links[0];
    const [icon, label, cls] = REPLY_LINE[r.kind] || REPLY_LINE.other;
    const when = r.when && r.kind !== 'rejected' ? ` · <b>${esc(new Date(r.when).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}</b>` : '';
    return `<div class="reply-line ${cls}" title="${esc(r.subject)}"><span class="pill reply-${esc(r.kind)}">${icon} ${label}</span>`
      + `<span class="meta">by email ${esc(ago(r.at))}${when}${r.verified === false ? ' · <span title="Gmail could not verify the sender, so the status was not changed">unverified sender</span>' : ''}</span>`
      + `${r.kind === 'rejected' ? '' : replyLink(r)}</div>`;
  }
  const DUP_WHY = { link: 'Same posting: a shared link, or the same title at the same company', title: 'Same company and nearly the same title (and description, when both have one)', text: 'Same company and the same job description' };
  const NEXT_STEP = { new: 'Open it, then apply on the job site', applied: 'Waiting for an answer', interview: 'Interviewing', offer: 'Offer received' };

  // ---------------------------------------------------------------- queue search and filters
  // Filtered on the server (queue-filter.js), so the CSV export downloads exactly what is listed. The filters
  // stay set while you switch stages and profiles.
  const WORK_TYPES = ['remote', 'hybrid', 'onsite'];
  const qf = { q: '', platform: '', work: [], minFit: '', salary: '', since: '', posted: '', link: '', sort: 'best' };
  const filtersOn = () => Boolean(qf.q.trim() || qf.platform || qf.work.length || qf.minFit || qf.salary || qf.since || qf.posted || qf.link);
  function queueParams() {
    const ps = new URLSearchParams();
    if (queueStatus) ps.set('status', queueStatus);
    if (qf.q.trim()) ps.set('q', qf.q.trim());
    if (qf.platform) ps.set('platform', qf.platform);
    if (qf.work.length) ps.set('work', qf.work.join(','));
    for (const key of ['minFit', 'salary', 'since', 'posted', 'link']) if (qf[key]) ps.set(key, qf[key]);
    if (qf.sort !== 'best') ps.set('sort', qf.sort);
    return ps;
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
    // ("linkedin+link" = its jobs with the company's own link found: listed right under the site)
    const sites = Object.entries(f.platform).filter(([x]) => !x.endsWith('+link')).sort((a, b) => b[1] - a[1]);
    if (qf.platform && !qf.platform.endsWith('+link') && !f.platform[qf.platform]) sites.push([qf.platform, 0]);
    $('qfSite').innerHTML = `<option value="">All job sites (${total})</option>`
      + sites.map(([site, n]) => {
        const sub = f.platform[`${site}+link`] || (qf.platform === `${site}+link` ? 0 : null);
        return `<option value="${esc(site)}">${esc(PLATFORM[site] || site)} (${n})</option>`
          + (sub != null ? `<option value="${esc(site)}+link">\u00a0\u00a0↳ ${esc(PLATFORM[site] || site)} → company link (${sub})</option>` : '');
      }).join('');
    $('qfSite').value = qf.platform;
    // company links of LinkedIn / Indeed jobs (the listing's apply link, the company's board, or the Codex AI)
    const L = f.link || {};
    $('qfLink').hidden = !L.linkedin && !L.indeed && !L.glassdoor && !qf.link;
    $('qfLink').innerHTML = [['', 'Any company link'], ['linkedin', `LinkedIn jobs (${L.linkedin || 0})`], ...(L.indeed || qf.link === 'indeed' ? [['indeed', `Indeed jobs (${L.indeed || 0})`]] : []),
      ...(L.glassdoor || qf.link === 'glassdoor' ? [['glassdoor', `Glassdoor jobs (${L.glassdoor || 0})`]] : []),
      ['found', `🔗 With company link (${L.found || 0})`],
      ['listing', `\u00a0\u00a0↳ from the listing (${L.listing || 0})`], ['ai', `\u00a0\u00a0↳ 🤖 found by AI (${L.ai || 0})`],
      ['pending', `🔎 Still looking (${L.pending || 0})`], ['none', `Not found (${L.none || 0})`]]
      .map(([v, t]) => `<option value="${v}">${esc(t)}</option>`).join('');
    $('qfLink').value = qf.link;
    $('qfFindLinks').hidden = !L.unchecked;
    $('qfFindLinks').textContent = `🔎 Find company links (${L.unchecked || 0})`;
    clearTimeout(linkPoll);
    // while links are being looked up: ask the server to go on (on Vercel the lookups run only inside requests), then
    // show what was found; quicker at first
    if (L.pending) {
      const pid = queueProfile?.id;
      linkPoll = setTimeout(async () => {
        if (!location.hash.startsWith('#queue') || busy() || !pid) return;
        await api(`/api/profiles/${encodeURIComponent(pid)}/company-links`, { method: 'POST', body: { resolve: true } }).catch(() => {});
        if (location.hash.startsWith('#queue') && !busy()) reload();
      }, linkPollMs);
      linkPollMs = Math.min(linkPollMs + 4000, 20000);
    } else linkPollMs = 6000;
    $('qfWork').innerHTML = WORK_TYPES.map((w) => `<button type="button" class="toggle ${qf.work.includes(w) ? 'on' : ''}" data-w="${w}" aria-pressed="${qf.work.includes(w)}">`
      + `${w[0].toUpperCase()}${w.slice(1)}<span class="n">${f.workType[w] || 0}</span></button>`).join('');
    $('qfFit').hidden = !f.withFit && !qf.minFit;
    for (const id of ['qfSite', 'qfFit', 'qfSalary', 'qfSince', 'qfPosted', 'qfLink']) $(id).classList.toggle('on', Boolean($(id).value));
    const where = queueStatus ? `in ${STATUS_LABEL[queueStatus]}` : 'in the whole queue';
    $('qfCount').innerHTML = filtersOn()
      ? `<b>${matched}</b> of ${plural(total, 'job')} ${esc(where)} match`
      : `${plural(total, 'job')} ${esc(where)}`;
    $('qfClear').hidden = !filtersOn();
    $('clearJobsBtn').hidden = !CLEARABLE.includes(queueStatus) || !matched;
  }

  let qfTimer;
  let linkPoll;
  let linkPollMs = 6000;
  let loadSeq = 0;
  const reload = (delay = 0) => {
    clearTimeout(qfTimer);
    qfTimer = setTimeout(() => { loadMatches().catch((err) => flash(err.message, true)); }, delay);
  };
  $('qfText').addEventListener('input', () => { qf.q = $('qfText').value; reload(250); });
  $('qfText').addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && $('qfText').value) { e.preventDefault(); $('qfText').value = ''; qf.q = ''; reload(); }
  });
  $('queueFilters').addEventListener('submit', (e) => { e.preventDefault(); qf.q = $('qfText').value; reload(); });
  for (const [id, key] of [['qfSite', 'platform'], ['qfFit', 'minFit'], ['qfSalary', 'salary'], ['qfSince', 'since'], ['qfPosted', 'posted'], ['qfLink', 'link'], ['qfSort', 'sort']]) {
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
    Object.assign(qf, { q: '', platform: '', work: [], minFit: '', salary: '', since: '', posted: '', link: '' });
    for (const id of ['qfText', 'qfFit', 'qfSalary', 'qfSince', 'qfPosted', 'qfLink']) $(id).value = '';
    reload();
  }
  $('qfClear').onclick = clearFilters;
  // LinkedIn jobs never looked up (found before this feature): look them up now, in the background
  $('qfFindLinks').onclick = async () => {
    $('qfFindLinks').disabled = true;
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/company-links`, { method: 'POST', body: {} });
      flash(r.queued ? `Looking up the company links of ${plural(r.queued, 'LinkedIn / Indeed / Glassdoor job')}: they show up on the cards as they're found.` : 'Nothing to look up.', false, 6000);
      reload();
    } catch (e) { flash(e.message, true); } finally { $('qfFindLinks').disabled = false; }
  };

  // ---------------------------------------------------------------- 🗑 Clear jobs (POST /api/profiles/:id/clear)
  // Removes the jobs listed in a stage still to apply to (New, Skipped, or both in "Everything"): the
  // filtered ones or the whole stage. Applied jobs and Track are never touched. "Keep them out" (default) stops later
  // searches from adding them again.
  const CLEARABLE = ['new', 'skipped', ''];
  const cj = { counts: null };
  const clearBody = (scope) => {
    const body = { status: queueStatus };
    if (scope === 'filtered') {
      if (qf.q.trim()) body.q = qf.q.trim();
      if (qf.platform) body.platform = qf.platform;
      if (qf.work.length) body.work = qf.work.join(',');
      for (const key of ['minFit', 'salary', 'since', 'posted', 'link']) if (qf[key]) body[key] = qf[key];
    }
    return body;
  };
  const clearUrl = () => `/api/profiles/${encodeURIComponent(queueProfile.id)}/clear`;
  const cjScope = () => (filtersOn() ? document.querySelector('input[name="cjScope"]:checked').value : 'all');
  function cjRender() {
    const n = cj.counts[cjScope()].count;
    const where = queueStatus ? STATUS_LABEL[queueStatus] : 'New and Skipped';
    $('cjLead').innerHTML = `Removes job links from <b>${esc(queueProfile.label)}</b>'s queue (${esc(where)}). `
      + 'Jobs you applied to and everything in Track stay as they are. This can\'t be undone.';
    $('cjFiltered').textContent = `Only the ${plural(cj.counts.filtered.count, 'job')} that match your search and filters`;
    $('cjAll').textContent = `All ${plural(cj.counts.all.count, 'job')} in ${where}`;
    $('cjGo').textContent = `Clear ${plural(n, 'job')}`;
    $('cjGo').disabled = !n;
  }
  $('clearJobsBtn').onclick = async () => {
    if (aa.running || ext.run?.active) { flash('Wait until ⚡ Auto apply has finished.', true); return; }
    try {
      const [filtered, all] = await Promise.all([
        filtersOn() ? api(clearUrl(), { method: 'POST', body: { ...clearBody('filtered'), dryRun: true } }) : null,
        api(clearUrl(), { method: 'POST', body: { ...clearBody('all'), dryRun: true } }),
      ]);
      cj.counts = { filtered: filtered || all, all };
    } catch (err) { flash(err.message, true); return; }
    $('cjScope').hidden = !filtersOn();
    document.querySelector('input[name="cjScope"][value="filtered"]').checked = true;
    $('cjKeepOut').checked = true;
    const earlier = queueProfile.clearedCount || 0;
    $('cjEarlier').hidden = !earlier;
    $('cjEarlier').innerHTML = earlier ? `${plural(earlier, 'job')} cleared earlier ${earlier === 1 ? 'is' : 'are'} kept out of searches. `
      + '<button type="button" class="aa-link" id="cjForget">Let them come back</button>' : '';
    cjRender();
    $('clearJobs').showModal();
  };
  $('cjScope').addEventListener('change', cjRender);
  $('cjCancel').onclick = () => $('clearJobs').close();
  $('clearJobs').addEventListener('click', async (e) => {
    if (!e.target.closest('#cjForget')) return;
    try {
      const { profile } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/cleared`, { method: 'DELETE' });
      queueProfile.clearedCount = profile.clearedCount;
      $('cjEarlier').hidden = true;
      flash('Jobs cleared earlier can be found again by the next search.');
    } catch (err) { flash(err.message, true); }
  });
  $('cjGo').onclick = async () => {
    $('cjGo').disabled = true;
    try {
      const r = await api(clearUrl(), { method: 'POST', body: { ...clearBody(cjScope()), keepOut: $('cjKeepOut').checked } });
      $('clearJobs').close();
      flash(`${plural(r.cleared, 'job')} cleared${r.keptOut ? ': later searches won\'t add them again' : ''}.`);
      matchesById = {}; // the cleared ones are gone
      await showQueue(queueProfile.id);
      counts();
    } catch (err) { flash(err.message, true); $('cjGo').disabled = false; }
  };
  // "/" jumps to the search box (when not typing somewhere else)
  document.addEventListener('keydown', (e) => {
    if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || $('view-queue').hidden || $('queueFilters').hidden) return;
    if (e.target.closest('input, textarea, select, [contenteditable="true"]')) return;
    e.preventDefault();
    $('qfText').focus();
  });

  // ‹ Previous  1 … 4 [5] 6 … 12  Next ›   ·  41–60 of 233 jobs  ·  20 per page
  function renderPager({ page = 1, pages = 1, perPage = pg.perPage, matched = 0 }) {
    const el = $('queuePager');
    if (!matched) { el.hidden = true; return; }
    el.hidden = false;
    const nums = [...new Set([1, page - 1, page, page + 1, pages].filter((n) => n >= 1 && n <= pages))].sort((a, b) => a - b);
    const btns = [];
    nums.forEach((n, i) => {
      if (i && n - nums[i - 1] > 1) btns.push('<span class="pg-gap" aria-hidden="true">…</span>');
      btns.push(`<button type="button" class="pg-num ${n === page ? 'on' : ''}" data-page="${n}" ${n === page ? 'aria-current="page"' : ''} aria-label="Page ${n}">${n}</button>`);
    });
    const from = (page - 1) * perPage + 1;
    const to = Math.min(page * perPage, matched);
    el.innerHTML = `<span class="pg-info">${from}–${to} of ${plural(matched, 'job')}</span>
      <div class="pg-nav">${pages > 1 ? `<button type="button" class="pg-step" data-page="${page - 1}" ${page <= 1 ? 'disabled' : ''}>‹ Previous</button>${btns.join('')}<button type="button" class="pg-step" data-page="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next ›</button>` : ''}</div>
      <label class="pg-per">Show <select id="pgPer" aria-label="Jobs per page">${[10, 20, 50, 100, 2000].map((n) => `<option value="${n}" ${n === perPage ? 'selected' : ''}>${n === 2000 ? 'All' : n}</option>`).join('')}</select> a page</label>`;
  }
  $('queuePager').addEventListener('click', (e) => {
    const b = e.target.closest('[data-page]');
    if (!b || b.disabled) return;
    pg.page = Number(b.dataset.page);
    loadMatches().then(() => $('queueTabs').scrollIntoView({ block: 'start', behavior: 'smooth' })).catch((err) => flash(err.message, true));
  });
  $('queuePager').addEventListener('change', (e) => {
    if (e.target.id !== 'pgPer') return;
    pg.perPage = Number(e.target.value) || 20;
    localStorage.setItem('jc.perPage', String(pg.perPage));
    pg.page = 1;
    loadMatches().catch((err) => flash(err.message, true));
  });

  let matchesById = {}; // every job seen in this profile's queue (this page, and ⚡ Auto apply's list)

  // ---- ATS match: the posting's keywords found in the resume, before (uploaded) → after (tailored). An estimate.
  const atsTone = (n) => (n >= 75 ? 'hi' : n >= 50 ? 'mid' : 'lo');
  function atsChip(m) {
    const a = m.ats;
    if (!a || (a.before == null && a.after == null)) return '';
    const warn = (a.checks || []).filter((c) => !c.ok);
    if (a.after == null && !warn.length) return ''; // not tailored, nothing to warn about: the fit ring already shows it
    if (a.kw && !a.kw.some((k) => /^\d+s:/.test(k)) && a.after == null) { // a bare link: only its title is known
      return warn.length ? `<span class="pill ats mid" title="${esc(warn.map((c) => `⚠ ${c.text}`).join('\n'))}">ATS ⚠ ${warn.length}</span>` : '';
    }
    const last = a.after ?? a.before;
    const tip = `ATS match (an estimate): ${a.after != null && a.before != null ? `${a.before}% of the posting's keywords in your resume, ${a.after}% in the tailored one` : `${last}% of the posting's keywords in your resume`}.${a.missing?.length ? ` Missing: ${a.missing.slice(0, 6).join(', ')}.` : ''}`;
    return `<span class="pill ats ${atsTone(last)}" title="${esc(tip + warn.map((c) => `\n⚠ ${c.text}`).join(''))}">ATS ${a.after != null && a.before != null && a.after !== a.before ? `${a.before} → ${a.after}%` : `${last}%`}${warn.length ? ` · ⚠ ${warn.length}` : ''}</span>`;
  }
  // the posting's skills found / missing in the resume that would be sent (src/ats-score.js `skills`); null when the
  // posting named no skills (a bare link) or there's no ATS match yet
  const atsSkills = (m) => (m?.ats?.skills && (m.ats.skills.have.length || m.ats.skills.miss.length) ? m.ats.skills : null);
  const atsSlot = (m) => `<span class="ats-slot" data-ats-for="${esc(m.id)}">${atsChip(m)}</span>`;
  function atsBox(m) {
    const a = m.ats;
    if (!a) return m.tailored ? '<p class="meta">Working out the ATS match…</p>' : '';
    const bar = (label, n, cls) => (n == null ? '' : `<div class="ats-row ${cls}"><span>${label}</span><div class="ats-bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${n}" aria-label="${esc(label)}"><i class="${atsTone(n)}" style="width:${n}%"></i></div><b>${n}%</b></div>`);
    const chips = (list, cls, mark) => list.map((x) => `<span class="sk ${cls}">${mark} ${esc(x)}</span>`).join('');
    return `<h4>ATS match <span class="meta">the posting's ${plural(a.keywords, 'keyword')} found in your resume · an estimate (most applicant systems don't score)</span></h4>
      <div class="ats-rows">${bar('Your resume', a.before, 'before')}${bar('Tailored resume', a.after, 'after')}</div>
      ${a.after == null && a.before != null ? '<p class="meta">Tick "the resume too" and tailor again to see the tailored resume\'s score.</p>' : ''}
      ${a.gained?.length ? `<div class="aa-skills"><span class="meta">Added by tailoring:</span> ${chips(a.gained, 'add', '+')}</div>` : ''}
      ${a.missing?.length ? `<div class="aa-skills"><span class="meta">Still missing:</span> ${chips(a.missing, 'miss', '✗')}</div>` : ''}
      ${a.checks?.length ? `<ul class="ats-checks">${a.checks.map((c) => `<li class="${c.ok ? 'ok' : 'warn'}"><span aria-hidden="true">${c.ok ? '✓' : '⚠'}</span>${esc(c.text)}</li>`).join('')}</ul>` : ''}`;
  }
  // jobs tailored before the score existed (or after a resume change): worked out once, free, then shown in place
  const atsAsked = new Set();
  const ATS_V = 4; // src/ats-score.js ATS_V: older scores are worked out again
  async function fillAts(list) {
    if (!queueProfile) return;
    const ids = list.filter((m) => !(m.ats?.v >= ATS_V) && !atsAsked.has(m.id)).map((m) => m.id); // none, or from an older version
    if (!ids.length) return;
    for (const id of ids) atsAsked.add(id);
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/ats`, { method: 'POST', body: { ids } });
      for (const x of r.matches) {
        const m = matchesById[x.id];
        if (!m) continue;
        matchesById[x.id] = { ...m, ats: x.ats, ...(x.fit != null && { job: { ...m.job, fit: x.fit } }) };
        paintAts(x.id);
      }
    } catch { /* shown next time */ }
  }
  function paintAts(id) {
    const m = matchesById[id];
    if (!m) return;
    for (const el of document.querySelectorAll(`[data-ats-for="${CSS.escape(id)}"]`)) el.innerHTML = atsChip(m);
    for (const el of document.querySelectorAll(`[data-ats-box="${CSS.escape(id)}"]`)) el.innerHTML = atsBox(m);
    for (const el of document.querySelectorAll(`[data-fit-for="${CSS.escape(id)}"]`)) el.outerHTML = fitRing(m.job?.fit ?? null, m);
  }
  // pages: back to page 1 whenever the stage, a filter or the sort changes
  const pg = { page: 1, perPage: Number(localStorage.getItem('jc.perPage')) || 20, key: '' };
  async function loadMatches() {
    const seq = ++loadSeq;
    const ps = queueParams();
    const key = `${queueProfile.id}?${ps}`;
    if (key !== pg.key) { pg.key = key; pg.page = 1; }
    ps.set('page', String(pg.page));
    ps.set('perPage', String(pg.perPage));
    if (!$('queueList').querySelector('.job:not(.skeleton)')) $('queueList').innerHTML = skeletonCards(3);
    const data = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/matches?${ps}`);
    if (seq !== loadSeq) return; // a newer search started meanwhile
    const { matches, facets: f, matched, total } = data;
    pg.page = data.page || 1;
    setHighlight();
    renderFacets(f, matched, total);
    for (const m of matches) matchesById[m.id] = m;
    fillAts(matches);
    renderPager(data);
    // ⚡ Auto apply, when open, follows the stage and the filters
    if (!$('autoApply').hidden && !aa.running) { await loadPool().catch(() => {}); aaGo(aa.step); }
    if (!matches.length) {
      const msg = total && filtersOn()
        ? `<strong>No jobs match these filters</strong>${plural(total, 'job')} in this stage. Try fewer words or another filter.<br><button type="button" class="btn" data-act="clear-filters">Clear filters</button>`
        : {
          new: '<strong>Nothing new to review</strong>Click "Search now" for a deep search, or turn on autopilot in the profile.',
          applied: '<strong>No applications yet</strong>Jobs you apply to land here: the extension marks them when a form is sent, or use ⚡ Auto apply / the Track board.',
        }[queueStatus] || '<strong>Nothing here</strong>';
      $('queueList').innerHTML = `<div class="empty" data-icon="${total && filtersOn() ? '🔍' : { new: '✨', applied: '📨' }[queueStatus] || '🗂'}">${msg}</div>`;
      return;
    }
    $('queueList').innerHTML = matches.map((m) => {
      const j = m.job;
      const sal = j.salaryMin || j.salaryMax ? `${k(j.salaryMin)}${j.salaryMax && j.salaryMax !== j.salaryMin ? `–${k(j.salaryMax)}` : ''}` : '';
      return `<article class="job" data-id="${esc(m.id)}">
        <div class="job-main">
          ${avatar(j.company, j)}
          <div>
            <h3><a href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">${hl(j.title)}</a></h3>
            <div class="meta">${hl(j.company || '')}${j.location ? ` · ${hl(j.location)}` : ''} · <span class="pill platform">${esc(platformName(j.platform || j.source))}</span>${j.postedAt ? ` · <span class="posted" title="Posted ${esc(day(j.postedAt))}">posted ${esc(ago(j.postedAt))}</span>` : ''} · found ${esc(day(m.createdAt))}</div>
          </div>
        </div>
        <div class="right">
          ${j.fit != null ? fitRing(j.fit, m) : ''}
          <div class="rt">
            <div class="salary-tag ${sal ? '' : 'none'}">${sal || 'Salary not listed'}</div>
            <div class="meta"><span class="pill status-${esc(m.status)}">${esc(STATUS_LABEL[m.status] || m.status)}</span>${m.appliedAt ? ` · applied ${esc(day(m.appliedAt))}` : ''}</div>
            ${replyLine(m)}
            ${m.status === 'skipped' && m.dupOf ? `<div class="meta dup-of" title="${esc(DUP_WHY[m.dupOf.why] || '')}">↷ Same job as one you applied to: ${esc(m.dupOf.title)}${m.dupOf.at ? ` (${esc(day(m.dupOf.at))})` : ''}</div>` : ''}
          </div>
        </div>
        <div class="tags">
          <span class="pill ${esc(j.workType)}">${esc(j.workType)}</span>
          ${m.foundBy === 'gmail' ? `<span class="pill alert" title="From a job-alert email in your Gmail">${esc(PLATFORM[j.platform] || j.platform)} alert</span>` : ''}
          ${m.foundBy === 'added' ? '<span class="pill added" title="You added this job from its description">added by you</span>' : ''}
          ${m.tailored ? `<span class="pill tailored" title="Cover letter tailored to this job ${esc(day(m.tailored.at))}">✨ tailored</span>` : ''}
          ${m.tailored || m.ats ? atsSlot(m) : ''}
          ${m.tailorPending ? '<span class="pill pending" title="Auto bid: tailoring in the background, check back in a few minutes">⏳ tailoring soon</span>' : ''}
          ${m.tailorError ? `<span class="pill bad" title="${esc(m.tailorError)}">tailoring failed</span>` : ''}
          ${linkPill(m)}
          ${m.check ? checkPill(m.check) : ''}
          ${(atsSkills(m)?.have || j.matchedSkills || j.matched || []).map((s) => `<span class="pill stack">${hl(s)}</span>`).join('')}
          ${(() => { const miss = atsSkills(m)?.miss || j.missingSkills || []; return miss.length ? `<span class="muted" title="${atsSkills(m) ? 'Skills the posting asks for that the resume you would send doesn\'t show' : ''}">lacks ${esc(miss.join(', '))}</span>` : ''; })()}
        </div>
        <div class="tags actions-row">
          <a class="btn" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-act="open">Open job ↗</a>
          ${j.companyUrl ? `<a class="btn ${m.companyLink?.state === 'found' || m.direct?.state === 'found' ? 'primary-soft' : ''}" href="${esc(safeUrl(j.companyUrl))}" target="_blank" rel="noopener noreferrer" data-act="open" title="${m.direct?.state === 'found' ? `The direct apply link Kit 🦊 found (${esc(m.direct.via === 'page' ? `the "${m.direct.label || 'Apply'}" button on the company's page` : 'the company\'s board')})` : 'The same job on the company\'s own careers site (the autofill extension fills its form)'}">${m.companyLink?.state === 'found' || m.direct?.state === 'found' ? 'Apply on company site ↗' : 'Company site ↗'}</a>` : ''}
          ${linkButton(m)}
          <button type="button" class="btn tailor-btn" data-act="tailor" title="Read the job description and tailor the cover letter, answers and resume to it">✨ Tailor</button>
          ${m.resume ? `<a class="btn" href="${resumeUrl(m, 'pdf')}" download title="The resume tailored for this job, ready to upload">⤓ Resume</a>` : ''}
          ${m.packet?.coverLetter ? `<a class="btn" href="${letterUrl(m, 'pdf')}" download title="The cover letter as a PDF, ready to attach">⤓ Cover letter</a>` : ''}
          ${m.status === 'new' ? '<button type="button" class="btn ghost" data-act="skip">Skip</button>' : ''}
          <span class="meta">${esc(m.status === 'new' && m.companyLink?.state === 'found' ? 'Apply on the company\'s own site' : NEXT_STEP[m.status] || '')}</span>
        </div>
        ${m.check && m.status === 'new' ? checkDetails(m.check) : ''}
        <div class="tailor-box" hidden></div>
      </article>`;
    }).join('');
    if (openTailor && matchesById[openTailor]) {
      const card = $('queueList').querySelector(`.job[data-id="${CSS.escape(openTailor)}"]`);
      if (card) { renderTailor(card, matchesById[openTailor]); card.scrollIntoView({ block: 'nearest' }); }
    }
    openTailor = null;
  }

  // ---------------------------------------------------------------- ⚡ Auto apply
  const CHECK = {
    ready: { icon: '✓', label: 'ready to apply', cls: 'ok' },
    review: { icon: '⚠', label: 'check first', cls: 'warn' },
    blocked: { icon: '⛔', label: 'needs you', cls: 'bad' },
  };
  const KIND_LABEL = {
    skills: 'Skills to study', skillgap: 'Skill gap: 4+ skills missing', years: 'More experience asked', worktype: 'Work type you don\'t look for', location: 'Different state (on-site / hybrid)',
    salary: 'Pay below your minimum', clearance: 'Security clearance', citizenship: 'US citizens only', sponsorship: 'No visa sponsorship',
    degree: 'Degree required', certification: 'Certification mentioned', travel: 'Travel', language: 'Language', shift: 'On-call / shifts',
    drug: 'Background check', description: 'Full description missing', shortdesc: 'Short description', resume: 'No resume in the profile', tailor: 'Tailoring failed',
    questions: 'Form questions to answer',
  };
  const checkPill = (c) => {
    const v = CHECK[c.level] || CHECK.review;
    const n = c.blockers.length + c.warnings.filter((w) => !w.confirmed).length;
    return `<span class="pill chk ${v.cls}" title="Before you apply: ${esc([...c.blockers, ...c.warnings].map((x) => x.text).join(' ') || 'nothing found to worry about')}">${v.icon} ${v.label}${n ? ` · ${n}` : ''}</span>`;
  };
  const checkItems = (c) => [...c.blockers.map((x) => `<li class="bad">${esc(x.text)}</li>`), ...c.warnings.map((x) => `<li${x.confirmed ? ' class="ok"' : ''}>${x.confirmed ? '✓ confirmed: ' : ''}${esc(x.text)}</li>`)].join('');
  const checkDetails = (c) => `<details class="check-box ${CHECK[c.level]?.cls || ''}" ${c.level === 'blocked' ? 'open' : ''}>
      <summary>Before you apply${c.blockers.length + c.warnings.length ? `: ${plural(c.blockers.length + c.warnings.length, 'thing')} to cover` : ': nothing found to worry about'}</summary>
      ${c.blockers.length + c.warnings.length ? `<ul>${checkItems(c)}</ul>` : ''}
      <p class="meta">How to apply: ${esc(c.how)}</p></details>`;

  // Three steps, one screen each: 1 Prepare (POST /api/matches/:id/prepare for each job: full description, letter,
  // resume, the "before you apply" check) · 2 Review (how well each job fits, what each one asks for) · 3 Apply (the
  // autofill extension submits company forms, or ▶ one by one). The server never submits anything.
  const aa = { running: false, stop: false, results: [], step: 1, filter: '', count: 0, pool: [], selected: new Set() };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // every job of this stage with the filters (all pages, in their order) that can still be applied to
  async function loadPool() {
    const ps = queueParams();
    ps.set('limit', '1000');
    const { matches } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/matches?${ps}`);
    for (const m of matches) matchesById[m.id] = m;
    aa.pool = matches.map((m) => m.id);
    fillAts(matches);
  }
  const aaCandidates = () => aa.pool.map((id) => matchesById[id]).filter((m) => m && m.status === 'new');
  const LEVEL_ORDER = { ready: 0, review: 1, blocked: 2 };
  const byBest = (a, b) => (LEVEL_ORDER[a.check?.level] ?? 1) - (LEVEL_ORDER[b.check?.level] ?? 1) || (b.job.fit ?? -1) - (a.job.fit ?? -1);
  const preparedJobs = () => aaCandidates().filter((m) => m.check).sort(byBest);
  const isDone = (m) => Boolean(m.check && m.tailored);
  // the fit = the ATS match (the posting's keywords in the tailored resume, else in the uploaded one); m = the match
  function fitTip(f, a) {
    if (!a || (a.before == null && a.after == null)) return `${f}% of the skills this job asks for are on the resume`;
    const miss = a.missing?.length ? `\nMissing: ${a.missing.slice(0, 6).join(', ')}` : '';
    return a.after != null
      ? `ATS match ${a.after}%: the posting's keywords in your tailored resume (${a.before ?? '–'}% in your own)${miss}`
      : `ATS match ${a.before}%: the posting's keywords in your resume. Tailoring the resume raises it.${miss}`;
  }
  const fitRing = (f, m) => {
    const tag = m?.id ? ` data-fit-for="${esc(m.id)}"` : '';
    // the ATS match is the fit only when the posting named skills (src/ats-score.js atsFit)
    if (m?.ats?.kw && !m.ats.kw.some((k) => /^\d+s:/.test(k))) m = { ...m, ats: null };
    if (f === 0 && m && !atsSkills(m) && !m.job?.matchedSkills?.length && !m.job?.missingSkills?.length) f = null; // named no skills
    return f == null
      ? `<div class="fit-ring none"${tag} title="No fit score: the job listed no skills"><span>–</span></div>`
      : `<div class="fit-ring ${f >= 70 ? 'hi' : f >= 40 ? 'mid' : 'lo'}"${tag} style="--p:${Number(f)}" title="${esc(fitTip(Number(f), m?.ats))}"><span>${Number(f)}%</span><small>${m?.ats ? 'ATS' : 'fit'}</small></div>`;
  };

  function aaGo(step) {
    aa.step = step;
    for (const n of [1, 2, 3]) $(`aaStep${n}`).hidden = n !== step;
    if (step === 3) markReviewed();
    if (step === 1) renderPrepare();
    if (step === 2) renderReview();
    if (step === 3) renderApply();
    aaGuide();
  }

  // ---- the guide: where the person is, in one sentence, and the one thing to do next (a button when it's on another
  // step). The stepper's small lines show live counts. "Reviewed" = went on to step 3 (kept for this tab and profile).
  const reviewKey = () => `jc.aa.reviewed.${queueProfile?.id || ''}`;
  const reviewed = () => { try { return sessionStorage.getItem(reviewKey()) === '1'; } catch { return false; } };
  function markReviewed(on = true) {
    try { if (on) sessionStorage.setItem(reviewKey(), '1'); else sessionStorage.removeItem(reviewKey()); } catch { /* private mode */ }
  }
  const STEP_NAME = { 1: 'Prepare', 2: 'Review', 3: 'Apply' };
  function aaPlan() {
    const list = aaCandidates();
    const prepared = preparedJobs();
    const todo = list.filter((m) => !isDone(m)).length;
    const lv = (l) => prepared.filter((m) => m.check.level === l).length;
    const run = ext.run;
    const go = (step, label) => (aa.step === step ? null : { label: label || `Go to ${step} · ${STEP_NAME[step]} →`, act: () => aaGo(step) });
    if (aa.running) {
      return { step: 1, icon: '⏳', title: `Preparing your jobs: ${aa.results.length} of ${aa.total} done. Keep this page open`,
        text: 'Nothing is sent to any company in this step. When it finishes, step 2 opens by itself.', go: go(1, 'Show the progress →') };
    }
    if (run?.active) {
      const showRun = aa.step === 3 && ext.view === 'run' ? null : { label: 'Show the progress →', act: () => { ext.view = 'run'; aaGo(3); } };
      return run.waiting
        ? { step: 3, icon: '⏸', title: 'The extension is waiting for you', text: 'Solve the CAPTCHA in its Chrome tab ("Show the tab" in the progress brings it up): the extension then fills anything new and submits by itself.', go: showRun, alert: true }
        : { step: 3, icon: '🤖', title: `Applying for you: ${run.done} of ${run.total} done`, text: 'Keep Chrome open. A job that needs you stays open in its tab and is listed below.', go: showRun };
    }
    if (run && !run.active && run.results?.length && aa.step === 3 && ext.view === 'run') {
      const applied = run.results.filter((r) => r.status === 'applied').length;
      const left = run.results.length - applied;
      return { step: 3, icon: left ? '✋' : '🎉', title: `Run finished: ${plural(applied, 'job')} applied${left ? `, ${left} need you` : ''}`,
        text: left ? 'Finish those in their Chrome tabs (or skip them). Sent one yourself? Tick it below and click "✓ Mark selected applied".'
          : todo ? `${plural(todo, 'more job')} can be prepared.` : 'Every prepared job is done. Close this panel, or search for more jobs.',
        go: todo ? { label: `Prepare ${todo} more →`, act: () => aaGo(1) } : null };
    }
    if (!prepared.length) {
      if (!list.length) return { step: 1, icon: '🔍', title: 'No jobs to work on here', text: 'Open the "New" tab, clear the filters, or click "Search now" to find jobs first.', go: null };
      return { step: 1, icon: '👉', title: `Start here: prepare your ${plural(list.length, 'job')}`,
        text: 'Pick how many below and click "Prepare". For each job we read the full posting, write a cover letter, tailor your resume and check what it asks for. Nothing is sent yet.',
        go: go(1, 'Go to 1 · Prepare →') };
    }
    if (!reviewed()) {
      const review = lv('review');
      const blocked = lv('blocked');
      return { step: 2, icon: '👀', title: `Look over your ${plural(prepared.length, 'prepared job')}`,
        text: `✓ ${lv('ready')} ready · ⚠ ${review} check first · ⛔ ${blocked} need you. `
          + (review || blocked ? 'Click ⚠ or ⛔ to see why: confirm what is fine for you, skip what isn\'t. ' : 'All of them look fine. ')
          + 'Then go on to step 3.',
        go: aa.step === 2 ? { label: 'Next: 3 · Apply →', act: () => aaGo(3) } : go(2, 'Go to 2 · Review →') };
    }
    const j = autoJobs();
    const more = todo ? ` ${plural(todo, 'more job')} not prepared yet (step 1).` : '';
    const manual = applyModeList().length;
    if (j.eligible.length && ext.info?.ready) {
      return { step: 3, icon: '🚀', title: `Ready: click "Apply to ${plural(j.eligible.length, 'job')}"`,
        text: `The extension opens each company form, fills it and submits it after a short countdown.${j.yours.length ? ` The other ${j.yours.length}: "Start one by one".` : ''}${more}`, go: go(3) };
    }
    if (j.eligible.length) {
      return { step: 3, icon: '🧩', title: `Connect the browser extension to send ${plural(j.eligible.length, 'job')} for you`,
        text: `Follow the steps in the "Apply for me" box, or use "Start one by one": it works without the extension.${more}`, go: go(3) };
    }
    return { step: 3, icon: '▶', title: manual ? `Apply one by one: ${plural(manual, 'job')}, best first` : 'Nothing left to apply to here',
      text: manual ? `None of them has a form the extension can fill (Greenhouse, Lever, Ashby, Workable): click "Start one by one"${j.yours.length ? ', or "🔎 find their company forms" first' : ''}.${more}`
        : `Skip or confirm the jobs that need you in step 2.${more}`, go: go(3) };
  }
  function aaGuide() {
    if ($('autoApply').hidden) return;
    const plan = aaPlan();
    const list = aaCandidates();
    const prepared = preparedJobs();
    const lv = (l) => prepared.filter((m) => m.check.level === l).length;
    const run = ext.run;
    const applied = run?.results?.filter((r) => r.status === 'applied').length || 0;
    const notes = {
      1: aa.running ? `Preparing… ${aa.results.length} of ${aa.total} done` : prepared.length ? `${list.filter(isDone).length} of ${list.length} prepared` : '',
      2: prepared.length ? `✓ ${lv('ready')} · ⚠ ${lv('review')} · ⛔ ${lv('blocked')}` : '',
      3: run?.active ? `Applying… ${run.done} of ${run.total} done` : applied ? `${plural(applied, 'job')} applied` : '',
    };
    for (const li of $('aaSteps').children) {
      const n = Number(li.dataset.step);
      const small = li.querySelector('small');
      small.dataset.hint ||= small.textContent;
      small.textContent = notes[n] || small.dataset.hint;
      li.classList.toggle('current', n === aa.step);
      li.classList.toggle('next', n === plan.step && n !== aa.step);
      li.classList.toggle('done', n !== aa.step && n < plan.step && ((n === 1 && prepared.length > 0) || (n === 2 && reviewed())));
      li.querySelector('button').setAttribute('aria-current', n === aa.step ? 'step' : 'false');
    }
    aa.nextAct = plan.go?.act || null;
    $('aaNext').className = `aa-next${plan.alert ? ' alert' : ''}`;
    $('aaNext').innerHTML = `<span class="aa-next-ico" aria-hidden="true">${plan.icon}</span>
      <div class="aa-next-body"><span class="aa-next-tag">${plan.step === aa.step ? 'You are here · ' : 'Next · '}step ${plan.step} of 3: ${STEP_NAME[plan.step]}</span>
        <b>${esc(plan.title)}</b><p>${esc(plan.text)}</p></div>
      ${plan.go ? `<button type="button" class="primary" data-next>${esc(plan.go.label)}</button>` : ''}`;
  }
  $('aaNext').addEventListener('click', (e) => {
    if (e.target.closest('[data-next]') && aa.nextAct) aa.nextAct();
  });
  $('aaSteps').addEventListener('click', (e) => {
    const li = e.target.closest('li[data-step]');
    if (li) aaGo(Number(li.dataset.step));
  });

  async function openAutoApply() {
    if (!aa.running) await loadPool();
    if (!aaCandidates().length && !aa.running && !ext.run?.active) {
      flash('No jobs to prepare here: open "New" (or clear the filters), or click "Search now" first.', true);
      return;
    }
    if (!tailorInfo) await loadTailorInfo().catch(() => {});
    $('autoApply').hidden = false;
    // open where the guide says to go: Prepare when nothing is prepared, Review until it was looked at, then Apply
    aaGo(aa.running ? 1 : ext.run?.active ? 3 : aaPlan().step);
    if (!ext.info) checkExt();
    $('autoApply').scrollIntoView({ block: 'nearest' });
  }

  // ---- step 1: prepare
  function renderPrepare() {
    if (aa.running) { $('aaSetup').hidden = true; $('aaRun').hidden = false; return; }
    $('aaSetup').hidden = false;
    $('aaRun').hidden = true;
    const list = aaCandidates();
    const todo = list.filter((m) => !isDone(m));
    const pool = $('aaRedo').checked ? list : todo;
    const opts = [...new Set([5, 10, 25].filter((n) => n < pool.length).concat(pool.length))].filter(Boolean);
    if (!opts.includes(aa.count)) aa.count = pool.length > 25 ? 25 : pool.length;
    $('aaCount').innerHTML = opts.map((n) => `<button type="button" class="aa-chip ${n === aa.count ? 'on' : ''}" data-n="${n}" aria-pressed="${n === aa.count}">${n === pool.length && opts.length > 1 ? `All ${n}` : n}</button>`).join('');
    $('aaCount').closest('.aa-choose').hidden = !pool.length;
    $('aaStart').disabled = !pool.length;
    $('aaStart').textContent = pool.length ? `Prepare ${plural(aa.count, 'job')}` : 'Nothing to prepare';
    const done = list.length - todo.length;
    $('aaPrepInfo').innerHTML = !list.length
      ? 'No jobs listed: open the "New" tab or click "Search now".'
      : todo.length
        ? `<b>${plural(todo.length, 'job')}</b> to prepare${done ? ` · ${done} already done` : ''}.`
        : `<b>All ${plural(list.length, 'listed job')} are prepared.</b> <button type="button" class="aa-link" data-go="2">Go to 2 · Review →</button>`;
    $('aaEngine').textContent = isAi(tailorInfo)
      ? `Written by ${engineText(tailorInfo)}.`
      : 'No AI set up: built-in rules (Settings → Tailor (AI) for letters written for each job).';
    renderReady();
    aaGuide();
  }
  // "Before you start": what makes the results good, each with where to fix it (none of them stops Prepare)
  function renderReady() {
    const p = queueProfile || {};
    const edit = `#edit/${encodeURIComponent(p.id || '')}`;
    const items = [
      p.resumeText?.trim() ? ['ok', 'Resume on this profile'] : ['bad', 'No resume on this profile: letters and resumes come out thin', edit, 'Add your resume'],
      isAi(tailorInfo) ? ['ok', `AI writes the letters (${engineText(tailorInfo)})`]
        : ['opt', 'Built-in rules write the letters (no AI set up)', '#tailor', 'Set up AI'],
      p.email && p.phone ? ['ok', 'Email and phone for the forms'] : ['opt', `${p.email ? 'Phone' : 'Email'} missing: the forms will ask you`, edit, 'Add it'],
      ext.info?.ready ? ['ok', 'Browser extension connected (for 🤖 Apply for me)']
        : ['opt', ext.info ? 'Browser extension not connected: only needed to apply automatically in step 3' : 'Looking for the browser extension…', ext.info ? 'step3' : '', 'How?'],
    ];
    const icon = { ok: '✓', opt: '', bad: '!' };
    $('aaReady').innerHTML = `<b class="aa-ready-title">Before you start</b><ul>${items.map(([st, text, href, link]) => `<li class="${st}"><span class="aa-ready-ico" aria-hidden="true">${icon[st]}</span><span>${esc(text)}${href
      ? ` ${href === 'step3' ? `<button type="button" class="aa-link" data-go="3">${esc(link)}</button>` : `<a class="aa-link" href="${esc(href)}">${esc(link)}</a>`}` : ''}</span></li>`).join('')}</ul>`;
  }
  $('aaCount').addEventListener('click', (e) => {
    const b = e.target.closest('[data-n]');
    if (!b) return;
    aa.count = Number(b.dataset.n);
    renderPrepare();
  });
  $('aaResume').onchange = () => renderPrepare();
  $('aaRedo').onchange = () => renderPrepare();
  $('autoApply').addEventListener('click', (e) => {
    const go = e.target.closest('[data-go]');
    if (go) aaGo(Number(go.dataset.go));
  });

  function liveTiles(el, results) {
    const ok = results.filter((r) => !r.error);
    const n = (lvl) => ok.filter((r) => r.check.level === lvl).length;
    const failed = results.length - ok.length;
    el.innerHTML = `<div class="aa-tile ok"><b>${n('ready')}</b><span>✓ Ready</span></div><div class="aa-tile warn"><b>${n('review')}</b><span>⚠ Check first</span></div>`
      + `<div class="aa-tile bad"><b>${n('blocked') + failed}</b><span>⛔ Needs you</span></div>`;
  }

  async function runAutoApply(again = null) {
    const resume = $('aaResume').checked;
    const list = again || ($('aaRedo').checked ? aaCandidates() : aaCandidates().filter((m) => !isDone(m))).slice(0, aa.count || 0);
    if (!list.length) { flash('Every listed job is already prepared.'); return; }
    Object.assign(aa, { running: true, stop: false, results: [], total: list.length });
    aaGo(1);
    $('aaStop').hidden = false;
    $('autoApplyBtn').textContent = '⚡ Auto apply (running)';
    $('aaTotal').textContent = String(list.length);
    const bar = $('aaBar');
    bar.setAttribute('aria-valuemax', String(list.length));
    const show = (i, text) => {
      bar.setAttribute('aria-valuenow', String(i));
      bar.firstElementChild.style.width = `${Math.round((i / list.length) * 100)}%`;
      $('aaDone').textContent = String(i);
      $('aaNow').textContent = text;
    };
    liveTiles($('aaLive'), []);
    for (const [i, m] of list.entries()) {
      if (aa.stop) break;
      show(i, `Now: ${m.job.title}${m.job.company ? ` at ${m.job.company}` : ''}`);
      let r;
      for (;;) {
        try {
          r = await api(`/api/matches/${encodeURIComponent(m.id)}/prepare`, { method: 'POST', body: { resume } });
          break;
        } catch (err) {
          if (err.status === 429 && !aa.stop) {
            show(i, 'Pausing a few seconds: only so many jobs can be prepared a minute…');
            await sleep(20_000);
            continue;
          }
          // the page is newer than the server's code (the server wasn't restarted after an update)
          if (err.status === 404 && /unknown endpoint/i.test(err.message)) {
            aa.stop = true;
            flash('The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.', true, 0);
          }
          r = { error: err.message, job: m.job, id: m.id };
          break;
        }
      }
      if (r.match) matchesById[m.id] = r.match;
      aa.results.push(r);
      liveTiles($('aaLive'), aa.results);
      aaGuide();
    }
    const stopped = aa.stop;
    show(aa.results.length, stopped ? 'Stopped.' : 'Done.');
    aa.running = false;
    $('autoApplyBtn').textContent = '⚡ Auto apply';
    await loadMatches().catch(() => {});
    const failed = aa.results.filter((r) => r.error).length;
    flash(`${plural(aa.results.length - failed, 'job')} prepared${failed ? `, ${failed} failed` : ''}. Step 2: see how they fit.`, Boolean(failed), 8000);
    aa.filter = '';
    markReviewed(false); // newly prepared jobs: look at them first
    aaGo(2);
  }

  // ---- step 2: review
  function aaRow(m) {
    const j = m.job;
    const c = m.check;
    const v = CHECK[c.level] || CHECK.review;
    const added = new Set(m.resume?.added || []);
    const have = (j.matchedSkills || j.matched || []).slice(0, 8);
    const miss = [...new Set([...(m.tailored?.missingSkills || []), ...(j.missingSkills || [])])].slice(0, 8);
    const reasons = [...c.blockers.map((x) => ({ ...x, bad: true })), ...c.warnings].filter((x) => x.kind !== 'skills');
    const auto = autoUrl(m);
    const site = PLATFORM[j.platform] || j.platform || 'the job site';
    const pick = PICK_VIEWS.has(aa.filter) && JCPlan.skippable(m); // Check first / Needs you: tick jobs, then confirm or skip them
    const canConfirm = aa.filter === 'review' && JCPlan.selectable(m);
    const gaps = (m.formGaps || []).filter((g) => g.why === 'open'); // the form's required questions with no answer yet
    const picked = pick && aa.selected.has(m.id);
    return `<li class="aa-job ${v.cls}${pick ? ' pickable' : ''}${picked ? ' picked' : ''}" data-id="${esc(m.id)}">
      ${pick ? `<label class="aa-pick" title="Select"><input type="checkbox" data-pick ${picked ? 'checked' : ''} aria-label="Select ${esc(j.title)}"></label>` : ''}
      ${fitRing(j.fit, m)}
      <div class="aa-job-main">
        <a class="aa-job-title" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-aa="open">${esc(j.title)}</a>
        <div class="meta co-line">${avatar(j.company, j, 'xs')}${esc(j.company || '')}${j.location ? ` · ${esc(j.location)}` : ''} · ${esc(site)}</div>
        ${have.length + miss.length ? `<div class="aa-skills">${have.map((s) => `<span class="sk have" title="On your resume">✓ ${esc(s)}</span>`).join('')}${miss.map((s) => (added.has(s)
          ? `<span class="sk add" title="Not on your resume: added to the tailored resume. Study it before an interview.">+ ${esc(s)}</span>`
          : `<span class="sk miss" title="The job asks for it; your resume doesn't show it">✗ ${esc(s)}</span>`)).join('')}</div>` : ''}
        ${reasons.length ? `<div class="aa-tags">${reasons.map((x) => (x.confirmed
          ? `<span class="why ok" title="You confirmed it: ${esc(x.text)}">✓ ${esc(KIND_LABEL[x.kind] || x.kind)}<button type="button" class="why-x" data-aa="unconfirm" data-kind="${esc(x.kind)}" title="Not confirmed after all: back to Check first" aria-label="Undo">×</button></span>`
          : `<span class="why ${x.bad ? 'bad' : 'warn'}" title="${esc(x.text)}">${x.bad ? '⛔' : '⚠'} ${esc(KIND_LABEL[x.kind] || x.kind)}</span>`)).join('')}</div>
          <details class="aa-more"><summary>Details</summary><ul>${reasons.map((x) => `<li class="${x.bad ? 'bad' : ''}">${x.confirmed ? '✓ confirmed: ' : ''}${esc(x.text)}</li>`).join('')}</ul></details>` : ''}
      </div>
      <div class="aa-job-side">
        <span class="pill chk ${v.cls}">${v.icon} ${v.label}</span>
        ${atsSlot(m)}
        ${linkPill(m)}
        <span class="aa-how" title="${esc(c.how)}">${auto ? '🤖 can be sent for you' : `✋ you apply on ${esc(site)}`}</span>
        <div class="tags">
          ${j.companyUrl ? `<a class="btn small" href="${esc(safeUrl(j.companyUrl))}" target="_blank" rel="noopener noreferrer" data-aa="open" title="The same job on the company's own careers site">Company site ↗</a>` : `<a class="btn small" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer" data-aa="open">Open ↗</a>`}
          ${m.resume ? `<a class="btn small" href="${resumeUrl(m, 'pdf')}" download title="Tailored resume (PDF)">⤓ Resume</a>` : ''}
          ${m.packet?.coverLetter ? `<a class="btn small" href="${letterUrl(m, 'pdf')}" download title="Cover letter (PDF), to attach">⤓ Letter</a>` : ''}
          ${m.packet?.coverLetter ? '<button type="button" class="btn small" data-aa="copy" title="Copy the cover letter">Copy letter</button>' : ''}
          ${gaps.length ? `<button type="button" class="btn small primary-soft" data-aa="answer" title="Its application form asks ${gaps.length === 1 ? 'a required question' : 'required questions'} with no answer yet: answer once, remembered for every form">✍ Answer ${gaps.length}</button>` : ''}
          ${canConfirm ? '<button type="button" class="btn small" data-aa="confirm" title="Its reasons are fine for you: move it to Ready to apply">✓ Confirm…</button>' : ''}
          ${JCPlan.skippable(m) ? '<button type="button" class="btn small" data-aa="skip" title="Not for you: skip this job (it leaves the list; Undo brings it back)">Skip</button>' : ''}
          <button type="button" class="btn small good" data-aa="applied" title="Mark it applied">✓ Applied</button>
        </div>
      </div></li>`;
  }

  function renderTiles(list = preparedJobs()) {
    const n = (lvl) => list.filter((m) => m.check.level === lvl).length;
    const tiles = [['', 'All prepared', list.length, '', '☰'], ['ready', 'Ready to apply', n('ready'), 'ok', '✓'],
      ['review', 'Check first', n('review'), 'warn', '⚠'], ['blocked', 'Needs you', n('blocked'), 'bad', '⛔']];
    $('aaTiles').innerHTML = tiles.map(([key, label, count, cls, icon]) => `<button type="button" class="aa-tile ${cls} ${aa.filter === key ? 'on' : ''}" data-filter="${key}" aria-pressed="${aa.filter === key}">
      <b>${count}</b><span>${icon} ${label}</span></button>`).join('');
  }
  function renderReview() {
    const list = preparedJobs();
    const failed = aa.results.filter((r) => r.error);
    renderTiles(list);
    const shown = aa.filter ? list.filter((m) => m.check.level === aa.filter) : list;
    // Check first / Needs you: tick jobs, then confirm (Check first) or skip them (only jobs of this view stay selected)
    const picking = PICK_VIEWS.has(aa.filter);
    const ok = new Set(picking ? pickable().map((m) => m.id) : []);
    for (const id of aa.selected) if (!ok.has(id)) aa.selected.delete(id);
    $('aaSelBar').hidden = !ok.size;
    renderReasons();
    updateSel();
    $('aaList').innerHTML = !list.length
      ? '<li class="aa-empty">No prepared jobs yet. <button type="button" class="btn" data-go="1">← 1 · Prepare</button></li>'
      : shown.map(aaRow).join('') + (!aa.filter || aa.filter === 'blocked' ? failed.map((r) => `<li class="aa-job bad"><div class="fit-ring none"><span>!</span></div>
        <div class="aa-job-main"><b>${esc(r.job.title)}</b><div class="meta">${esc(r.job.company || '')}</div><p class="aa-err">Couldn't prepare it: ${esc(r.error)}</p></div></li>`).join('') : '')
        || '<li class="aa-empty">No jobs here.</li>';
    // what to study and be ready for, across the jobs
    const kinds = {};
    const skills = {};
    for (const m of list) {
      for (const x of [...m.check.blockers, ...m.check.warnings]) if (x.kind !== 'skills') (kinds[x.kind] ||= []).push(m.job.title);
      for (const sk of m.check.study || []) skills[sk] = (skills[sk] || 0) + 1;
    }
    const skillList = Object.entries(skills).sort((a, b) => b[1] - a[1]);
    const kindList = Object.entries(kinds).sort((a, b) => b[1].length - a[1].length);
    aaGuide();
    $('aaAlert').hidden = !skillList.length && !kindList.length;
    $('aaAlert').querySelector('summary').textContent = `💡 What to study and be ready for (${plural(skillList.length + kindList.length, 'item')})`;
    $('aaAlertBody').innerHTML = `${skillList.length ? `<p><b>Skills to study</b> (jobs asking): ${skillList.map(([sk, c]) => `<span class="pill stack">${esc(sk)} ×${c}</span>`).join(' ')}</p>` : ''}
      ${kindList.length ? `<ul>${kindList.map(([kind, titles]) => `<li><b>${esc(KIND_LABEL[kind] || kind)}</b>: ${plural(titles.length, 'job')}
        <span class="meta">(${esc([...new Set(titles)].slice(0, 4).join(', '))}${titles.length > 4 ? '…' : ''})</span></li>`).join('')}</ul>` : ''}`;
  }
  $('aaTiles').addEventListener('click', (e) => {
    const t = e.target.closest('[data-filter]');
    if (!t) return;
    aa.filter = t.dataset.filter;
    renderReview();
  });
  $('aaToApply').onclick = () => aaGo(3); // aaGo marks the jobs reviewed
  $('aaList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-aa]');
    if (!btn) return;
    const id = btn.closest('[data-id]').dataset.id;
    const m = matchesById[id];
    try {
      if (btn.dataset.aa === 'open') api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { opened: true } }).catch(() => {});
      if (btn.dataset.aa === 'copy') { await copy(m.packet.coverLetter); flash('Cover letter copied.'); }
      if (btn.dataset.aa === 'confirm') openConfirm([id]);
      if (btn.dataset.aa === 'skip') await skipJobs([id]);
      if (btn.dataset.aa === 'answer') openAnswers(id);
      if (btn.dataset.aa === 'unconfirm') {
        const u = await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { unconfirm: [btn.dataset.kind] } });
        applyChecks([u.match]);
        flash(`"${KIND_LABEL[btn.dataset.kind] || btn.dataset.kind}" not confirmed any more${u.match.check.level === 'review' ? ': back in Check first' : ''}.`);
      }
      if (btn.dataset.aa === 'applied') {
        const u = await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'applied' } });
        matchesById[id] = u.match;
        flash(`Marked applied: ${u.match.job.title}. It's in Track applications.`);
        counts();
        dropRow(id); // only this row and the counters change
      }
    } catch (err) { flash(err.message, true); }
  });

  // ---- ✍ a job's form questions with no answer yet (src/form-preflight.js): answered once, they're saved answers for
  // every form; the other jobs whose forms ask the same question are checked again by the server
  let answering = null;
  function openAnswers(id) {
    const m = matchesById[id];
    const gaps = (m?.formGaps || []).filter((g) => g.why === 'open');
    if (!gaps.length) return;
    answering = { id, gaps };
    $('aanTitle').textContent = `${m.job.title}${m.job.company ? ` · ${m.job.company}` : ''}`;
    $('aanList').innerHTML = gaps.map((g, i) => {
      const fid = `aan${i}`;
      const input = g.options.length
        ? `<select id="${fid}"><option value="">—</option>${g.options.map((o) => `<option>${esc(o)}</option>`).join('')}</select>`
        : g.kind === 'textarea' ? `<textarea id="${fid}" rows="3" maxlength="3000"></textarea>` : `<input id="${fid}" maxlength="300">`;
      return `<li class="field"><label for="${fid}">${esc(g.label)}</label>${input}</li>`;
    }).join('');
    $('aanGo').disabled = false;
    $('aaAnswer').showModal();
    $('aanList').querySelector('select, input, textarea')?.focus();
  }
  $('aanCancel').onclick = () => $('aaAnswer').close();
  $('aanGo').onclick = async () => {
    if (!answering) return;
    const answers = answering.gaps.map((g, i) => ({ label: g.label, value: $(`aan${i}`).value.trim(), kind: g.options.length ? 'select' : 'text' })).filter((a) => a.value);
    if (!answers.length) { flash('Answer at least one question first.', true); return; }
    $('aanGo').disabled = true;
    try {
      const r = await api(`/api/matches/${encodeURIComponent(answering.id)}/answers`, { method: 'POST', body: { answers } });
      applyChecks(r.matches);
      $('aaAnswer').close();
      const others = r.matches.filter((x) => x.id !== answering.id).length;
      flash(`✍ ${plural(r.saved, 'answer')} saved: filled in on every form that asks${others ? `; ${plural(others, 'other job')} checked again` : ''}.`);
    } catch (err) {
      flash(err.status === 404 && /unknown endpoint/i.test(err.message) ? 'The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.' : err.message, true);
      $('aanGo').disabled = false;
    }
  };

  // ---- Check first → confirm the reasons that hold jobs there (public/apply-plan.js), for the jobs you pick or for every
  // job with the same reason: a job with all its reasons confirmed moves to Ready to apply (the server keeps it:
  // match.confirmed). Selecting touches only the checkbox, its row and the bar; nothing is fetched or re-rendered.
  const PICK_VIEWS = new Set(['review', 'blocked']);
  /** The jobs of the view shown (Check first / Needs you) that can be ticked. */
  const pickable = () => (PICK_VIEWS.has(aa.filter) ? preparedJobs().filter((m) => m.check.level === aa.filter && JCPlan.skippable(m)) : []);
  function updateSel() {
    const n = aa.selected.size;
    const all = pickable().length;
    const conf = [...aa.selected].filter((id) => JCPlan.selectable(matchesById[id])).length;
    $('aaSelN').textContent = `${n} selected${all ? ` of ${all}` : ''}`;
    $('aaSelGo').hidden = aa.filter !== 'review';
    $('aaSelGo').disabled = !conf;
    $('aaSelGo').textContent = conf ? `Confirm selected (${conf})…` : 'Confirm selected';
    $('aaSelSkip').disabled = !n;
    $('aaSelSkip').textContent = n ? `Skip selected (${n})` : 'Skip selected';
    $('aaSelApplied').disabled = !n;
    $('aaSelApplied').textContent = n ? `✓ Applied (${n})` : '✓ Applied';
    $('aaSelAll').disabled = !all || n >= all;
    $('aaSelNone').disabled = !n;
  }
  function syncPicks() {
    for (const box of $('aaList').querySelectorAll('[data-pick]')) {
      const li = box.closest('[data-id]');
      box.checked = aa.selected.has(li.dataset.id);
      li.classList.toggle('picked', box.checked);
    }
    updateSel();
  }
  $('aaList').addEventListener('change', (e) => {
    const box = e.target.closest('[data-pick]');
    if (!box) return;
    const li = box.closest('[data-id]');
    if (box.checked) aa.selected.add(li.dataset.id); else aa.selected.delete(li.dataset.id);
    li.classList.toggle('picked', box.checked);
    updateSel();
  });
  $('aaSelAll').onclick = () => { for (const m of pickable()) aa.selected.add(m.id); syncPicks(); };
  $('aaSelNone').onclick = () => { aa.selected.clear(); syncPicks(); };
  $('aaSelApplied').onclick = () => markApplied([...aa.selected]).catch((err) => flash(err.message, true));
  /** A job applied to (or no longer to apply to): its row leaves the lists; tiles and counters follow. */
  function dropRow(id) {
    aa.selected.delete(id);
    $('aaList').querySelector(`li[data-id="${CSS.escape(id)}"]`)?.remove();
    if (!/applied/.test(queueStatus || '')) $('queueList').querySelector(`.job[data-id="${CSS.escape(id)}"]`)?.remove();
    if (aa.step === 2) { renderTiles(); updateSel(); }
  }

  // The dialog: the chosen jobs with a box per reason, and "the same reason in other jobs" boxes.
  const dlg = { ids: [], picks: {}, same: new Set() };
  const reasonLabel = (kind) => KIND_LABEL[kind] || kind;
  function dlgPlan() { return JCPlan.confirmPlan(dlg.picks, preparedJobs(), dlg.same); }
  function aacRow(id) {
    const m = matchesById[id];
    const j = m?.job || {};
    const conds = JCPlan.toConfirm(m);
    const blockers = m?.check?.blockers || [];
    return `<li class="aac-job" data-id="${esc(id)}">
      <div class="aac-head"><div><b>${esc(j.title || 'Job')}</b> <span class="meta">${esc(j.company || '')}</span></div>${fitRing(j.fit ?? null)}</div>
      <ul class="aac-conds">
        ${blockers.map((b) => `<li class="bad">⛔ <b>${esc(reasonLabel(b.kind))}</b> — ${esc(b.text)} <span class="meta">(can't be confirmed)</span></li>`).join('')}
        ${conds.map((w) => `<li><label><input type="checkbox" data-kind="${esc(w.kind)}">
          <span><b>${esc(reasonLabel(w.kind))}</b> — ${esc(w.text)}</span></label></li>`).join('')}</ul>
      <div class="aac-state"></div></li>`;
  }
  /** Boxes, state lines and the button from the plan (nothing re-rendered). */
  function updateConfirm() {
    const p = dlgPlan();
    const ready = new Set(p.ready);
    const left = Object.fromEntries(p.left.map((x) => [x.id, x.open]));
    for (const li of $('aacList').children) {
      const id = li.dataset.id;
      for (const box of li.querySelectorAll('[data-kind]')) {
        const all = dlg.same.has(box.dataset.kind);
        box.checked = all || dlg.picks[id].has(box.dataset.kind);
        box.disabled = all; // ticked for every job with this reason below
      }
      li.classList.toggle('ok', ready.has(id));
      li.querySelector('.aac-state').textContent = ready.has(id) ? '→ Moves to Ready to apply'
        : left[id] ? `${plural(left[id].length, 'reason')} left: stays in Check first`
          : 'Tick the reasons that are fine for you';
    }
    for (const box of $('aacSame').querySelectorAll('[data-same]')) box.checked = dlg.same.has(box.dataset.same);
    $('aacGo').disabled = !p.items.length;
    $('aacGo').textContent = !p.items.length ? 'Confirm' : `Confirm ${plural(p.items.length, 'job')} · ${p.ready.length} to Ready`;
  }
  function renderSame() {
    const kinds = [...new Set(dlg.ids.flatMap((id) => JCPlan.toConfirm(matchesById[id]).map((w) => w.kind)))];
    const groups = Object.fromEntries(JCPlan.reasonGroups(preparedJobs()).map((g) => [g.kind, g.ids]));
    const rows = kinds.map((k) => [k, (groups[k] || []).filter((id) => !dlg.ids.includes(id)).length]).filter(([, n]) => n);
    $('aacSame').innerHTML = rows.length ? `<h4>Same reason in other Check first jobs</h4>${rows.map(([k, n]) => `<label class="check">
      <input type="checkbox" data-same="${esc(k)}"> Also confirm <b>${esc(reasonLabel(k))}</b> for the ${plural(n, 'other job')} with it</label>`).join('')}` : '';
  }
  /** Open the dialog for these jobs; `kind`: that reason ticked on all of them (Confirm for all). */
  function openConfirm(ids, kind = '') {
    dlg.ids = ids.filter((id) => JCPlan.selectable(matchesById[id]));
    if (!dlg.ids.length) return;
    dlg.picks = Object.fromEntries(dlg.ids.map((id) => [id, new Set(kind ? [kind] : [])]));
    dlg.same = new Set();
    $('aacTitle').textContent = kind ? `Confirm "${reasonLabel(kind)}" for ${plural(dlg.ids.length, 'job')}` : `Confirm ${dlg.ids.length === 1 ? 'this job' : plural(dlg.ids.length, 'job')}`;
    $('aacList').innerHTML = dlg.ids.map(aacRow).join('');
    renderSame();
    updateConfirm();
    $('aaConfirm').showModal();
  }
  $('aaSelGo').onclick = () => openConfirm([...aa.selected]);
  $('aaSelSkip').onclick = () => {
    const ids = [...aa.selected];
    if (ids.length > 1 && !confirm(`Skip ${plural(ids.length, 'selected job')}? They leave Auto apply and the queue (Undo right after brings them back).`)) return;
    skipJobs(ids);
  };

  // ---- skip jobs with an alert (one, the ticked ones, or every job with the same alert): one request, status
  // "skipped"; the server remembers the status before, so Undo puts them back
  async function skipJobs(ids, why = '') {
    ids = ids.filter((id) => JCPlan.skippable(matchesById[id]));
    if (!ids.length) return;
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/skip`, { method: 'POST', body: { ids } });
      const before = {};
      for (const id of r.ids) {
        before[id] = matchesById[id].status;
        matchesById[id] = { ...matchesById[id], status: 'skipped' };
        dropRow(id);
      }
      if (aa.step === 2) { renderReasons(); if (!$('aaList').querySelector('li[data-id]')) renderReview(); }
      counts();
      const one = r.ids.length === 1 ? matchesById[r.ids[0]].job : null;
      flash(`Skipped ${one ? `"${one.title}"` : plural(r.ids.length, 'job')}${why ? ` (${why})` : ''}.`, false, 12000, {
        label: 'Undo',
        run: async () => {
          try {
            const u = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/skip`, { method: 'POST', body: { ids: r.ids, undo: true } });
            for (const id of u.ids) if (matchesById[id]) matchesById[id] = { ...matchesById[id], status: before[id] || 'new' };
            counts();
            if (aa.step === 2) renderReview();
            loadMatches().catch(() => {}); // the queue cards behind come back too
            flash(`${plural(u.ids.length, 'job')} back.`);
          } catch (err) { flash(err.message, true); }
        },
      });
    } catch (err) {
      flash(err.status === 404 && /unknown endpoint/i.test(err.message)
        ? 'The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.' : err.message, true, 0);
    }
  }
  $('aacCancel').onclick = () => $('aaConfirm').close();
  $('aacList').addEventListener('change', (e) => {
    const box = e.target.closest('[data-kind]');
    if (!box) return;
    const set = dlg.picks[box.closest('[data-id]').dataset.id];
    if (box.checked) set.add(box.dataset.kind); else set.delete(box.dataset.kind);
    updateConfirm();
  });
  $('aacSame').addEventListener('change', (e) => {
    const box = e.target.closest('[data-same]');
    if (!box) return;
    if (box.checked) dlg.same.add(box.dataset.same); else dlg.same.delete(box.dataset.same);
    updateConfirm();
  });
  $('aacGo').onclick = async () => {
    const p = dlgPlan();
    if (!p.items.length) return;
    $('aacGo').disabled = true;
    try {
      // one request for all the jobs
      const r = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/confirm`, { method: 'POST', body: { items: p.items } });
      $('aaConfirm').close();
      applyChecks(r.matches);
      const stay = r.matches.length - r.ready;
      flash(`${plural(r.ready, 'job')} moved to Ready to apply${stay ? ` · ${stay} still in Check first (other reasons left)` : ''}.`);
    } catch (err) {
      // the page is newer than the server's code (the server wasn't restarted after an update)
      flash(err.status === 404 && /unknown endpoint/i.test(err.message)
        ? 'The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.' : err.message, true, 0);
      $('aacGo').disabled = false;
    }
  };

  /** New checks from the server: only the rows, pills and counters of those jobs change. */
  function applyChecks(list) {
    for (const x of list) {
      const m = matchesById[x.id];
      if (!m) continue;
      matchesById[x.id] = { ...m, check: x.check, confirmed: x.confirmed, ...(x.formGaps && { formGaps: x.formGaps }) };
      const now = matchesById[x.id];
      if (!JCPlan.skippable(now) || (aa.filter && now.check.level !== aa.filter)) aa.selected.delete(x.id);
      const row = $('aaList').querySelector(`li[data-id="${CSS.escape(x.id)}"]`);
      if (row) { if (!aa.filter || x.check.level === aa.filter) row.outerHTML = aaRow(now); else row.remove(); }
      const card = $('queueList').querySelector(`.job[data-id="${CSS.escape(x.id)}"]`);
      if (card) {
        card.querySelector('.pill.chk')?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: checkPill(x.check) }).content);
        card.querySelector('.check-box')?.replaceWith(Object.assign(document.createElement('template'), { innerHTML: checkDetails(x.check) }).content);
      }
    }
    if (aa.step === 2) { renderTiles(); renderReasons(); updateSel(); }
    if (!$('aaList').querySelector('li[data-id]') && aa.filter) $('aaList').innerHTML = '<li class="aa-empty">No jobs here.</li>';
  }

  // Check first / Needs you: the alerts across their jobs; a Check first reason can be confirmed for every job that
  // has it, and any alert's jobs can all be skipped
  const alertGroups = () => (PICK_VIEWS.has(aa.filter) ? JCPlan.alertGroups(preparedJobs(), aa.filter) : []);
  function renderReasons() {
    const groups = alertGroups();
    const review = aa.filter === 'review';
    const all = (n) => (n === 1 ? 'this job' : `all ${n}`);
    $('aaReasons').hidden = !groups.length;
    $('aaReasons').classList.toggle('bad', !review);
    $('aaReasons').innerHTML = groups.length ? `<div class="aa-reasons-head"><b>${review ? 'Why they\'re in Check first' : 'Why they need you'}</b>
        <span class="meta">${review ? 'Confirm a reason once for every job that has it, skip every job with it, or go job by job below.'
          : 'Fix what they ask for, or skip every job with the same alert.'}</span></div>
      <ul>${groups.map((g) => `<li><span class="why ${g.bad ? 'bad' : 'warn'}" title="${esc(g.text)}">${g.bad ? '⛔' : '⚠'} ${esc(reasonLabel(g.kind))}</span>
        <span class="meta">${plural(g.ids.length, 'job')}</span>
        <span class="aa-reason-acts">${review && !g.bad ? `<button type="button" class="btn small" data-reason="${esc(g.kind)}">Confirm for ${all(g.ids.length)}…</button>` : ''}
        <button type="button" class="btn small" data-skip-reason="${esc(g.kind)}" title="Not for you: skip every job with this alert">Skip ${all(g.ids.length)}</button></span></li>`).join('')}</ul>` : '';
  }
  $('aaReasons').addEventListener('click', (e) => {
    const b = e.target.closest('[data-reason], [data-skip-reason]');
    if (!b) return;
    if (b.dataset.reason) {
      const g = JCPlan.reasonGroups(preparedJobs()).find((x) => x.kind === b.dataset.reason);
      if (g) openConfirm(g.ids, g.kind);
      return;
    }
    const g = alertGroups().find((x) => x.kind === b.dataset.skipReason);
    if (!g) return;
    const label = reasonLabel(g.kind);
    if (g.ids.length > 1 && !confirm(`Skip all ${g.ids.length} jobs with "${label}"? They leave Auto apply and the queue (Undo right after brings them back).`)) return;
    skipJobs(g.ids, label);
  });

  // ---- step 3: apply. The page talks to the extension through its bridge script (registered for this site in the
  // extension's Options): { jc: 'to-ext', id, cmd } out, { jc: 'from-ext', reply | event } back. The extension opens
  // each company form in a background tab, fills it, attaches the tailored resume and submits it after a countdown.
  // A CAPTCHA pauses the run until the person solves it in that tab (run.waiting); questions it can't answer and errors
  // are left open for the person. LinkedIn / Indeed / ZipRecruiter forms are never submitted.
  const ext = { pending: new Map(), n: 0, run: null, info: null, view: 'choices', seenApplied: new Set(), picked: new Set() };
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.jc !== 'from-ext') return;
    const m = e.data;
    if (m.reply != null) {
      const p = ext.pending.get(m.reply);
      if (p) { ext.pending.delete(m.reply); if (m.ok) p.resolve(m.data); else p.reject(new Error(m.error)); }
    }
    if (m.event === 'run') onAutoRun(m.run);
    if (m.event === 'applied' && m.id) appliedElsewhere([String(m.id)]);
  });
  /**
   * Jobs marked applied outside this page (the extension's panel, a confirmation page, a run): out of the lists. The
   * page tells Job Collector too (its own login, not the extension's token): a job this page still holds as new /
   * saved / skipped is saved as applied, so it can't come back if the extension's request didn't get through. `from`
   * keeps it harmless (never back from Interview…). `saved`: this page already saved them.
   */
  function appliedElsewhere(ids, { saved = false } = {}) {
    let changed = false;
    for (const id of ids) {
      if (ext.seenApplied.has(id)) continue;
      ext.seenApplied.add(id);
      if (!saved && ['new', 'skipped'].includes(matchesById[id]?.status)) {
        api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'applied', from: ['new', 'skipped'] } }).catch(() => {});
      }
      if (matchesById[id]) matchesById[id] = { ...matchesById[id], status: 'applied' };
      dropRow(id);
      changed = true;
    }
    if (!changed) return;
    counts();
    if (!$('autoApply').hidden && aa.step === 3) renderApply();
    soonRefresh(); // Track, Overview and the queue's tabs show it too
  }
  // ---- keeping the open page current: jobs applied to by the extension (or in another tab) show up without a
  // reload. The view is loaded again when the extension reports one, and when this tab is shown again; never while
  // the person is typing, has a letter / Tailor box open, drags a card or a run / Prepare is going.
  let lastRefresh = Date.now();
  let refreshTimer = null;
  const viewName = () => (location.hash.slice(1) || 'overview').split('/')[0];
  function busy() {
    const a = document.activeElement;
    return Boolean((a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) && a.closest('.view:not([hidden]), .apply-mode'))
      || !$('applyMode').hidden || $('board').querySelector('.dragging') || aa.running || ext.run?.active
      || [...$('queueList').querySelectorAll('.tailor-box, .packet')].some((b) => !b.hidden) || document.querySelector('dialog[open]'));
  }
  async function refreshView() {
    if (document.hidden || busy()) return;
    lastRefresh = Date.now();
    const view = viewName();
    try {
      if (view === 'pipeline') await showBoard();
      else if (view === 'overview') await showOverview();
      else if (view === 'queue' && queueProfile && $('autoApply').hidden) await showQueue(queueProfile.id);
      counts();
    } catch { /* the next refresh tries again */ }
  }
  function soonRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refreshView, 1500); }
  document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastRefresh > 10_000) refreshView(); });
  // back on this tab (after applying in another one): jobs that left New meanwhile leave the lists too
  let lastSync = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !queueProfile || $('autoApply').hidden || aa.running || Date.now() - lastSync < 10_000) return;
    lastSync = Date.now();
    const before = aaCandidates().map((m) => m.id);
    try { await loadPool(); } catch { return; }
    const still = new Set(aaCandidates().map((m) => m.id));
    const gone = before.filter((id) => !still.has(id));
    for (const id of gone) dropRow(id); // applied, skipped… elsewhere: no longer in this stage (the pool is fresh)
    if (gone.length) { counts(); if (aa.step === 3) renderApply(); }
  });
  const noExt = (msg) => Object.assign(new Error(msg), { noExt: true });
  const extCall = (cmd, data, ms = 5000) => new Promise((resolve, reject) => {
    if (!document.documentElement.dataset.jcAutofill) { reject(noExt('not installed')); return; }
    const id = ++ext.n;
    ext.pending.set(id, { resolve, reject });
    window.postMessage({ jc: 'to-ext', id, cmd, data }, location.origin);
    setTimeout(() => { if (ext.pending.delete(id)) reject(noExt('The extension didn\'t answer: reload this page.')); }, ms);
  });
  const AUTO_FORM = /^https:\/\/((boards|job-boards)\.greenhouse\.io|jobs\.lever\.co|jobs\.ashbyhq\.com|apply\.workable\.com)\//;
  const directUrl = (m) => [m.job.companyUrl, m.job.url].find((u) => u && AUTO_FORM.test(u)) || '';
  // the extension's "career sites" permission (its Options): any job page that isn't a job board, the company's own
  // link first; the extension clicks its way to the form there (extension/fill.js AUTO_BLOCKED, autoStartUrl)
  const JOB_BOARD = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice|lensa|jobright)\.[a-z.]+$/i;
  const pageUrl = (m) => [m.job.companyUrl, m.job.url].find((u) => { try { const x = new URL(u); return x.protocol === 'https:' && !JOB_BOARD.test(x.hostname); } catch { return false; } }) || '';
  const autoUrl = (m) => directUrl(m) || (ext.info?.anySite ? pageUrl(m) : '');
  const SOFT = new Set(['skills', 'shortdesc']); // warnings that don't hold a job back
  function autoJobs() {
    const prepared = preparedJobs();
    const withWarn = $('aaAutoWarn').checked;
    const ok = (m) => m.check.level !== 'blocked' && (withWarn || m.check.warnings.every((w) => SOFT.has(w.kind) || w.confirmed));
    const blocked = prepared.filter((m) => m.check.level === 'blocked');
    const eligible = prepared.filter((m) => autoUrl(m) && ok(m));
    const yours = prepared.filter((m) => m.check.level !== 'blocked' && !eligible.includes(m));
    // more that could go: on a company page, once career sites are allowed in the extension
    const wouldGo = ext.info && !ext.info.error && !ext.info.anySite ? yours.filter((m) => ok(m) && pageUrl(m)).length : 0;
    return { prepared, eligible, blocked, yours, wouldGo };
  }
  function renderApply() {
    const j = autoJobs();
    const seg = (n, cls, label) => (n ? `<span class="${cls}" style="flex:${n}" title="${esc(label)}">${n}</span>` : '');
    $('aaSplit').innerHTML = j.prepared.length
      ? `<p class="aa-lead">Your ${plural(j.prepared.length, 'prepared job')}:</p>
        <div class="aa-split-bar">${seg(j.eligible.length, 'auto', 'Sent for you')}${seg(j.yours.length, 'you', 'You apply')}${seg(j.blocked.length, 'stop', 'Need you first')}</div>
        <div class="aa-legend"><span><i class="auto"></i>🤖 ${j.eligible.length} can be sent for you</span><span><i class="you"></i>✋ ${j.yours.length} you apply to yourself${formTodo(j).length ? ` <button type="button" class="aa-link" data-findforms title="Looks for the same jobs on the companies' own Greenhouse, Lever, Ashby and Workable boards (free)">🔎 find their company forms</button>`
          : paidTodo(j).length ? ` <button type="button" class="aa-link" data-findforms="paid" title="Asks Google for Jobs for each job's apply links and keeps the company's own Greenhouse, Lever, Ashby or Workable form (same company and title only). One SerpApi request a job: your key, else the server's">🔎 ask Google for Jobs too (${paidTodo(j).length} credits)</button>` : ''}</span>
          <span><i class="stop"></i>⛔ ${j.blocked.length} need you first${j.blocked.length ? ' <button type="button" class="aa-link" data-go="2">see why</button>' : ''}</span></div>
        ${j.wouldGo ? `<p class="aa-lastrun">🔓 ${plural(j.wouldGo, 'more job')} could be sent for you: in the extension's <b>Options</b>, click <b>Allow career sites</b> (it then clicks the Apply button on the company's page like you would). Then reload this page.</p>` : ''}
        <p class="aa-lastrun"><button type="button" class="aa-link" data-marked>✓ Already applied to some of these? Mark them applied</button>${lastRunLink()}</p>`
      : '<p class="aa-lead">No prepared jobs yet. <button type="button" class="btn" data-go="1">← 1 · Prepare</button></p>';
    $('aaAutoN').textContent = String(j.eligible.length);
    const guide = applyModeList().length;
    $('aaGuideInfo').innerHTML = guide ? `<b>${plural(guide, 'job')}</b> to go through, best first.${j.prepared.length === j.blocked.length ? ' Paste a missing description on the way and the job is prepared again.' : ''}` : 'No jobs to go through.';
    $('aaGuide').disabled = !guide;
    applyView();
    renderExt();
    aaGuide();
    if (!ext.run?.active) checkExt();
  }
  // ✋ jobs with no form the extension can fill, not looked up yet (or a week ago): the same job on the company's board
  const formTodo = (j) => j.yours.filter((m) => !directUrl(m) && !(m.formLookup?.v >= 2 && Date.now() - Date.parse(m.formLookup.at) < 7 * 86400_000));
  const recentDays = (at, days = 7) => Boolean(at) && Date.now() - Date.parse(at) < days * 86400_000;
  // …and those Google for Jobs wasn't asked about yet (for the form or the description): one credit each
  const paidTodo = (j) => j.yours.filter((m) => !directUrl(m) && !recentDays(m.formLookup?.paidAt) && !/Google for Jobs/.test(m.descFrom || '')
    && !(m.descLookup && !m.descLookup.found && recentDays(m.descLookup.at)));
  // the last run's results (kept by the extension until the next run) after the page was reloaded
  const lastRunLink = () => {
    const r = ext.info?.run;
    if (!r || r.active || !r.results?.length) return '';
    const left = r.results.filter((x) => x.status !== 'applied').length;
    return ` · <button type="button" class="aa-link" data-lastrun>Last run: ${r.results.length - left} applied${left ? `, ${left} need you` : ''}</button>`;
  };
  let formsBusy = false;
  $('aaSplit').addEventListener('click', async (e) => {
    if (e.target.closest('[data-marked]')) { openMarked(); return; }
    if (e.target.closest('[data-lastrun]')) { ext.view = 'run'; onAutoRun(ext.info.run); return; }
    const btn = e.target.closest('[data-findforms]');
    if (!btn || formsBusy) return;
    const paid = btn.dataset.findforms === 'paid';
    const list = paid ? paidTodo(autoJobs()) : formTodo(autoJobs());
    if (!list.length) return;
    if (paid && !confirm(`Ask Google for Jobs about ${plural(list.length, 'job')}?\n\nUses up to ${list.length} SerpApi requests (the server's key, or one you saved earlier). Only the company's own Greenhouse, Lever, Ashby or Workable form is kept, for the same company and title.`)) return;
    formsBusy = true;
    let found = 0;
    let asked = 0;
    try {
      for (const [i, m] of list.entries()) {
        flash(`🔎 Looking for company forms${paid ? ' on Google for Jobs' : ''}: ${i + 1} of ${list.length} (${found} found)…`, false, 0);
        try {
          const r = await api(`/api/matches/${encodeURIComponent(m.id)}/form`, { method: 'POST', body: paid ? { paid: true } : {} });
          if (r.noKey) throw new Error('No SerpApi key: the server needs one (SERPAPI_KEY in its settings) to ask Google for Jobs.');
          if (r.error && !r.paid) throw new Error(`${r.error}. Stopped after ${plural(asked, 'job')}.`);
          matchesById[m.id] = r.match;
          if (r.paid) asked++;
          if (r.found) found++;
        } catch (err) {
          if (err.status === 404 && /unknown endpoint/i.test(err.message)) throw new Error('The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.');
          if (err.status === 429) { await sleep(20_000); continue; }
          if (!err.status) throw err;
        }
      }
      const left = list.length - found;
      flash(`🔎 ${plural(found, 'company form')} found${paid ? ` (${plural(asked, 'Google for Jobs request')})` : ''}: ${found ? 'those jobs can now be sent for you.' : 'these companies use other application systems.'} ${left} stay "you apply"${!paid && left ? ': "ask Google for Jobs too" can look further (1 credit a job).' : '.'}`, false, 12000);
    } catch (err) { flash(err.message, true, 0); } finally { formsBusy = false; }
    renderApply();
  });
  // step 3 shows the two choices, or the run's progress (while it runs, and after it, until "← Back")
  function applyView() {
    const run = Boolean(ext.run) && ext.view === 'run';
    $('aaChoices').hidden = run;
    $('aaSplit').hidden = run;
    $('aaAutoRun').hidden = !run;
  }
  function renderExt() {
    const i = ext.info;
    const j = autoJobs();
    const ready = Boolean(i?.ready);
    $('aaAutoGo').disabled = !ready || !j.eligible.length || Boolean(ext.run?.active);
    if (!i) { $('aaExt').innerHTML = '<span class="dot"></span> Looking for the extension…'; return; }
    if (i.error) {
      $('aaExt').innerHTML = `<span class="dot bad"></span> <b>Extension not connected</b>
        <ol><li>Chrome → <code>chrome://extensions</code> → Developer mode → <b>Load unpacked</b> → the project's <code>extension</code> folder (already there? click its ↻).</li>
        <li>Its <b>Options</b>: this address <code>${esc(location.origin)}</code> + your API token (Settings → Gmail &amp; account), then <b>Save</b>.</li>
        <li>Reload this page.</li></ol>`;
      return;
    }
    if (!ready) { $('aaExt').innerHTML = '<span class="dot bad"></span> <b>Extension not set up:</b> open its Options, enter this address and your API token, then Save.'; return; }
    const left = Math.max(0, i.limit - i.today);
    $('aaExt').innerHTML = `<span class="dot on"></span> Extension connected · <b>${left}</b> of ${i.limit} left today`;
  }
  // the extension's answer changes the checklist and the guide
  function extKnown() {
    if ($('autoApply').hidden) return;
    if (aa.step === 1 && !aa.running) renderReady();
    aaGuide();
  }
  async function checkExt() {
    const had = Boolean(ext.info?.run);
    try { ext.info = await extCall('ping'); } catch (err) { ext.info = { error: err.message }; }
    renderExt();
    extKnown();
    if (ext.info?.run?.active && !ext.run) { ext.view = 'run'; onAutoRun(ext.info.run); }
    else if (!had && ext.info?.run && ext.view !== 'run' && !$('autoApply').hidden && aa.step === 3) renderApply(); // its "Last run" link
    renderPending();
  }
  function onAutoRun(run) {
    ext.run = run;
    if (!run) return;
    const n = (st) => run.results.filter((r) => r.status === st).length;
    if (run.active) ext.view = 'run';
    applyView();
    $('aaAutoStop').hidden = !run.active;
    $('aaAutoBack').hidden = run.active;
    $('aaAutoDone').textContent = String(run.done);
    $('aaAutoTotal').textContent = String(run.total);
    const bar = $('aaAutoBar');
    bar.setAttribute('aria-valuemax', String(run.total));
    bar.setAttribute('aria-valuenow', String(run.done));
    bar.firstElementChild.style.width = `${run.total ? Math.round((run.done / run.total) * 100) : 0}%`;
    const left = n('needs') + n('error');
    // ⏸ a CAPTCHA on the current job: the run waits for the person, then goes on by itself
    const wait = run.active && run.waiting && run.current ? run.waiting : null;
    $('aaAutoWait').hidden = !wait;
    if (wait) {
      $('aaAutoWaitText').textContent = `${wait.reason || 'Solve the CAPTCHA'} — ${run.current.title}${run.current.company ? ` at ${run.current.company}` : ''}, in its Chrome tab. Once it's solved, the extension fills anything new and submits by itself.`;
    }
    $('aaAutoNow').textContent = run.active
      ? (run.current ? `Now: ${run.current.title}${run.current.company ? ` at ${run.current.company}` : ''} (keep Chrome open)` : 'Next job in a few seconds…')
      : `${run.done < run.total ? (run.limitHit ? 'Stopped at your daily limit.' : 'Stopped.') : 'Done.'}${left ? ' The jobs that need you are open in Chrome tabs.' : ''}`;
    $('aaAutoTiles').innerHTML = `<div class="aa-tile ok"><b>${n('applied')}</b><span>✓ Applied</span></div>`
      + `<div class="aa-tile warn${n('needs') ? ' clickable" role="button" tabindex="0" data-ropen-first title="Open the first job that needs you and fill it there' : ''}"><b>${n('needs')}</b><span>✋ Needs you</span></div><div class="aa-tile bad"><b>${n('error')}</b><span>⚠ Error</span></div>`
      + (n('skipped') ? `<div class="aa-tile" title="The same job as one you applied to before: not sent again"><b>${n('skipped')}</b><span>↷ Applied before</span></div>` : '')
      + `<div class="aa-tile"><b>${Math.max(0, run.total - run.done)}</b><span>⏳ To go</span></div>`;
    const label = { applied: ['ok', '✓ Applied'], needs: ['warn', '✋ Needs you'], error: ['bad', '⚠ Error'], skipped: ['muted', '↷ Applied before'] };
    // "needs you" / "error" rows: sent them yourself? Tick them (or ✓ on the row) and mark them applied
    const open = new Set(run.results.filter((r) => !['applied', 'skipped'].includes(r.status)).map((r) => r.id));
    for (const id of ext.picked) if (!open.has(id)) ext.picked.delete(id);
    $('aaAutoList').innerHTML = run.results.slice().reverse().map((r) => {
      const [cls, text] = label[r.status] || ['', r.status];
      const m = matchesById[r.id];
      const pick = open.has(r.id);
      const picked = pick && ext.picked.has(r.id);
      return `<li class="aa-job ${cls}${pick ? ' pickable' : ''}${picked ? ' picked' : ''}" data-id="${esc(r.id)}">
        ${pick ? `<label class="aa-pick" title="Select"><input type="checkbox" data-rpick ${picked ? 'checked' : ''} aria-label="Select ${esc(r.title)}"></label>` : ''}
        ${fitRing(m?.job?.fit ?? null, m)}<div class="aa-job-main"><b>${esc(r.title)}</b><div class="meta">${esc(r.company || '')}</div>
        ${r.reason ? `<p class="reason">${esc(r.reason)}</p>` : ''}</div><div class="aa-job-side"><span class="pill chk ${cls}">${text}</span>
        ${pick ? '<button type="button" class="btn small primary" data-ropen title="Bring its application form to the front and fill it there for you, step by step; you finish and send it">▶ Open &amp; fill</button>' : ''}
        ${pick ? '<button type="button" class="btn small aa-mark" data-rapplied title="You sent it yourself (or the site confirmed it by email): mark it applied">✓ I applied</button>' : ''}</div></li>`;
    }).join('');
    syncRunPicks(open.size);
    renderPending();
    aaGuide();
    // applied jobs leave New
    appliedElsewhere(run.results.filter((r) => r.status === 'applied').map((r) => r.id));
    if (!run.active) { if (queueProfile) showQueue(queueProfile.id).catch(() => {}); return; }
    // the extension's service worker can sleep between jobs and drop the connection: ask again every few seconds
    clearTimeout(ext.poll);
    ext.poll = setTimeout(() => extCall('ping').then((i) => { ext.info = i; onAutoRun(i.run); }).catch(() => {}), 5000);
  }
  // ---- marking jobs applied by hand (the run left them for the person, or the extension's "applied" got lost)
  function syncRunPicks(open = ext.run ? ext.run.results.filter((r) => !['applied', 'skipped'].includes(r.status)).length : 0) {
    $('aaRunSel').hidden = !open;
    const n = ext.picked.size;
    $('aaRunN').textContent = `${n} selected of ${open}`;
    $('aaRunApplied').disabled = !n;
    $('aaRunApplied').textContent = n ? `✓ Mark ${plural(n, 'job')} applied` : '✓ Mark selected applied';
    $('aaRunAll').disabled = !open || n >= open;
    $('aaRunNone').disabled = !n;
  }
  $('aaAutoList').addEventListener('change', (e) => {
    const box = e.target.closest('[data-rpick]');
    if (!box) return;
    const li = box.closest('[data-id]');
    if (box.checked) ext.picked.add(li.dataset.id); else ext.picked.delete(li.dataset.id);
    li.classList.toggle('picked', box.checked);
    syncRunPicks();
  });
  $('aaAutoList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-rapplied]');
    if (b) markApplied([b.closest('[data-id]').dataset.id]).catch((err) => flash(err.message, true));
    const o = e.target.closest('[data-ropen]');
    if (o) openForPerson(o.closest('[data-id]').dataset.id, o);
  });
  /** A job the run left for the person: its form comes to the front in Chrome and the extension fills it there. */
  function openForPerson(id, btn) {
    const m = matchesById[id];
    const url = [m?.job?.companyUrl, m?.job?.url].find((u) => /^https:\/\//.test(u || '')) || '';
    if (btn) btn.disabled = true;
    extCall('open', { id, url }, 45000)
      .then(() => flash('Opened in Chrome: the extension fills it step by step. Check the answers, finish anything orange and send it.'))
      .catch((err) => flash(/unknown command/i.test(err.message) ? 'Update the Job Collector extension (1.6.0 or newer) to open and fill a job from here.' : err.message, true))
      .finally(() => { if (btn) btn.disabled = false; });
  }
  const openFirstNeeds = (e) => {
    if (!e.target.closest('[data-ropen-first]') || (e.type === 'keydown' && !['Enter', ' '].includes(e.key))) return;
    e.preventDefault();
    const r = (ext.run?.results || []).find((x) => x.status === 'needs');
    if (r) openForPerson(r.id);
  };
  $('aaAutoTiles').addEventListener('click', openFirstNeeds);
  $('aaAutoTiles').addEventListener('keydown', openFirstNeeds);
  $('aaRunAll').onclick = () => {
    for (const r of ext.run?.results || []) if (r.status !== 'applied') ext.picked.add(r.id);
    if (ext.run) onAutoRun(ext.run);
  };
  $('aaRunNone').onclick = () => { ext.picked.clear(); if (ext.run) onAutoRun(ext.run); };
  $('aaRunApplied').onclick = () => markApplied([...ext.picked]).catch((err) => flash(err.message, true));
  // applications the extension sent that Job Collector hasn't heard of yet (it keeps trying every minute)
  function renderPending() {
    const n = ext.info?.pending || 0;
    $('aaPending').hidden = !n;
    if (n) $('aaPending').textContent = `⏳ ${plural(n, 'sent application')} not marked applied here yet: the extension keeps telling Job Collector every minute${ext.info.pendingError ? ` (last answer: ${ext.info.pendingError})` : ''}. They are never sent twice.`;
  }

  /**
   * ✓ Applied, by hand: saved in Job Collector (this profile's jobs at once, others one by one), out of the lists, and
   * the extension told (its run's results follow; it never sends them). Undo right after puts them back.
   */
  async function markApplied(ids, what = '') {
    ids = [...new Set(ids.filter(Boolean))];
    if (!ids.length) return;
    const before = Object.fromEntries(ids.map((id) => [id, matchesById[id]?.status || 'new']));
    let bulk = [];
    if (queueProfile) {
      try {
        bulk = (await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/applied`, { method: 'POST', body: { ids } })).ids;
      } catch (err) {
        if (err.status === 404 && /unknown endpoint/i.test(err.message)) throw new Error('The server is running older code than this page: restart it (stop it, then run "npm start" again) and reload the page.');
        throw err;
      }
    }
    const done = [...bulk];
    for (const id of ids.filter((x) => !bulk.includes(x))) { // another profile's job (an older run), or already applied
      try {
        const r = await api(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'applied', from: ['new', 'skipped'] } });
        if (r.match?.status === 'applied') { matchesById[id] = r.match; done.push(id); }
      } catch { /* removed meanwhile */ }
    }
    if (!done.length) { flash('Nothing to mark: those jobs are already applied or gone.'); return; }
    for (const id of done) { ext.picked.delete(id); ext.seenApplied.delete(id); }
    extCall('applied', { ids: done }).then((info) => { if (info) onAutoRun(info); }).catch(() => {});
    appliedElsewhere(done, { saved: true });
    if (aa.step === 2) { renderReasons(); if (!$('aaList').querySelector('li[data-id]')) renderReview(); }
    const one = done.length === 1 ? matchesById[done[0]]?.job : null;
    flash(`✓ Marked ${one ? `"${one.title}"` : plural(done.length, 'job')} applied${what}.`, false, 12000, bulk.length ? {
      label: 'Undo',
      run: async () => {
        try {
          const u = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/applied`, { method: 'POST', body: { ids: bulk, undo: true } });
          for (const id of u.ids) { if (matchesById[id]) matchesById[id] = { ...matchesById[id], status: before[id] }; ext.seenApplied.delete(id); }
          extCall('unapplied', { ids: u.ids }).catch(() => {});
          counts();
          await loadMatches().catch(() => {});
          if (aa.step === 2) renderReview();
          if (aa.step === 3) renderApply();
          flash(`${plural(u.ids.length, 'job')} back.`);
        } catch (err) { flash(err.message, true); }
      },
    } : undefined);
  }

  // the dialog: any job still listed in Auto apply (new / saved), searched and ticked
  const amk = { picked: new Set() };
  const amkShown = () => {
    const q = $('amkFind').value.trim().toLowerCase();
    return aaCandidates().filter((m) => !q || `${m.job.title} ${m.job.company || ''}`.toLowerCase().includes(q)).sort(byBest);
  };
  function renderMarked() {
    const list = amkShown();
    $('amkList').innerHTML = list.length ? list.map((m) => `<li><label><input type="checkbox" data-id="${esc(m.id)}" ${amk.picked.has(m.id) ? 'checked' : ''}>
      <span><b>${esc(m.job.title)}</b><span class="meta"> · ${esc(m.job.company || '')}</span></span>
      <span class="meta">${esc(m.check ? ({ ready: 'ready', review: 'check first', blocked: 'needs you' }[m.check.level] || '') : 'not prepared')}</span></label></li>`).join('')
      : '<li class="meta">No jobs match.</li>';
    $('amkN').textContent = `${amk.picked.size} selected`;
    $('amkGo').disabled = !amk.picked.size;
    $('amkGo').textContent = amk.picked.size ? `✓ Mark ${plural(amk.picked.size, 'job')} applied` : 'Mark applied';
  }
  function openMarked() {
    amk.picked = new Set();
    $('amkFind').value = '';
    renderMarked();
    $('aaMarked').showModal();
    $('amkFind').focus();
  }
  $('amkFind').addEventListener('input', renderMarked);
  $('amkList').addEventListener('change', (e) => {
    const id = e.target.dataset?.id;
    if (!id) return;
    if (e.target.checked) amk.picked.add(id); else amk.picked.delete(id);
    $('amkN').textContent = `${amk.picked.size} selected`;
    $('amkGo').disabled = !amk.picked.size;
    $('amkGo').textContent = amk.picked.size ? `✓ Mark ${plural(amk.picked.size, 'job')} applied` : 'Mark applied';
  });
  $('amkAll').onclick = () => { for (const m of amkShown()) amk.picked.add(m.id); renderMarked(); };
  $('amkNone').onclick = () => { amk.picked.clear(); renderMarked(); };
  $('amkCancel').onclick = () => $('aaMarked').close();
  $('amkGo').onclick = async () => {
    const ids = [...amk.picked];
    $('aaMarked').close();
    try { await markApplied(ids); renderApply(); } catch (err) { flash(err.message, true); }
  };

  $('aaAutoWarn').onchange = () => renderApply();
  $('aaAutoGo').onclick = async () => {
    const { eligible } = autoJobs();
    if (!eligible.length) return;
    const who = queueProfile?.fullName || 'the candidate';
    if (!confirm(`Apply to ${plural(eligible.length, 'job')} automatically, as ${who}?\n\nThe extension opens each job in a background tab (on a job page it clicks the Apply button to get to the form, like you would), fills it step by step, attaches the tailored resume and clicks Submit after a countdown (you can stop each one in its tab). Sign-ins and new accounts are left to you. On a CAPTCHA it pauses and brings that tab to the front: solve it and the extension submits by itself. Forms with a question it can't answer are left open for you.`)) return;
    $('aaAutoGo').disabled = true;
    try {
      ext.view = 'run';
      onAutoRun(await extCall('start', { jobs: eligible.map((m) => ({ id: m.id, url: autoUrl(m), title: m.job.title, company: m.job.company || '' })) }, 15000));
      flash('🤖 Applying: keep Chrome open. Progress shows here.');
    } catch (err) {
      flash(err.message, true);
      ext.view = 'choices';
      applyView();
      renderExt();
    }
  };
  $('aaAutoStop').onclick = async () => {
    try { onAutoRun(await extCall('stop')); } catch (err) { flash(err.message, true); }
  };
  $('aaAutoBack').onclick = () => { ext.view = 'choices'; renderApply(); };
  $('aaAutoFocus').onclick = () => extCall('focus').catch((err) => flash(err.message, true));
  $('aaGuide').onclick = () => startApplyMode(applyModeList());

  $('autoApplyBtn').onclick = () => openAutoApply().catch((err) => flash(err.message, true));
  $('aaClose').onclick = () => { $('autoApply').hidden = true; };
  $('aaStart').onclick = () => runAutoApply().catch((err) => { aa.running = false; flash(err.message, true); });
  $('aaStop').onclick = () => { aa.stop = true; $('aaNow').textContent = 'Stopping after this job…'; };
  // ↻ Re-check: every prepared job checked again with the settings as they are now (Tailor's added skills, the profile,
  // confirmed reasons…; free, no AI), the queue reloaded, then the jobs that need you prepared again (a pasted
  // description, a new key…)
  $('aaRefresh').onclick = async () => {
    if (aa.running) { flash('Still preparing: wait for it to finish, or click Stop.'); return; }
    $('aaRefresh').disabled = true;
    try {
      const before = Object.fromEntries(preparedJobs().map((m) => [m.id, m.check.level]));
      const r = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/recheck`, { method: 'POST', body: {} });
      await loadMatches();
      counts();
      const moved = r.matches.filter((x) => before[x.id] && before[x.id] !== x.check.level).length;
      if (r.changed) flash(`Re-checked ${plural(r.matches.length, 'prepared job')}: ${plural(r.changed, 'job')} changed${moved ? `, ${moved} moved` : ''}. Now ${r.levels.ready} can be sent, ${r.levels.review} check first, ${r.levels.blocked} need you.`, false, 8000);
      const again = preparedJobs().filter((m) => m.check.level === 'blocked')
        .concat(aa.results.filter((r) => r.error).map((r) => matchesById[r.id]).filter((m) => m && m.status === 'new'));
      if (again.length) {
        flash(`Checking again ${plural(again.length, 'job')} that needed you…`);
        await runAutoApply([...new Set(again)]);
      } else {
        aaGo(aa.step);
        if (!r.changed) flash(`Re-checked ${plural(r.matches.length, 'prepared job')}: nothing changed.`);
      }
    } catch (err) { flash(err.message, true); } finally { $('aaRefresh').disabled = false; }
  };

  // ---------------------------------------------------------------- ▶ Apply one by one (guided)
  // One job at a time: open it on its site, upload the tailored resume, paste the letter and answers, then
  // "I applied — next". The person submits every application; this only removes the busywork around it.
  const am = { list: [], i: 0, stats: { applied: 0, skipped: 0, later: 0 }, busy: false };
  const amJob = () => am.list[am.i];

  function startApplyMode(list) {
    if (!list.length) { flash('No jobs to apply to here: they are all applied or skipped.', true); return; }
    Object.assign(am, { list: list.map((m) => ({ ...m })), i: 0, stats: { applied: 0, skipped: 0, later: 0 } });
    $('applyMode').hidden = false;
    document.body.classList.add('am-open');
    renderApplyMode();
  }
  // From Auto apply's results (ready, then to check, then needs you) or else the jobs listed in the queue.
  function applyModeList() {
    const order = { ready: 0, review: 1, blocked: 2 };
    const prepared = preparedJobs().filter((m) => m.check.level !== 'blocked');
    const list = prepared.length ? prepared : aaCandidates();
    return list.map((m, n) => ({ m, n })).sort((a, b) => (order[a.m.check?.level] ?? 1) - (order[b.m.check?.level] ?? 1) || a.n - b.n).map((x) => x.m);
  }
  async function exitApplyMode() {
    $('applyMode').hidden = true;
    document.body.classList.remove('am-open');
    const { applied, skipped } = am.stats;
    if (applied || skipped) flash(`Applied to ${plural(applied, 'job')}${skipped ? `, skipped ${skipped}` : ''}. They are in Track applications.`, false, 10000);
    counts();
    await loadMatches().catch(() => {});
  }

  function renderApplyMode() {
    const total = am.list.length;
    const st = am.stats;
    const top = `<div class="am-top">
        <div><b id="amTitle">Apply one by one</b>
          <span class="meta">${am.i < total ? `Job ${am.i + 1} of ${total}` : 'Finished'} · ${st.applied} applied · ${st.skipped} skipped · ${st.later} for later</span></div>
        <div class="am-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${Math.min(am.i, total)}"><span style="width:${Math.round((Math.min(am.i, total) / total) * 100)}%"></span></div>
        <button type="button" class="btn small" data-am="exit">Exit <kbd>Esc</kbd></button></div>`;
    if (am.i >= total) {
      $('amPanel').innerHTML = `${top}<div class="am-done"><h2>🎉 Done</h2>
        <p>You applied to <b>${plural(st.applied, 'job')}</b>${st.skipped ? `, skipped ${st.skipped}` : ''}${st.later ? ` and left ${st.later} for later` : ''}.</p>
        <p class="meta">Applied jobs are in Track applications. Move them along when you hear back.</p>
        <div class="tags actions-row">${am.i > 0 ? '<button type="button" class="btn" data-am="back">← Back</button>' : ''}
          <button type="button" class="primary" data-am="exit">Back to the queue</button></div></div>`;
      $('amPanel').querySelector('[data-am="exit"].primary').focus();
      return;
    }
    const m = amJob();
    const j = m.job;
    const c = m.check;
    const t = m.tailored;
    const site = PLATFORM[j.platform] || j.platform || 'the job site';
    const sal = j.salaryMin || j.salaryMax ? `${k(j.salaryMin)}${j.salaryMax && j.salaryMax !== j.salaryMin ? `–${k(j.salaryMax)}` : ''}` : '';
    const fields = Object.entries(m.packet?.fields || {}).filter(([, v]) => v);
    if (t?.whyThisJob) fields.push(['Why this job?', t.whyThisJob]);
    const needsDesc = c ? c.blockers.some((b) => b.kind === 'description') : String(m.description || '').length < 300;
    const done = m.status === 'applied' ? '<span class="pill status-applied">Applied</span>' : m.status === 'skipped' ? '<span class="pill status-skipped">Skipped</span>' : '';
    $('amPanel').innerHTML = `${top}
      <div class="am-job">
        <div class="am-head">
          <div><h2>${j.fit != null ? `<span class="fit ${j.fit >= 70 ? 'hi' : j.fit >= 40 ? 'mid' : 'lo'}">${j.fit}% fit</span>` : ''}${esc(j.title)} ${done}</h2>
            <div class="meta">${esc(j.company || '')}${j.location ? ` · ${esc(j.location)}` : ''} · ${esc(j.workType || '')} · ${esc(site)}${sal ? ` · ${sal}` : ''}</div></div>
          ${c ? checkPill(c) : ''}
        </div>
        ${c && c.blockers.length + c.warnings.length ? `<ul class="am-why">${checkItems(c)}</ul>` : ''}
        ${needsDesc ? `<div class="am-paste"><label class="label">Paste the job description
            <span class="meta">${esc(m.descWhy || `The full description wasn't found (company job board, Google for Jobs): open the job (step 1), copy its description and paste it below.`)} The letter and resume are then written for it and its requirements checked.</span>
            <textarea class="am-desc" rows="5" maxlength="30000" placeholder="Paste the full job description…"></textarea></label>
          <button type="button" class="primary" data-am="prepare">⚡ Prepare with this description</button></div>`
        : !t ? `<p class="am-prep">Not prepared yet: no cover letter or resume written for this job.
          <button type="button" class="btn small" data-am="prepare">⚡ Prepare it now</button></p>` : ''}
      </div>
      <div class="am-steps">
        <section class="am-step"><h3><span class="am-n">1</span>Open the job</h3>
          ${j.companyUrl
    ? `<a class="primary am-open" data-am="open" href="${esc(safeUrl(j.companyUrl))}" target="_blank" rel="noopener noreferrer">Apply on ${esc(j.company || 'the company')}'s site ↗ <kbd>O</kbd></a>
          <a class="btn small" data-am="open" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">or on ${esc(site)} ↗</a>
          <p class="meta">The same job on the company's own careers site: the autofill extension fills its form.</p>`
    : `<a class="primary am-open" data-am="open" href="${esc(safeUrl(j.url))}" target="_blank" rel="noopener noreferrer">Open on ${esc(site)} ↗ <kbd>O</kbd></a>
          <p class="meta">${esc(c?.how || 'Apply on the job site. It may ask you to sign in or create an account.')}</p>`}</section>
        <section class="am-step"><h3><span class="am-n">2</span>Upload the resume</h3>
          ${m.resume ? `<div class="tags"><a class="btn" href="${resumeUrl(m, 'pdf')}" download>⤓ PDF</a><a class="btn" href="${resumeUrl(m, 'docx')}" download>⤓ Word</a></div>
            <p class="meta">Tailored for this job${m.resume.changes?.length ? `: ${esc(m.resume.changes[0])}` : ''}</p>`
          : '<p class="meta">No resume tailored for this job: use your usual one, or click "Prepare it now".</p>'}</section>
        <section class="am-step wide"><h3><span class="am-n">3</span>Cover letter <button type="button" class="btn small" data-am="copy-letter">Copy <kbd>C</kbd></button>
          ${m.packet?.coverLetter ? '<button type="button" class="btn small" data-am="letter-pdf" title="Saves your edits, then downloads the letter to attach">⤓ PDF</button><button type="button" class="btn small" data-am="letter-docx">⤓ Word</button>' : ''}
          <span class="meta am-saved" aria-live="polite"></span></h3>
          <textarea class="am-letter" rows="9" maxlength="6000" aria-label="Cover letter">${esc(m.packet?.coverLetter || '')}</textarea></section>
        <section class="am-step wide"><h3><span class="am-n">4</span>Answers for the form</h3>
          ${fields.length ? `<table class="site-table am-fields">${fields.map(([label, v]) => `<tr><th>${esc(label)}</th><td>${esc(v)}</td>
            <td><button type="button" class="btn small" data-copy="${esc(v)}">Copy</button></td></tr>`).join('')}</table>`
          : '<p class="meta">Fill in the profile\'s contact details and answers (Profiles & resume) to have them here.</p>'}
          ${m.packet?.extra ? `<details><summary>Other answers</summary><pre>${esc(m.packet.extra)}</pre></details>` : ''}</section>
      </div>
      <div class="am-actions">
        <button type="button" class="btn" data-am="back" ${am.i === 0 ? 'disabled' : ''}>← Back</button>
        <span class="am-gap"></span>
        <button type="button" class="btn ghost" data-am="skip" title="Not interested: move it to Skipped">Skip job <kbd>S</kbd></button>
        <button type="button" class="btn" data-am="later" title="Leave it in the queue and go on">Not now <kbd>→</kbd></button>
        <button type="button" class="primary" data-am="applied">✓ I applied — next <kbd>A</kbd></button>
      </div>`;
  }

  // a letter edited here is saved before moving on (and when copied)
  async function amSaveLetter() {
    const m = amJob();
    const ta = $('amPanel').querySelector('.am-letter');
    if (!m || !ta || ta.value === (m.packet?.coverLetter || '') || !ta.value.trim()) return;
    const r = await api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { coverLetter: ta.value } });
    am.list[am.i] = r.match;
    matchesById[m.id] = r.match;
    const note = $('amPanel').querySelector('.am-saved');
    if (note) note.textContent = 'Saved.';
  }
  async function amStatus(status) {
    const m = amJob();
    const r = await api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { status } });
    am.list[am.i] = r.match;
    matchesById[m.id] = r.match;
  }

  async function amAct(act, el) {
    if (am.busy && act !== 'exit') return;
    const m = amJob();
    am.busy = true;
    try {
      if (act === 'exit') { await amSaveLetter().catch(() => {}); await exitApplyMode(); return; }
      if (act === 'back') { await amSaveLetter(); am.i = Math.max(0, am.i - 1); renderApplyMode(); return; }
      if (!m) return;
      if (act === 'open') {
        const r = await api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { opened: true } }).catch(() => null);
        if (r) { am.list[am.i] = r.match; matchesById[m.id] = r.match; }
      } else if (act === 'copy-letter') {
        await copy($('amPanel').querySelector('.am-letter').value);
        await amSaveLetter();
      } else if (act === 'letter-pdf' || act === 'letter-docx') {
        await amSaveLetter(); // the file has your edits
        download(letterUrl(m, act === 'letter-pdf' ? 'pdf' : 'docx'));
      } else if (act === 'prepare') {
        const pasted = $('amPanel').querySelector('.am-desc')?.value.trim() || '';
        if ($('amPanel').querySelector('.am-desc') && pasted.length < 100) { flash('Paste the whole job description first (open the job, copy it, paste it here).', true); return; }
        el.disabled = true;
        el.textContent = 'Preparing… (up to a minute)';
        const r = await api(`/api/matches/${encodeURIComponent(m.id)}/prepare`, { method: 'POST', body: { resume: true, ...(pasted && { description: pasted }) } });
        am.list[am.i] = r.match;
        matchesById[m.id] = r.match;
        renderApplyMode();
        if (r.note) flash(r.note, false, 10000);
      } else if (['applied', 'skip', 'later'].includes(act)) {
        await amSaveLetter();
        if (act === 'applied' && m.status !== 'applied') { await amStatus('applied'); am.stats.applied++; }
        if (act === 'skip' && m.status !== 'skipped') { await amStatus('skipped'); am.stats.skipped++; }
        if (act === 'later') am.stats.later++;
        am.i++;
        renderApplyMode();
        $('amPanel').scrollTop = 0;
      }
    } catch (err) {
      flash(err.message, true);
      if (act === 'prepare') renderApplyMode();
    } finally { am.busy = false; }
  }

  $('applyMode').addEventListener('click', (e) => {
    const cp = e.target.closest('[data-copy]');
    if (cp) { copy(cp.dataset.copy); return; }
    const b = e.target.closest('[data-am]');
    if (b) amAct(b.dataset.am, b);
    else if (e.target === $('applyMode')) amAct('exit');
  });
  document.addEventListener('keydown', (e) => {
    if ($('applyMode').hidden || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape') { e.preventDefault(); amAct('exit'); return; }
    if (e.target.closest('input, textarea, select')) return;
    const key = { o: 'open', c: 'copy-letter', a: 'applied', s: 'skip', ArrowRight: 'later', ArrowLeft: 'back' }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!key) return;
    e.preventDefault();
    if (key === 'open') { $('amPanel').querySelector('[data-am="open"]')?.click(); return; }
    amAct(key);
  });
  // ---------------------------------------------------------------- tailor (job description -> fields, cover letter)
  let tailorInfo = null;
  let openTailor = null; // match id whose Tailor box opens after the next list render
  const isAi = (t) => t?.engine === 'ai' || t?.engine === 'claude'; // 'claude': saved before other AI services
  const engineText = (t) => (isAi(t) ? `${t.provider && t.provider !== 'anthropic' ? `${t.who} · ${t.model}` : t.modelLabel || 'Claude'}${t.own ? ' · your key' : ''}`
    : t?.engine === 'none' ? 'AI only: not set up' : 'Built-in rules');
  // who made a saved result: "Gemini (gemini-x-flash)", "Claude", "the built-in rules"
  const madeBy = (r) => (isAi(r) ? `${r.who || 'Claude'}${r.model ? ` (${r.model})` : ''}` : 'the built-in rules');
  const aiName = () => (isAi(tailorInfo) ? tailorInfo.who || 'Claude' : '');
  async function loadTailorInfo() {
    try { tailorInfo = await api('/api/me/tailor'); } catch { tailorInfo = { engine: 'rules' }; }
    const el = $('tailorEngine');
    if (!el) return tailorInfo;
    el.textContent = engineText(tailorInfo);
    el.className = `engine ${isAi(tailorInfo) ? 'ai' : tailorInfo.engine}`;
    el.title = isAi(tailorInfo)
      ? `${tailorInfo.who} reads the description and writes each cover letter. Change the service, model or mode in Settings → Tailor (AI).`
      : tailorInfo.engine === 'none' ? `${tailorInfo.why} Change it in Settings → Tailor (AI).`
        : 'Free built-in rules. Set up an AI service in Settings → Tailor (AI) (Gemini, Groq and OpenRouter have free plans) for better field reading and a cover letter written for each job.';
    return tailorInfo;
  }

  const resumeUrl = (m, kind) => `/api/matches/${encodeURIComponent(m.id)}/resume.${kind}`;
  // the cover letter as a file to attach (same header as the resume): /api/matches/:id/cover-letter.pdf|docx|txt
  const letterUrl = (m, kind) => `/api/matches/${encodeURIComponent(m.id)}/cover-letter.${kind}`;
  const download = (url) => { const a = Object.assign(document.createElement('a'), { href: url, download: '' }); document.body.append(a); a.click(); a.remove(); };

  function renderTailor(card, m) {
    const box = card.querySelector('.tailor-box');
    if (!(m.ats?.v >= ATS_V)) setTimeout(() => fillAts([m])); // after the box is drawn: its score fills in
    const t = m.tailored;
    const desc = m.description || m.job.snippet || '';
    const short = String(m.description || '').length < 400;
    const list = (a) => (a || []).map((x) => `<li>${esc(x)}</li>`).join('');
    // a resume the rules made because the AI's failed: its first change line says why, shown as a warning
    const miss = m.resume?.aiError;
    const changes = (miss ? m.resume.changes?.slice(1) : m.resume?.changes) || [];
    box.innerHTML = `<div class="tb-head"><h4>Tailor this application</h4><span class="engine ${esc(tailorInfo?.engine || '')}">${esc(engineText(tailorInfo))}</span></div>
      ${short ? `<div class="tb-desc-bar"><button type="button" class="btn small" data-act="load-desc">Load full description</button>
        <span class="meta tb-desc-note" aria-live="polite">Only a short snippet so far.</span></div>` : ''}
      <label class="label">Job description <span class="meta">${short ? '(the letter and resume follow this text: paste the full description if it can\'t be loaded)' : ''}</span>
        <textarea class="tb-desc" rows="6" maxlength="30000" placeholder="Open the job, copy its full description and paste it here…">${esc(desc)}</textarea></label>
      <div class="tags actions-row"><button type="button" class="primary" data-act="do-tailor">${t ? 'Tailor again' : '✨ Tailor'}</button>
        <label class="check tb-resume-opt"><input type="checkbox" class="tb-resume" ${(m.resume || tailorInfo?.settings?.resume !== false) ? 'checked' : ''}> the resume too</label>
        <span class="meta tb-note" aria-live="polite">${m.tailorError ? `Auto bid couldn't tailor this job: ${esc(m.tailorError)}` : ''}</span></div>
      ${t ? `<div class="tb-results">
        <div class="tb-cols">
          ${t.highlights?.length ? `<div><h4>What to highlight</h4><ul class="tb-list">${list(t.highlights)}</ul></div>` : ''}
          <div><h4>Skills</h4>
            <div class="tags">${(t.matchedSkills || []).map((x) => `<span class="pill stack">${esc(x)}</span>`).join('') || '<span class="muted">none of the job\'s skills found in the profile</span>'}</div>
            ${t.missingSkills?.length ? `<p class="meta">Lacks: ${esc(t.missingSkills.join(', '))}</p>` : ''}
            ${t.keywords?.length ? `<p class="meta">Words to use: ${esc(t.keywords.join(', '))}</p>` : ''}
          </div>
        </div>
        <div class="ats-box" data-ats-box="${esc(m.id)}">${atsBox(m)}</div>
        ${t.whyThisJob ? `<h4>Why do you want this job? <button type="button" class="btn small" data-copy="${esc(t.whyThisJob)}">Copy</button></h4><pre>${esc(t.whyThisJob)}</pre>` : ''}
        <h4>Cover letter <span class="meta">edit it if you like, then save</span></h4>
        <textarea class="tb-letter" rows="12" maxlength="6000">${esc(m.packet.coverLetter)}</textarea>
        <div class="tags actions-row">
          <button type="button" class="btn" data-act="save-letter">Save letter</button>
          <button type="button" class="btn" data-act="copy-letter">Copy</button>
          <button type="button" class="btn" data-act="letter-file" data-kind="pdf" title="Saves your edits, then downloads the letter to attach">⤓ PDF</button>
          <button type="button" class="btn" data-act="letter-file" data-kind="docx">⤓ Word</button>
          <span class="meta">Tailored ${esc(when(t.at))} with ${esc(madeBy(t))}</span>
        </div>
      </div>` : ''}
      ${m.resume ? `<div class="tb-resume-out">
        <h4>Tailored resume <span class="meta">${isAi(m.resume) ? `rewritten for this job by ${esc(madeBy(m.resume))}` : miss ? `built-in rules: ${esc(miss.who || 'the AI')} didn't make it` : 'built-in rules'} · ${esc(when(m.resume.at))}</span></h4>
        ${miss ? `<p class="tb-aimiss">⚠ ${esc(m.resume.changes?.[0] || miss.message)}</p>` : ''}
        ${changes.length ? `<ul class="tb-list">${list(changes)}</ul>` : ''}
        <div class="tags actions-row">
          <a class="primary" href="${resumeUrl(m, 'pdf')}" download>⤓ PDF</a>
          <a class="btn" href="${resumeUrl(m, 'docx')}" download>⤓ Word (.docx)</a>
          <a class="btn" href="${resumeUrl(m, 'txt')}" download>⤓ Text</a>
          <span class="meta">Check it, then upload it with your application.</span>
        </div>
        <details><summary>Preview</summary><pre>${esc(m.resume.text)}</pre></details>
      </div>` : ''}`;
    box.hidden = false;
    if (short && !descTried.has(m.id)) { descTried.add(m.id); loadFullDescription(card, m); }
  }

  // The full description: stored, the company's job board (Greenhouse, Lever, …: the link's board, or the same title on
  // the company's board) or Google for Jobs (SerpApi key). LinkedIn, Indeed and ZipRecruiter pages are never
  // read: when nothing is found, the server says to paste it.
  const descTried = new Set();
  async function loadFullDescription(card, m) {
    const note = card.querySelector('.tb-desc-note');
    const btn = card.querySelector('[data-act="load-desc"]');
    if (!note) return;
    if (btn) btn.disabled = true;
    note.textContent = 'Loading the full description…';
    try {
      const r = await api(`/api/matches/${encodeURIComponent(m.id)}/description`, { method: 'POST', body: {} });
      const ta = card.querySelector('.tb-desc');
      if (['board', 'company', 'google'].includes(r.from) || (r.description?.length >= 400 && r.description.length > (m.description || '').length)) {
        if (!ta.value.trim() || ta.value.trim() === String(m.job.snippet || '').trim()) ta.value = r.description;
        matchesById[m.id] = { ...matchesById[m.id], ...(r.match || {}), description: r.description };
        note.textContent = r.via ? `Full description loaded from ${r.via}.` : 'Full description loaded.';
        if (r.match?.job?.companyUrl) note.textContent += ' You can also apply on the company\'s own site (link on the job).';
        btn?.remove();
      } else {
        note.textContent = r.why || 'No longer description found: paste it below.';
      }
    } catch (err) {
      note.textContent = err.message;
    } finally { if (btn) btn.disabled = false; }
  }

  async function doTailor(card, m) {
    const btn = card.querySelector('[data-act="do-tailor"]');
    const note = card.querySelector('.tb-note');
    let description = card.querySelector('.tb-desc').value.trim();
    if (description === String(m.job.snippet || '').trim()) description = ''; // not pasted: the server looks for the full one
    btn.disabled = true;
    note.textContent = aiName() ? `${aiName()} is reading the job and writing the letter (about 10–30 seconds)…` : 'Tailoring…';
    try {
      const resume = card.querySelector('.tb-resume').checked;
      if (resume && aiName()) note.textContent = `${aiName()} is reading the job and writing the letter and the resume (about 20–50 seconds)…`;
      const r = await api(`/api/matches/${encodeURIComponent(m.id)}/tailor`, { method: 'POST', body: { description, resume } });
      matchesById[m.id] = r.match;
      renderTailor(card, r.match);
      if (r.note) card.querySelector('.tb-note').textContent = r.note;
      flash('Tailored: the new cover letter is in the Tailor box and in ⤓ Cover letter.');
    } catch (err) {
      note.textContent = '';
      flash(err.message, true);
    } finally { btn.disabled = false; }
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
      if (act === 'open') {
        // opened: the autofill extension fills this job's application form (the job stays in New)
        api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { opened: true } }).catch(() => {});
      } else if (act === 'tailor') {
        const box = card.querySelector('.tailor-box');
        if (!box.hidden) { box.hidden = true; return; }
        if (!tailorInfo) await loadTailorInfo();
        renderTailor(card, m);
        card.querySelector(m.tailored ? '.tb-letter' : '.tb-desc')?.focus();
      } else if (act === 'do-tailor') {
        await doTailor(card, m);
      } else if (act === 'load-desc') {
        await loadFullDescription(card, m);
      } else if (act === 'save-letter') {
        const r = await api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { coverLetter: card.querySelector('.tb-letter').value } });
        matchesById[m.id] = r.match;
        flash('Cover letter saved.');
      } else if (act === 'copy-letter') {
        await copy(card.querySelector('.tb-letter').value);
      } else if (act === 'letter-file') {
        const text = card.querySelector('.tb-letter').value;
        if (text.trim() && text !== m.packet?.coverLetter) {
          const r = await api(`/api/matches/${encodeURIComponent(m.id)}`, { method: 'PATCH', body: { coverLetter: text } });
          matchesById[m.id] = r.match;
        }
        download(letterUrl(m, el.dataset.kind === 'docx' ? 'docx' : 'pdf'));
      } else if (act === 'skip') {
        await setStatus(m.id, 'skipped');
      } else if (act === 'find-link') {
        el.disabled = true;
        el.textContent = '🔎 Looking…';
        const r = await api(`/api/matches/${encodeURIComponent(m.id)}/company-link`, { method: 'POST', body: {} });
        const c = r.companyLink;
        flash(c?.state === 'found' ? `Company link found (${LINK_VIA[c.via] || c.via}).` : `No company link found${c?.why ? `: ${c.why}` : '.'}`, c?.state !== 'found', 7000);
        reload();
      }
    } catch (err) { flash(err.message, true); }
  });
  $('queueList').addEventListener('click', (e) => {
    const b = e.target.closest('[data-copy]');
    if (b) copy(b.dataset.copy);
    if (e.target.closest('[data-act="clear-filters"]')) clearFilters();
  });

  // "Search now": pick the Apify actors first (when an Apify token is set), then run
  const sp = { list: [], perActor: 100 };
  const SP_APPLY = { yes: 'gives the apply link', page: 'apply link looked up from the job page', search: 'company link searched for afterwards', no: 'no apply link' };
  const SP_SITE = { linkedin: 'LinkedIn', indeed: 'Indeed', glassdoor: 'Glassdoor' };
  // two groups: LinkedIn, and everything outside LinkedIn (Indeed, Glassdoor…)
  const spGroup = (a) => (a.site === 'linkedin' ? 'linkedin' : 'outside');
  const spBoxes = () => [...document.querySelectorAll('#spList input[data-actor]')];
  const spPicked = () => spBoxes().filter((x) => x.checked).map((x) => x.value);
  function spRender() {
    const picked = spPicked();
    // group boxes (all / some / none) and "Where to look"
    const on = { linkedin: 0, outside: 0 };
    const all = { linkedin: 0, outside: 0 };
    for (const a of sp.list) { all[spGroup(a)]++; if (picked.includes(a.key)) on[spGroup(a)]++; }
    document.querySelectorAll('#spList input[data-group]').forEach((g) => {
      const k = g.dataset.group;
      g.checked = all[k] > 0 && on[k] === all[k];
      g.indeterminate = on[k] > 0 && on[k] < all[k];
    });
    const where = on.linkedin && on.outside ? 'all' : on.linkedin ? 'linkedin' : on.outside ? 'outside' : '';
    document.querySelectorAll('#spWhere [data-where]').forEach((b) => {
      const me = b.dataset.where === where;
      b.classList.toggle('on', me);
      b.setAttribute('aria-pressed', String(me));
      b.hidden = b.dataset.where !== 'all' && !all[b.dataset.where === 'linkedin' ? 'linkedin' : 'outside'];
    });
    $('spWhere').closest('.sp-where').hidden = !all.linkedin || !all.outside;
    const cost = sp.list.filter((a) => picked.includes(a.key)).reduce((n, a) => n + (a.price * sp.perActor) / 1000, 0);
    $('spCost').textContent = picked.length
      ? `${plural(picked.length, 'actor')}, up to ${sp.perActor} jobs each: at most about $${cost < 0.01 ? cost.toFixed(3) : cost.toFixed(2)} of Apify credit.`
      : 'No actor picked: this search runs without Apify.';
  }
  $('runNow').onclick = async () => {
    let info = null;
    try { info = await api(`/api/me/apify-actors?profile=${encodeURIComponent(queueProfile.id)}`); } catch { /* search without the picker */ }
    if (!info?.token || !info.actors?.length) return runSearch(null);
    sp.list = info.actors;
    sp.perActor = info.perActor || 100;
    const picked = Array.isArray(info.picked) ? info.picked : info.actors.map((a) => a.key);
    const row = (a) => `<label class="sp-row">
        <input type="checkbox" data-actor value="${esc(a.key)}" ${picked.includes(a.key) ? 'checked' : ''}>
        <span class="sp-name">${esc(a.label)}</span>
        <span class="pill sp-${a.site === 'linkedin' ? 'li' : esc(a.site)}">${esc(SP_SITE[a.site] || a.site)}</span>
        <span class="meta sp-price">$${Number(a.price).toFixed(2)} / 1,000 jobs</span>
        <span class="meta sp-apply">${a.apply === 'yes' ? '🔗 ' : ''}${esc(SP_APPLY[a.apply] || '')}</span>
      </label>`;
    const groups = [['linkedin', 'LinkedIn'], ['outside', 'Outside LinkedIn']].map(([k, title]) => {
      const list = info.actors.filter((a) => spGroup(a) === k);
      if (!list.length) return '';
      const where = k === 'outside' ? [...new Set(list.map((a) => SP_SITE[a.site] || a.site))].join(', ') : '';
      return `<fieldset class="sp-group">
        <legend><label class="sp-group-head"><input type="checkbox" data-group="${k}"> ${esc(title)}</label>
          <span class="meta">${where ? `${esc(where)} · ` : ''}${plural(list.length, 'actor')}</span></legend>
        ${list.map(row).join('')}
      </fieldset>`;
    });
    $('spList').innerHTML = groups.join('');
    spRender();
    $('searchPick').showModal();
  };
  const spSet = (fn) => { spBoxes().forEach((x) => { x.checked = fn(sp.list.find((a) => a.key === x.value) || {}); }); spRender(); };
  $('spList').addEventListener('change', (e) => {
    const g = e.target.closest('input[data-group]');
    if (!g) return spRender();
    // a group box ticks / unticks the whole group, the other group stays as it is
    const want = g.checked;
    spBoxes().forEach((x) => { const a = sp.list.find((y) => y.key === x.value); if (a && spGroup(a) === g.dataset.group) x.checked = want; });
    spRender();
  });
  $('spWhere').addEventListener('click', (e) => {
    const b = e.target.closest('[data-where]');
    if (!b) return;
    const w = b.dataset.where;
    // keep the pick inside a group when there is one (e.g. only the actors with apply links), else the whole group
    const keep = new Set(spPicked());
    const inGroup = (g) => sp.list.filter((a) => spGroup(a) === g);
    const pickOf = (g) => { const had = inGroup(g).filter((a) => keep.has(a.key)); return new Set((had.length ? had : inGroup(g)).map((a) => a.key)); };
    const want = new Set([...(w !== 'outside' ? pickOf('linkedin') : []), ...(w !== 'linkedin' ? pickOf('outside') : [])]);
    spSet((a) => want.has(a.key));
  });
  $('spNone').onclick = () => spSet(() => false);
  $('spLinks').onclick = () => spSet((a) => a.apply === 'yes');
  $('spCancel').onclick = () => $('searchPick').close();
  $('spGo').onclick = () => { const actors = spPicked(); $('searchPick').close(); runSearch(actors); };

  async function runSearch(actors) {
    $('runNow').disabled = true;
    flash(`Deep search: job boards, then Google for every skill on ZipRecruiter, Indeed, LinkedIn and career sites${actors?.length ? ` + ${plural(actors.length, 'Apify actor')}` : ''}… this can take up to a minute.`, false, 0);
    try {
      const { run } = await api(`/api/profiles/${encodeURIComponent(queueProfile.id)}/run`, { method: 'POST', body: actors ? { actors } : {} });
      const web = run.sources?.find((x) => x.source === 'websearch');
      const webText = !web ? ''
        : web.ok ? ` Google search: ${web.count} job pages${web.note ? ` (${web.note})` : ''}.`
          : web.pending ? ' Google search (Apify runs take 1–3 minutes) is still loading: its jobs come with the next "Search now" or run.'
            : /API key/.test(web.skipped || '') ? ' Google search is off: add an Apify token (Settings → Gmail & account → Job search), or set APIFY_TOKEN, BRAVE_API_KEY or SERPAPI_KEY on the server.'
              : web.error ? ` Google search failed: ${web.error}` : '';
      const pending = (run.sources || []).filter((x) => x.pending && x.source !== 'websearch').map((x) => x.source);
      const sites = Object.entries(run.byPlatform || {}).sort((a, b) => b[1] - a[1]).slice(0, 6)
        .map(([k, n]) => `${PLATFORM[k] || k} ${n}`).join(', ');
      flash(`Found ${run.found} matching jobs${sites ? ` (${sites})` : ''}, ${run.added} new in the queue${run.skippedApplied ? ` (${run.skippedApplied} you applied to before left out)` : ''}.${webText}`
        + (pending.length ? ` Still loading: ${pending.join(', ')} (next run picks them up).` : ''), false, 20000);
      queueStatus = 'new';
      counts();
      await showQueue(queueProfile.id);
    } catch (err) { flash(err.message, true); } finally { $('runNow').disabled = false; }
  }

  // ---------------------------------------------------------------- pipeline board (track applications)
  const COLUMNS = [
    { key: 'applied', label: 'Applied', color: '#a78bfa' },
    { key: 'interview', label: 'Interview', color: '#facc15' },
    { key: 'offer', label: 'Offer', color: '#22c55e' },
    { key: 'rejected', label: 'Closed', color: '#94a3b8' },
  ];
  let boardItems = {};
  async function showBoard() {
    header('Track applications', 'Step 3: every application from Applied to Offer, across your profiles', [['Workflow'], ['3 · Track applications']]);
    const { profiles } = await api('/api/profiles');
    const sel = $('boardProfile');
    const keep = sel.value;
    sel.innerHTML = '<option value="">All profiles</option>' + profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    sel.value = profiles.some((p) => p.id === keep) ? keep : '';
    const shown = sel.value ? profiles.filter((p) => p.id === sel.value) : profiles;
    const lists = await Promise.all(shown.map((p) =>
      api(`/api/profiles/${encodeURIComponent(p.id)}/matches?status=${COLUMNS.map((c) => c.key).join(',')}&limit=500${$('boardPosted').value ? `&posted=${encodeURIComponent($('boardPosted').value)}` : ''}`)
        .then((r) => r.matches.map((m) => ({ ...m, profileLabel: p.label })))));
    const all = lists.flat().sort((a, b) => (b.updatedAt || b.createdAt).localeCompare(a.updatedAt || a.createdAt));
    boardItems = Object.fromEntries(all.map((m) => [m.id, m]));
    renderReplies(await api(`/api/gmail/replies${sel.value ? `?profileId=${encodeURIComponent(sel.value)}` : ''}`).catch(() => null), all);
    $('board').innerHTML = COLUMNS.map((col) => {
      const items = all.filter((m) => m.status === col.key);
      return `<div class="col" data-status="${col.key}">
        <div class="col-head"><span><i style="background:${col.color}"></i>${col.label}</span><span class="c-count">${items.length}</span></div>
        ${items.map((m) => `<div class="card" draggable="true" data-id="${esc(m.id)}">
            <a class="c-title" href="${esc(safeUrl(m.job.url))}" target="_blank" rel="noopener noreferrer">${esc(m.job.title)}</a>
            <div class="c-meta co-line">${avatar(m.job.company, m.job, 'xs')}${esc(m.job.company || '')}${m.job.location ? ` · ${esc(m.job.location)}` : ''}</div>
            <div class="c-meta">${esc(PLATFORM[m.job.platform] || m.job.platform || m.job.source || '')}${shown.length > 1 ? ` · ${esc(m.profileLabel)}` : ''}${m.appliedAt ? ` · applied ${esc(day(m.appliedAt))}` : ''}</div>
            ${m.job.postedAt ? `<div class="c-meta" title="Posted ${esc(day(m.job.postedAt))}">posted ${esc(ago(m.job.postedAt))}</div>` : ''}
            ${m.lastReply ? `<div class="c-reply" title="${esc(m.replies?.[0]?.subject || '')}">${kindChip(m.lastReply.kind, m.replies?.[0]?.verified !== false)} ${esc(day(m.lastReply.at))}${m.lastReply.when && m.lastReply.kind !== 'rejected' ? ` · ${esc(new Date(m.lastReply.when).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }))}` : ''} ${m.lastReply.kind === 'rejected' ? '' : replyLink({ ...m.replies?.[0], ...m.lastReply, link: m.lastReply.link || (m.replies || []).find((x) => x.links?.length)?.links[0] })}</div>` : ''}
            <div class="c-foot">
              ${m.job.fit != null ? `<span class="fit ${m.job.fit >= 70 ? 'hi' : m.job.fit >= 40 ? 'mid' : 'lo'}">${m.job.fit}%</span>` : '<span></span>'}
              <select data-board-status aria-label="Status">${Object.entries(STATUS_LABEL).map(([v, l]) => `<option value="${v}" ${v === m.status ? 'selected' : ''}>${l}</option>`).join('')}</select>
            </div>
          </div>`).join('') || `<div class="c-empty">Drop a card here</div>`}
      </div>`;
    }).join('');
  }
  $('boardProfile').addEventListener('change', () => showBoard().catch((e) => flash(e.message, true)));
  $('boardPosted').addEventListener('change', () => showBoard().catch((e) => flash(e.message, true)));

  // Replies to applications, read from Gmail (src/gmail-replies.js): numbers, the latest replies (each on its job;
  // "Not this job" undoes a wrong match) and the ones no job was found for (pick the job, or dismiss).
  const REPLY_KIND = {
    offer: ['Offer', '#16a34a'], rejected: ['Not selected', '#64748b'], interview: ['Interview', '#7c3aed'],
    assessment: ['Assessment', '#0891b2'], received: ['Received', '#2563eb'], viewed: ['Viewed', '#3b82f6'], other: ['Email', '#94a3b8'],
  };
  const kindChip = (kind, verified = true) => {
    const [label, color] = REPLY_KIND[kind] || REPLY_KIND.other;
    return `<span class="rk${verified ? '' : ' unverified'}" style="background:${color}" title="${verified ? '' : 'Sender not verified by Gmail: the status was not changed'}">📩 ${label}</span>`;
  };
  function renderReplies(r, all) {
    const box = $('replies');
    const stats = r?.stats;
    $('trackStats').innerHTML = stats ? [
      ['Applied', stats.applied, 'applications sent'],
      ['Response rate', stats.responseRate == null ? '–' : `${stats.responseRate}%`, `${stats.responded} ${stats.responded === 1 ? 'company' : 'companies'} answered`],
      ['Interviews', stats.interviews, 'interview or later'],
      ['Offers', stats.offers, plural(stats.rejected, 'rejection')],
    ].map(([label, value, foot]) => `<div class="kpi"><div class="k-label">${label}</div><div class="k-value">${value}</div><div class="k-foot">${esc(foot)}</div></div>`).join('') : '';
    if (!r?.connected || !r.trackReplies) {
      box.innerHTML = `<h3>📩 Replies</h3><p class="hint" style="margin-bottom:0">${r?.connected
        ? 'Reply tracking is off. Turn it on in <a href="#account/gmail">Settings → Gmail &amp; account</a>'
        : '<a href="#account/gmail">Connect Gmail</a> (Settings → Gmail &amp; account)'} and replies to your applications —
        "application received", interview invitations, assessments, offers, rejections — move these cards by themselves.</p>`;
      return;
    }
    const options = (reply) => {
      const said = `${reply.from} ${reply.subject} ${reply.snippet}`.toLowerCase();
      const ranked = [...all].sort((a, b) => Number(said.includes(String(b.job.company || '').toLowerCase()) && Boolean(b.job.company))
        - Number(said.includes(String(a.job.company || '').toLowerCase()) && Boolean(a.job.company)));
      return '<option value="">Which job is it about?</option>' + ranked.slice(0, 200)
        .map((m) => `<option value="${esc(m.id)}">${esc(m.job.company || '?')} — ${esc(m.job.title)}</option>`).join('');
    };
    const row = (x, actions) => `<li class="r-item" data-reply="${esc(x.id)}"${x.matchId ? ` data-match="${esc(x.matchId)}"` : ''}>
        ${kindChip(x.kind, x.verified)}
        <div style="min-width:0"><div class="r-subj">${esc(x.subject || '(no subject)')}</div>
          <div class="r-sub">${esc(x.from)} · ${esc(when(x.at))}${x.job ? ` · <b>${esc(x.job.company || '')}</b> ${esc(x.job.title)}${x.statusBy ? ` → ${esc(STATUS_LABEL[x.status] || x.status)}` : ''}` : ''}${x.snippet ? ` · ${esc(x.snippet)}` : ''}</div></div>
        <div class="r-act">${actions}</div></li>`;
    const unmatched = r.unmatched || [];
    const recent = r.recent.filter((x) => x.kind !== 'other' || x.verified).slice(0, 8);
    box.innerHTML = `<h3><span>📩 Replies</span><span class="meta">${r.lastSyncAt ? `Gmail checked ${esc(when(r.lastSyncAt))}` : 'Gmail not checked yet'}
        · <a href="#account/gmail">settings</a></span></h3>
      ${unmatched.length ? `<h4>Not matched to a job (${unmatched.length})</h4><ul class="r-list">${unmatched.slice(0, 10).map((x) => row(x,
        `<select data-reply-job aria-label="Job">${options(x)}</select><button type="button" class="btn" data-reply-link>Link</button><button type="button" class="btn" data-reply-dismiss title="Not about a job of mine">Dismiss</button>`)).join('')}</ul>` : ''}
      <h4>Latest</h4>
      ${recent.length ? `<ul class="r-list">${recent.map((x) => row(x, `<button type="button" class="linkish" data-reply-unlink title="This email is about another job">Not this job</button>`)).join('')}</ul>`
        : '<p class="hint" style="margin-bottom:0">No replies yet. Gmail is checked every few hours, or click Import now in Settings → Gmail &amp; account.</p>'}`;
  }
  $('replies').addEventListener('click', async (e) => {
    const li = e.target.closest('.r-item');
    if (!li) return;
    const id = encodeURIComponent(li.dataset.reply);
    try {
      if (e.target.matches('[data-reply-link]')) {
        const matchId = li.querySelector('[data-reply-job]').value;
        if (!matchId) return flash('Pick the job this email is about.', true);
        const { match } = await api(`/api/gmail/replies/${id}/link`, { method: 'POST', body: { matchId } });
        flash(`Linked to "${match.job.title}"${match.status !== boardItems[matchId]?.status ? ` · moved to ${STATUS_LABEL[match.status]}` : ''}.`);
      } else if (e.target.matches('[data-reply-dismiss]')) {
        await api(`/api/gmail/replies/${id}`, { method: 'DELETE' });
      } else if (e.target.matches('[data-reply-unlink]')) {
        await api(`/api/matches/${encodeURIComponent(li.dataset.match)}/replies/${id}/unlink`, { method: 'POST', body: {} });
        flash('Taken off that job: pick the right one under "Not matched to a job".');
      } else return;
      counts();
      await showBoard();
    } catch (err) { flash(err.message, true); }
  });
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
  // ---------------------------------------------------------------- JobLink Shared (Settings)
  // Overview alert: links shared since the last visit that fit one of the profiles
  async function showSharedAlert() {
    const box = $('sharedAlert');
    try {
      const s = await api('/api/shared/summary');
      box.hidden = !s.fresh;
      if (!s.fresh) return;
      box.className = 'shared-alert';
      box.innerHTML = `<span aria-hidden="true">🔗</span><div class="grow"><b>${plural(s.fresh, 'new shared job link')}</b> since your last visit${s.settings.use ? `: ${s.fitting} fit your profiles` : ''}. Members' paid searches found them: adding them costs you no credits.</div><a class="btn" href="#shared">See them</a>`;
    } catch { box.hidden = true; }
  }
  const sh = { page: 1, items: [], profiles: [], timer: 0 };
  const salaryText = (j) => j.salaryText || (j.salaryMin || j.salaryMax ? `$${Math.round((j.salaryMin || j.salaryMax) / 1000)}k${j.salaryMax && j.salaryMin ? `–${Math.round(j.salaryMax / 1000)}k` : ''}` : '');
  async function showShared() {
    const { profiles } = await api('/api/profiles');
    sh.profiles = profiles.filter((p) => p.userId === me.id || me.role !== 'admin');
    const opts = sh.profiles.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    $('shProfile').innerHTML = opts || '<option value="">No profile yet</option>';
    $('xImportProfile').innerHTML = opts || '<option value="">No profile yet</option>';
    $('xExportProfile').innerHTML = `<option value="">All my profiles</option>${opts}`;
    $('shClear').hidden = me.role !== 'admin';
    const own = sh.profiles.filter((p) => p.userId === me.id);
    const ownOpts = own.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    $('slProfile').innerHTML = `<option value="">All my profiles</option>${ownOpts}`;
    $('syProfile').innerHTML = ownOpts || '<option value="">Create a profile first</option>';
    $('slMade').hidden = true;
    loadShareLinks().catch(() => {});
    sh.page = 1;
    await loadShared();
    api('/api/shared/seen', { method: 'POST', body: {} }).then(counts).catch(() => {});
  }
  async function loadShared() {
    const q = new URLSearchParams({ page: String(sh.page), perPage: '50', q: $('shQ').value.trim() });
    const f = $('shFilter').value;
    if (f === 'fit') q.set('fit', '1');
    if (f === 'new') q.set('new', '1');
    const d = await api(`/api/shared?${q}`);
    $('shShare').checked = d.settings.share; $('shUse').checked = d.settings.use; $('shSave').checked = d.settings.saveCredits;
    $('shSave').disabled = !d.settings.use;
    document.querySelectorAll('[data-shdays]').forEach((e) => { e.textContent = d.days; });
    sh.items = d.items;
    $('shCount').textContent = `${d.matched} of ${plural(d.total, 'shared link')}`;
    $('shAll').checked = false;
    $('shList').innerHTML = d.items.length ? d.items.map((x) => {
      const j = x.job;
      return `<tr data-id="${esc(x.id)}" class="${x.have ? 'have' : ''}">
        <td><input type="checkbox" data-pick ${x.have ? 'disabled title="Already in your links"' : ''} aria-label="Select ${esc(j.title)}"></td>
        <td><div class="t">${esc(j.title)}${x.isNew ? '<span class="sh-tag">new</span>' : ''}${x.have ? '<span class="sh-tag have">yours</span>' : x.fits ? '<span class="sh-tag">fits</span>' : ''}</div><div class="c">${esc(j.company || '')}</div></td>
        <td><div>${esc(j.location || '')}</div><div class="c">${esc(j.workType || '')}</div></td>
        <td>${esc(salaryText(j))}</td>
        <td><a href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">${esc(j.platform || 'open')} ↗</a>${j.companyUrl ? `<div class="c"><a href="${esc(j.companyUrl)}" target="_blank" rel="noopener noreferrer">company form ↗</a></div>` : ''}</td>
        <td class="c">${esc(since(x.sharedAt))}${x.seen > 1 ? `<div>found ${x.seen}×</div>` : ''}</td></tr>`;
    }).join('') : `<tr><td colspan="6" class="meta">${$('shFilter').value === 'fit' ? 'No shared links fit your profiles yet. Try "All shared links".' : 'No shared links yet: they appear as members search with paid job APIs.'}</td></tr>`;
    $('shPager').innerHTML = d.pages > 1 ? `<button type="button" class="btn" data-shpage="${d.page - 1}" ${d.page <= 1 ? 'disabled' : ''}>← Newer</button><span>Page ${d.page} of ${d.pages}</span><button type="button" class="btn" data-shpage="${d.page + 1}" ${d.page >= d.pages ? 'disabled' : ''}>Older →</button>` : '';
    $('shPager').hidden = d.pages <= 1;
    shPicked();
  }
  const shSelected = () => [...document.querySelectorAll('#shList [data-pick]:checked')].map((b) => b.closest('tr').dataset.id);
  function shPicked() {
    const n = shSelected().length;
    $('shAdd').disabled = !n || !$('shProfile').value;
    $('shAdd').textContent = n ? `Add ${n} to my queue` : 'Add to my queue';
  }
  $('shList').addEventListener('change', shPicked);
  $('shAll').onchange = () => { document.querySelectorAll('#shList [data-pick]:not(:disabled)').forEach((b) => { b.checked = $('shAll').checked; }); shPicked(); };
  $('shQ').addEventListener('input', () => { clearTimeout(sh.timer); sh.timer = setTimeout(() => { sh.page = 1; loadShared().catch((e) => flash(e.message, true)); }, 300); });
  $('shFilter').onchange = () => { sh.page = 1; loadShared().catch((e) => flash(e.message, true)); };
  $('shPager').addEventListener('click', (e) => { const b = e.target.closest('[data-shpage]'); if (!b) return; sh.page = Number(b.dataset.shpage); loadShared().catch((err) => flash(err.message, true)); });
  for (const [id, key] of [['shShare', 'share'], ['shUse', 'use'], ['shSave', 'saveCredits']]) {
    $(id).onchange = async () => {
      try {
        const r = await api('/api/me/shared', { method: 'PUT', body: { [key]: $(id).checked } });
        $('shSave').disabled = !r.settings.use;
        flash('Saved.', false, 2500);
      } catch (e) { flash(e.message, true); $(id).checked = !$(id).checked; }
    };
  }
  $('shAdd').onclick = async () => {
    const ids = shSelected();
    const pid = $('shProfile').value;
    if (!ids.length || !pid) return;
    $('shAdd').disabled = true;
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(pid)}/import`, { method: 'POST', body: { sharedIds: ids } });
      flash(`Added ${plural(r.added, 'job')} to the queue${r.duplicates ? ` · ${r.duplicates} already in your links` : ''}${r.blocked ? ` · ${r.blocked} on sites you blocked` : ''}.`, false, 8000);
      counts();
      await loadShared();
    } catch (e) { flash(e.message, true); shPicked(); }
  };
  $('shClear').onclick = async () => {
    if (!confirm('Remove every shared job link for all members? Their own queues are not touched.')) return;
    try { const r = await api('/api/shared', { method: 'DELETE' }); flash(`Removed ${plural(r.removed, 'shared link')}.`); await loadShared(); } catch (e) { flash(e.message, true); }
  };
  // share links: a web link to my job links for other members
  const shareUrl = (token) => `${location.origin}/app.html#share/${token}`;
  async function loadShareLinks() {
    const { shares, following } = await api('/api/shares');
    $('slTable').hidden = !shares.length;
    $('slList').innerHTML = shares.map((s) => `<tr class="${s.active ? '' : 'off'}" data-sl="${esc(s.id)}" data-token="${esc(s.token)}">
      <td><b>${esc(s.scope)}</b>${s.found ? ` <span class="sh-tag">${esc(s.found)}</span>` : ''}<div class="c meta">made ${esc(since(s.createdAt))}</div></td>
      <td class="num">${s.count}</td><td class="num">${s.views}</td><td class="num">${s.followers}</td><td class="num">${s.adds}</td>
      <td>${s.active ? '<button type="button" class="btn" data-slcopy>Copy link</button> <button type="button" class="btn danger" data-sloff>Turn off</button>' : 'off'}</td></tr>`).join('');
    $('syHead').hidden = $('syTable').hidden = !following.length;
    $('syList').innerHTML = following.map((f) => `<tr class="${f.active ? '' : 'off'}" data-token="${esc(f.token)}">
      <td>${f.active ? `<a href="#share/${esc(f.token)}"><b>${esc(f.title)}</b></a>${f.found ? ` <span class="sh-tag">${esc(f.found)}</span>` : ''}<div class="c meta">from ${esc(f.from)}</div>` : '<b>Turned off by its owner</b>'}</td>
      <td class="num">${f.count}</td><td class="num">${f.fresh ? `<b>${f.fresh}</b>` : 0}</td>
      <td>${esc(f.profile || 'profile gone')}</td>
      <td>${f.lastSyncAt ? `${esc(since(f.lastSyncAt))}<div class="c meta">+${f.lastAdded}</div>` : ''}</td>
      <td>${f.active ? '<button type="button" class="btn" data-synow>Sync now</button> ' : ''}<button type="button" class="btn danger" data-systop>Stop</button></td></tr>`).join('');
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); flash('Link copied: paste it to the people you want to share with.', false, 5000); } catch { flash('Copy it from the box: your browser didn\'t allow copying.', true); }
  }
  // found time line: rolling "last n days" or between two days (in this browser's time zone)
  const todayIso = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
  $('slFound').onchange = () => {
    const range = $('slFound').value === 'range';
    $('slRange').hidden = !range;
    if (range) {
      $('slFrom').max = $('slTo').max = todayIso();
      if (!$('slFrom').value && !$('slTo').value) { const d = new Date(Date.now() - 6 * 86400_000); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); $('slFrom').value = d.toISOString().slice(0, 10); $('slTo').value = todayIso(); }
    }
  };
  const foundBody = () => {
    const v = $('slFound').value;
    if (v === 'range') return { foundFrom: $('slFrom').value, foundTo: $('slTo').value, offset: -new Date().getTimezoneOffset() };
    return v ? { foundDays: Number(v) } : {};
  };
  $('slCreate').onclick = async () => {
    if ($('slFound').value === 'range' && !$('slFrom').value && !$('slTo').value) return flash('Pick at least one date, or another "Found" choice.', true);
    $('slCreate').disabled = true;
    try {
      const { share } = await api('/api/shares', { method: 'POST', body: { profileId: $('slProfile').value, ...foundBody() } });
      $('slUrl').value = shareUrl(share.token);
      $('slMade').hidden = false;
      $('slNative').hidden = !navigator.share;
      $('slUrl').select();
      flash(`Your link to ${share.scope.toLowerCase() === 'all my profiles' ? 'all your profiles' : share.scope}${share.found ? `, jobs ${share.found}` : ''} (${plural(share.count, 'job')} now): copy it and send it.`, false, 6000);
      await loadShareLinks();
    } catch (e) { flash(e.message, true); } finally { $('slCreate').disabled = false; }
  };
  $('slCopy').onclick = () => copyText($('slUrl').value);
  $('slNative').onclick = () => navigator.share?.({ title: 'Job links', url: $('slUrl').value }).catch(() => {});
  $('slList').addEventListener('click', async (e) => {
    const row = e.target.closest('tr[data-sl]');
    if (!row) return;
    if (e.target.closest('[data-slcopy]')) copyText(shareUrl(row.dataset.token));
    if (e.target.closest('[data-sloff]')) {
      if (!confirm('Turn this share link off? It stops working and stops syncing for everyone. Jobs they already added stay theirs.')) return;
      try { await api(`/api/shares/${encodeURIComponent(row.dataset.sl)}`, { method: 'DELETE' }); $('slMade').hidden = true; await loadShareLinks(); } catch (err) { flash(err.message, true); }
    }
  });
  const syncedText = (r) => `${plural(r.added || 0, 'new job')} added${r.duplicates ? ` · ${r.duplicates} already yours` : ''}${r.blocked ? ` · ${r.blocked} on sites you blocked` : ''}`;
  async function startSync(link, profileId, btn) {
    if (!link) return flash('Paste a share link first.', true);
    if (!profileId) return flash('Create a profile first: synced jobs go into its queue.', true);
    btn.disabled = true;
    try {
      const r = await api('/api/shares/sync', { method: 'POST', body: { link, profileId } });
      flash(`Syncing: ${syncedText(r)}. New jobs from this link will keep coming in.`, false, 8000);
      counts();
      return r;
    } catch (e) { flash(e.message, true); } finally { btn.disabled = false; }
  }
  $('syGo').onclick = async () => {
    if (await startSync($('syLink').value.trim(), $('syProfile').value, $('syGo'))) { $('syLink').value = ''; await loadShareLinks(); }
  };
  $('syLink').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('syGo').click(); });
  async function syncNow(body, btn) {
    btn.disabled = true;
    try {
      const r = await api('/api/shares/sync', { method: 'POST', body });
      const err = r.results.find((x) => x.error);
      flash(err && !r.added ? err.error : `Synced: ${plural(r.added, 'new job')} added.`, Boolean(err && !r.added), 6000);
      counts();
      await loadShareLinks();
    } catch (e) { flash(e.message, true); } finally { btn.disabled = false; }
  }
  $('syAll').onclick = () => syncNow({ all: true }, $('syAll'));
  $('syList').addEventListener('click', async (e) => {
    const row = e.target.closest('tr[data-token]');
    if (!row) return;
    const b = e.target.closest('button');
    if (e.target.closest('[data-synow]')) syncNow({ token: row.dataset.token }, b);
    if (e.target.closest('[data-systop]')) {
      if (!confirm('Stop syncing this link? Jobs it already added stay in your queue.')) return;
      try { await api(`/api/shares/sync?token=${encodeURIComponent(row.dataset.token)}`, { method: 'DELETE' }); await loadShareLinks(); } catch (err) { flash(err.message, true); }
    }
  });
  // opening a share link (#share/<token>)
  const sv = { token: '', links: [], following: null };
  async function showShareView(token) {
    sv.token = token || '';
    $('svMsg').textContent = '';
    let d;
    try { d = await api(`/api/shares/view/${encodeURIComponent(sv.token)}`); } catch (e) {
      header('Shared job links', e.message, [['JobLink Shared', '#shared']]);
      $('svFrom').textContent = ''; $('svList').innerHTML = ''; $('svSyncBar').hidden = true;
      return;
    }
    sv.links = d.links;
    sv.following = d.following;
    const fresh = d.links.filter((j) => !j.have).length;
    header(d.title, `${d.mine ? 'Your share link' : `Shared by ${d.from}`} · ${plural(d.links.length, 'job')}${d.found ? ` ${d.found}` : ''}${d.mine ? '' : ` · ${fresh} new for you`}`, [['JobLink Shared', '#shared']]);
    const { profiles } = await api('/api/profiles');
    const own = profiles.filter((p) => p.userId === me.id);
    $('svProfile').innerHTML = own.length ? own.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('') : '<option value="">Create a profile first</option>';
    if (d.following && own.some((p) => p.id === d.following.profileId)) $('svProfile').value = d.following.profileId;
    $('svSyncBar').hidden = d.mine;
    $('svSync').textContent = d.following ? '🔄 Sync now' : `🔄 Sync ${fresh ? `${fresh} new ` : ''}and keep syncing`;
    const into = d.following ? own.find((p) => p.id === d.following.profileId)?.label : '';
    $('svFrom').textContent = d.mine ? `This is your own share link: this is what the people you send it to see. It always shows your current jobs${d.found ? ` ${d.found}` : ''}.`
      : d.following ? `You sync this link into ${into || 'a profile'}: new jobs from it come into that queue by themselves. Jobs you already have are marked "yours".`
        : 'Sync it to get every job you don\'t have yet into a profile\'s queue, and the ones added later too. Or tick a few and add just those. Jobs you already have are marked "yours".';
    $('svAll').checked = false;
    $('svList').innerHTML = d.links.map((j) => `<tr data-i="${j.i}" class="${j.have ? 'have' : ''}">
      <td><input type="checkbox" data-pick ${j.have ? 'disabled title="Already in your links"' : ''} aria-label="Select ${esc(j.title)}"></td>
      <td><div class="t">${esc(j.title)}${j.have ? '<span class="sh-tag have">yours</span>' : ''}</div><div class="c">${esc(j.company || '')}</div></td>
      <td><div>${esc(j.location || '')}</div><div class="c">${esc(j.workType || '')}</div></td>
      <td>${esc(salaryText(j))}</td>
      <td class="c">${j.foundAt ? `<span title="${esc(new Date(j.foundAt).toLocaleString())}">${esc(since(j.foundAt))}</span>` : ''}</td>
      <td><a href="${esc(j.url)}" target="_blank" rel="noopener noreferrer">${esc(j.platform || 'open')} ↗</a>${j.companyUrl ? `<div class="c"><a href="${esc(j.companyUrl)}" target="_blank" rel="noopener noreferrer">company form ↗</a></div>` : ''}</td></tr>`).join('');
    svPicked();
  }
  $('svSync').onclick = async () => {
    if (await startSync(sv.token, $('svProfile').value, $('svSync'))) await showShareView(sv.token);
  };
  const svSelected = () => [...document.querySelectorAll('#svList [data-pick]:checked')].map((b) => Number(b.closest('tr').dataset.i));
  function svPicked() {
    const n = svSelected().length;
    $('svAdd').disabled = !n || !$('svProfile').value;
    $('svAdd').textContent = n ? `Add ${n} selected once` : 'Add selected once';
  }
  $('svList').addEventListener('change', svPicked);
  $('svAll').onchange = () => { document.querySelectorAll('#svList [data-pick]:not(:disabled)').forEach((b) => { b.checked = $('svAll').checked; }); svPicked(); };
  $('svAdd').onclick = async () => {
    const items = svSelected();
    if (!items.length || !$('svProfile').value) return;
    $('svAdd').disabled = true;
    try {
      const r = await api(`/api/shares/view/${encodeURIComponent(sv.token)}/import`, { method: 'POST', body: { profileId: $('svProfile').value, items } });
      flash(`${syncedText(r)}.`, false, 8000);
      counts();
      await showShareView(sv.token);
    } catch (e) { flash(e.message, true); svPicked(); }
  };

  // export / import
  const exportStates = () => [...document.querySelectorAll('.x-status input:checked')].map((b) => b.value);
  const exportUrl = (kind) => {
    const q = new URLSearchParams();
    if ($('xExportProfile').value) q.set('profile', $('xExportProfile').value);
    q.set('status', exportStates().join(','));
    return `/api/me/links.${kind}?${q}`;
  };
  const doExport = (kind) => {
    if (!exportStates().length) { $('xMsg').textContent = 'Tick at least one job state to export.'; return; }
    $('xMsg').textContent = '';
    download(exportUrl(kind));
  };
  $('xJson').onclick = () => doExport('json');
  $('xCsv').onclick = () => doExport('csv');
  $('xFile').onchange = async () => {
    const file = $('xFile').files[0];
    $('xFile').value = '';
    const pid = $('xImportProfile').value;
    if (!file) return;
    if (!pid) { $('xMsg').textContent = 'Create a profile first: imported jobs go into a profile\'s queue.'; return; }
    if (file.size > 2_500_000) { $('xMsg').textContent = 'That file is too big (2.5 MB at most): split it.'; return; }
    $('xMsg').textContent = `Importing ${file.name}…`;
    try {
      const r = await api(`/api/profiles/${encodeURIComponent(pid)}/import`, { method: 'POST', body: { text: await file.text() } });
      $('xMsg').textContent = `${file.name}: ${plural(r.added, 'job')} added to the queue`
        + `${r.duplicates ? ` · ${plural(r.duplicates, 'duplicate')} left out (already in your links or twice in the file)` : ''}`
        + `${r.blocked ? ` · ${r.blocked} on sites you blocked` : ''}${r.invalid ? ` · ${r.invalid} rows without a title or link` : ''}.`;
      counts();
      loadShared().catch(() => {});
    } catch (e) { $('xMsg').textContent = e.message; }
  };

  async function showAccount() {
    const [{ user }, gmail, { profiles }, { keys }, blocks] = await Promise.all([api('/api/me'), api('/api/gmail'), api('/api/profiles'),
      api('/api/me/keys'), api('/api/me/blocked-sites').catch(() => null)]);
    renderKeys(keys);
    renderBlocks(blocks);
    $('tokenInfo').textContent = user.hasApiToken ? `You have a token (created ${when(user.apiTokenCreatedAt)}).` : 'No token yet.';
    $('revokeToken').hidden = !user.hasApiToken;
    $('tokenOut').hidden = true;
    // password: accounts made with Google have none until one is set
    $('pwTitle').textContent = user.hasPassword ? 'Change password' : 'Set a password (to log in without Google too)';
    $('pwCurField').hidden = !user.hasPassword;
    // Google sign-in
    $('googlePanel').hidden = !gmail.signin && !user.google;
    $('googleInfo').textContent = user.google ? `On: you can sign in with Google (${user.google.email}).` : 'Off: you sign in with your email and password.';
    $('googleLink').hidden = Boolean(user.google) || !gmail.signin;
    $('googleUnlink').hidden = !user.google;
    renderGmail(gmail, profiles);
  }

  // ---------------------------------------------------------------- job sites this account never searches
  // Common sites as boxes, any other domain in the text box; saved as one list (src/blocked-sites.js).
  const BLOCK_SHOWN = [['linkedin', 'LinkedIn'], ['indeed', 'Indeed'], ['ziprecruiter', 'ZipRecruiter'], ['glassdoor', 'Glassdoor'],
    ['jobright', 'Jobright'], ['lensa', 'Lensa'], ['dice', 'Dice'], ['himalayas', 'Himalayas'], ['remotive', 'Remotive'],
    ['remoteok', 'Remote OK'], ['arbeitnow', 'Arbeitnow'], ['jobicy', 'Jobicy'], ['adzuna', 'Adzuna'], ['builtin', 'Built In'],
    ['wellfound', 'Wellfound'], ['simplyhired', 'SimplyHired'], ['monster', 'Monster'], ['talent', 'Talent.com']];
  let blockKnown = {};
  let blockAlways = [];
  function renderBlocks(b) {
    $('blockPanel').hidden = !b; // the server is older than this page
    if (!b) return;
    blockKnown = b.known || {};
    blockAlways = b.always || [];
    const mine = new Set(b.sites);
    const shown = BLOCK_SHOWN.filter(([k]) => blockKnown[k]);
    const shownDomains = new Set(shown.map(([k]) => blockKnown[k]));
    $('blockKnown').innerHTML = shown.map(([k, label]) => `<label class="check block-site${mine.has(blockKnown[k]) ? ' on' : ''}">
      <input type="checkbox" value="${esc(blockKnown[k])}" ${mine.has(blockKnown[k]) ? 'checked' : ''}> ${esc(label)}
      <span class="meta">${esc(blockKnown[k])}</span></label>`).join('');
    $('blockOther').value = b.sites.filter((d) => !shownDomains.has(d)).join('\n');
    const always = blockAlways.filter((d) => !mine.has(d));
    $('blockInfo').textContent = `${b.sites.length ? `${plural(b.sites.length, 'site')} blocked by you.` : 'Nothing blocked by you.'}${always.length ? ` Always blocked here: ${always.join(', ')}.` : ''}`;
  }
  $('blockKnown').addEventListener('change', (e) => e.target.closest('.block-site')?.classList.toggle('on', e.target.checked));
  $('blockPanel').addEventListener('submit', async (e) => {
    e.preventDefault();
    const sites = [...$('blockKnown').querySelectorAll('input:checked')].map((x) => x.value)
      .concat($('blockOther').value.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean));
    $('blockSave').disabled = true;
    try {
      const r = await api('/api/me/blocked-sites', { method: 'PUT', body: { sites } });
      renderBlocks({ sites: r.sites, known: blockKnown, always: blockAlways });
      flash(r.sites.length ? `Blocked: ${r.sites.join(', ')}. Your next searches skip them.` : 'No blocked sites: every site is searched again.');
    } catch (err) { flash(err.message, true); } finally { $('blockSave').disabled = false; }
  });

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
      const amount = q.unit === 'USD'
        ? `$${Number(q.remaining).toFixed(2)}${q.limit ? ` of $${Number(q.limit).toFixed(2)}` : ''} credit`
        : `${n0(q.remaining)}${q.limit ? ` of ${n0(q.limit)}` : ''}${q.unit ? ` ${esc(q.unit)}` : ''}`;
      parts.push(`<div class="big">${amount} left${q.period === 'month' ? ' this month' : ''}</div>`);
      if (pct != null) parts.push(`<div class="bar ${cls}"><span style="width:${pct}%"></span></div>`);
      parts.push(`<div class="meta">checked ${esc(since(q.at))}${u.calls ? ` · ${n0(u.calls)} used here` : ''}</div>`);
    } else {
      if (u.exhaustedAt) parts.push('<div class="status-bad">Credits used up or rate-limited</div>');
      const why = k.reports === 'headers' ? `shown after the first ${k.group === 'tailor' ? 'Tailor' : 'search'} with it${k.group === 'tailor' ? '' : ' (or Check)'}` : `${esc(k.label)} doesn't report what's left`;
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

  // Job-search keys go in Gmail & account; the AI keys (group "tailor") in Settings → Tailor.
  function renderKeys(keys) {
    keysData = keys;
    for (const [id, group, credits] of [['keyList', 'search', 'Free credits left'], ['tailorKeyList', 'tailor', 'Usage']]) {
      // the Tailor page shows only the AI service picked there
      // (an AI service marked `listed` shows in the job-search list too: APIKey.fan)
      // retired services (no longer offered) show only while a saved key is there, so it can be removed
      const list = Object.entries(keys).filter(([s, k]) => (!k.retired || k.set || k.unreadable)
        && ((k.group || 'search') === group || (group === 'search' && k.listed))
        && (group !== 'tailor' || s === tsProvider()));
      if ($(id)) $(id).innerHTML = group === 'tailor' && providerOf(tsProvider()).serverOnly ? '' : keyRows(list, credits);
    }
    if (keyEditing) document.querySelector('.key-edit input')?.focus();
  }

  function keyRows(entries, credits) {
    const head = '<div class="key-row head" role="row"><div role="columnheader">Service</div><div role="columnheader">Your key</div>'
      + `<div role="columnheader">${esc(credits)}</div><div role="columnheader"><span class="sr-only">Actions</span></div></div>`;
    return head + entries.map(([service, k]) => {
      const link = k.url ? ` · <a href="${esc(safeUrl(k.url))}" target="_blank" rel="noopener noreferrer">get a key</a>` : '';
      const edit = keyEditing === service ? `
        <form class="key-edit" data-service="${esc(service)}" autocomplete="off">
          <div class="row">${Object.entries(k.fields).map(([f, label]) => `
            <div class="field"><label for="key-${esc(service)}-${esc(f)}">${esc(k.label)} ${esc(label)}</label>
              <input id="key-${esc(service)}-${esc(f)}" data-field="${esc(f)}" type="${f === 'email' ? 'email' : 'password'}" autocomplete="off" spellcheck="false"
                placeholder="${f === 'email' ? (k.set ? 'Type it again to replace the saved one' : 'you@example.com') : k.set ? 'Paste a new one to replace the saved one' : `Paste your ${esc(label)}`}" required></div>`).join('')}
          </div>
          <div class="actions"><button class="primary" type="submit">Save</button><button class="btn" type="button" data-act="cancel">Cancel</button>
            <span class="meta">Free: ${esc(k.free)}</span></div>
        </form>` : '';
      return `<div class="key-row" role="row" data-service="${esc(service)}">
        <div class="key-name" role="cell"><b>${esc(k.label)}</b><div class="meta">${k.retired ? 'No longer offered here: your saved key still works until you remove it.' : `${esc(k.adds)}${link}`}</div></div>
        <div class="key-state" role="cell">${keyStateCell(k)}</div>
        <div class="key-quota" role="cell">${keyQuota(k)}</div>
        <div class="key-actions" role="cell">
          ${k.retired ? '' : `<button type="button" class="btn small" data-act="edit">${k.set || k.unreadable ? 'Change' : 'Add key'}</button>`}
          ${k.set ? '<button type="button" class="btn small" data-act="check" title="Checks the key with one small request and updates the credits left">Check</button>' : ''}
          ${k.set || k.unreadable ? '<button type="button" class="btn small danger" data-act="remove">Remove</button>' : ''}
        </div>
        ${edit}
      </div>`;
    }).join('');
  }

  async function onKeyClick(e) {
    const btn = e.target.closest('button[data-act]');
    if (!btn) return;
    const service = btn.closest('[data-service]').dataset.service;
    const k = keysData[service];
    const act = btn.dataset.act;
    if (act === 'edit') { keyEditing = keyEditing === service ? null : service; renderKeys(keysData); return; }
    if (act === 'cancel') { keyEditing = null; renderKeys(keysData); return; }
    if (act === 'check' && k.group === 'tailor') { $('tsTest').click(); return; }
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
      keysChanged();
    }
  }
  async function onKeySubmit(e) {
    e.preventDefault();
    const form = e.target.closest('.key-edit');
    const { service } = form.dataset;
    const values = Object.fromEntries([...form.querySelectorAll('input[data-field]')].map((i) => [i.dataset.field, i.value.trim()]));
    try {
      const { keys } = await api('/api/me/keys', { method: 'PUT', body: { [service]: values } });
      keyEditing = null;
      renderKeys(keys);
      if (keys[service].group === 'tailor') delete modelLists[service]; // the key may list other models
      flash(keys[service].group === 'tailor'
        ? `${keys[service].label} key saved. Pick a model, save, then click "Check key and model" to test it.`
        : `${keys[service].label} key saved. Your searches use it from now on. Click Check to test it.`, false, 10000);
      keysChanged();
    } catch (err) { flash(err.message, true); }
  }
  for (const id of ['keyList', 'tailorKeyList']) {
    $(id).addEventListener('click', onKeyClick);
    $(id).addEventListener('submit', onKeySubmit);
  }
  // the Tailor page's status line and model list depend on the AI key
  const keysChanged = () => {
    if ($('view-tailor').hidden) return;
    loadTailorPage(false).then(() => showModelsFor(tsProvider(), tsForm().model, !tsForm().model)).catch(() => {});
  };

  // ---------------------------------------------------------------- Settings → Tailor
  let tsData = null;
  const CUSTOM = '__custom';
  const FREE_PROVIDERS = ['gemini', 'groq', 'openrouter'];
  const modelLists = {}; // provider -> { models } | { error }
  // The AI service picked on the page (maybe not saved yet): its key row and model list follow it.
  const tsProvider = () => document.querySelector('input[name="tsProvider"]:checked')?.value || tsData?.provider || 'anthropic';
  const providerOf = (id) => tsData?.providers?.find((p) => p.id === id) || { id, label: id, short: id, free: '' };

  function tsStatusHtml(t) {
    const st = t.settings;
    if (t.engine === 'rules' && st.mode === 'rules') return '<b>Tailor uses the built-in rules.</b> <span class="meta">Free, no AI. Switch the mode to use an AI service.</span>';
    if (t.engine === 'ai') {
      return `<span class="dot on"></span><b>Tailor uses ${esc(t.provider === 'anthropic' ? t.modelLabel : `${t.who} · ${t.model}`)}</b> with ${t.own ? 'your' : 'the service\'s'} ${esc(t.who)} key`
        + `<span class="meta"> · ${st.mode === 'ai' ? 'AI only' : 'built-in rules if a call fails'}</span>`;
    }
    if (t.engine === 'none') return `<span class="dot bad"></span><b>Tailor is stopped:</b> ${esc(t.why)} <span class="meta">(mode "AI only")</span>`;
    return `<span class="dot"></span><b>Tailor uses the built-in rules for now.</b> <span class="meta">${esc(t.why)}</span>`;
  }

  function renderProviders(t, picked) {
    $('tsProviders').innerHTML = t.providers.map((p) => {
      const tags = [
        p.id === t.serverProvider && '<span class="pill ok" title="The service\'s default AI service">default</span>',
        FREE_PROVIDERS.includes(p.id) && '<span class="pill free">free plan</span>',
        p.own && '<span class="pill ok">your key</span>',
        !p.own && p.server && '<span class="pill">service key</span>',
      ].filter(Boolean).join('');
      return `<label class="provider-card"><input type="radio" name="tsProvider" value="${esc(p.id)}" ${p.id === picked ? 'checked' : ''}>
        <b>${esc(p.label)}</b>${tags ? `<span class="pc-tags">${tags}</span>` : ''}<span>${esc(p.free)}</span></label>`;
    }).join('');
  }

  // Key panel: the picked service's key row, how to get one, and the "service's key" switch.
  function renderTsKey() {
    const p = providerOf(tsProvider());
    $('tsKeyTitle').textContent = `${p.short} API key`;
    if (p.serverOnly) {
      $('tsKeyHint').textContent = `${p.label} is set up by the administrator in the server settings: no key of your own needed.`;
      $('tsServerKeyWho').textContent = p.short;
      $('tsServerKeyRow').hidden = !p.server;
      if ($('tailorKeyList')) $('tailorKeyList').innerHTML = '';
      return;
    }
    $('tsKeyHint').innerHTML = (p.id === 'anthropic'
      ? 'Your own key from the Claude Console (platform.claude.com → Settings → API keys; the API is prepaid, separate from a claude.ai subscription).'
      : `Your own key from ${esc(p.label)}${p.url ? ` (<a href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener noreferrer">get a key</a>)` : ''}.`)
      + ' Stored encrypted, used only for your account, never shown again in full.';
    $('tsServerKeyWho').textContent = p.short;
    $('tsServerKeyRow').hidden = !p.server;
    if (keysData) renderKeys(keysData);
  }

  // Model panel: Claude = presets as radios; others = their live list in a select (+ a custom ID).
  function renderModels(t, provider, model) {
    const claude = provider === 'anthropic';
    $('tsModels').hidden = !claude;
    $('tsModelPick').hidden = claude;
    $('tsEffortRow').hidden = !claude;
    $('tsCustom').placeholder = claude ? 'e.g. claude-sonnet-5-5' : 'e.g. a model ID from the service\'s docs';
    const p = providerOf(provider);
    if (claude) {
      const presets = t.models.map((m) => m.id);
      const custom = model && !presets.includes(model);
      const def = t.models.find((m) => m.id === p.serverModel);
      $('tsModels').innerHTML = [
        { id: '', label: `Service default: ${def?.label || p.serverModel}`, note: 'Follows what the administrator sets (ANTHROPIC_MODEL)' },
        ...t.models,
        { id: CUSTOM, label: 'Custom model ID', note: 'Any Claude model, e.g. a newer one' },
      ].map((m) => `<label class="model-opt"><input type="radio" name="tsModel" value="${esc(m.id)}" ${(custom ? m.id === CUSTOM : m.id === model) ? 'checked' : ''}>
        <span><b>${esc(m.label)}</b>${m.id && m.id !== CUSTOM ? ` <code>${esc(m.id)}</code>` : ''}<span class="meta">${esc(m.note)}</span></span></label>`).join('');
      $('tsCustom').value = custom ? model : '';
      return;
    }
    $('tsFreeRow').hidden = !p.freeList;
    const list = modelLists[provider];
    const freeOnly = p.freeList && $('tsFreeOnly').checked;
    const models = (list?.models || []).filter((m) => !freeOnly || m.free);
    const known = (list?.models || []).some((m) => m.id === model);
    const custom = model && !known && model !== p.serverModel;
    const opt = (id, label, sel) => `<option value="${esc(id)}" ${sel ? 'selected' : ''}>${esc(label)}</option>`;
    const sugg = models.filter((m) => m.suggested);
    const rest = models.filter((m) => !m.suggested);
    const label = (m) => `${m.label !== m.id ? `${m.label} — ${m.id}` : m.id}${m.free && !/free/i.test(m.label + m.id) ? ' (free)' : ''}`;
    $('tsModelSel').innerHTML = [
      !list ? opt('', 'Loading models…', true) : opt('', p.serverModel ? `Service default: ${p.serverModel}` : 'Choose a model…', !model),
      sugg.length ? `<optgroup label="${p.freeList ? 'Free' : 'Suggested: fast and cheap'}">${sugg.map((m) => opt(m.id, label(m), m.id === model)).join('')}</optgroup>` : '',
      rest.length ? `<optgroup label="${p.freeList ? 'Paid' : 'Other models'}">${rest.map((m) => opt(m.id, label(m), m.id === model)).join('')}</optgroup>` : '',
      // keep a saved model the filter hides
      known && !models.some((m) => m.id === model) ? opt(model, model, true) : '',
      opt(CUSTOM, 'Custom model ID…', custom),
    ].join('');
    $('tsCustom').value = custom ? model : '';
    $('tsModelNote').textContent = list?.error || (list && !list.models.length ? 'The service listed no models: type a model ID.' : '')
      || (provider === 'openrouter' ? 'Free models: about 50 requests a day in all (1,000 after buying $10 of credits). Each ✨ Tailor uses 1–2.' : '')
      || (provider === 'groq' ? 'Free plan: limits per minute and per day; a long resume may need a smaller model.' : '')
      || (provider === 'gemini' ? 'Free with an AI Studio key: Flash models are the free ones.' : '');
  }

  async function loadModelList(provider, fresh = false) {
    if (provider === 'anthropic' || (modelLists[provider] && !fresh)) return;
    delete modelLists[provider];
    try {
      modelLists[provider] = await api(`/api/me/tailor/models?provider=${encodeURIComponent(provider)}`);
    } catch (err) {
      modelLists[provider] = { models: [], error: err.message };
    }
  }

  // After the list loads for a newly picked service, choose its first suggested (or free) model.
  async function showModelsFor(provider, model, autoPick) {
    renderModels(tsData, provider, model);
    tsSync();
    if (provider === 'anthropic') return;
    await loadModelList(provider);
    if (tsProvider() !== provider) return; // switched again meanwhile
    const first = modelLists[provider].models.find((m) => m.suggested);
    renderModels(tsData, provider, model || (autoPick && !providerOf(provider).serverModel && first ? first.id : ''));
    tsSync();
  }

  async function loadTailorPage(fillForm = true) {
    const t = await api('/api/me/tailor');
    tsData = t;
    $('tsStatus').innerHTML = tsStatusHtml(t);
    keysData = { ...keysData, [t.provider]: t.key };
    if (!fillForm) {
      renderProviders(t, tsProvider());
      renderTsKey();
      tsSync();
      return t;
    }
    const st = t.settings;
    for (const r of document.getElementsByName('tsMode')) r.checked = r.value === st.mode;
    renderProviders(t, t.provider);
    renderTsKey();
    $('tsEffort').value = st.effort;
    $('tsLength').value = st.length;
    $('tsTone').value = st.tone;
    $('tsInstructions').value = st.instructions;
    $('tsResumeInstructions').value = st.resumeInstructions || '';
    tsCount();
    $('tsServerKey').checked = st.serverKey;
    const addN = st.maxAddedSkills ?? (st.addMissingSkills === false ? 0 : 3);
    $('tsAddSkills').value = addN && st.addMost !== false ? 'most' : String(addN);
    if (!$('tsAddSkills').value) $('tsAddSkills').value = '3';
    for (const r of document.getElementsByName('tsResumeMode')) r.checked = r.value === (st.resumeMode || 'builtin');
    resumeModeSync();
    addSkillsHint();
    $('tsResume').checked = st.resume;
    await showModelsFor(t.provider, st.model, false);
    $('tsDirty').hidden = true;
    return t;
  }

  function tsForm() {
    const mode = document.querySelector('input[name="tsMode"]:checked')?.value || 'auto';
    const provider = tsProvider();
    const pick = provider === 'anthropic' ? document.querySelector('input[name="tsModel"]:checked')?.value ?? '' : $('tsModelSel').value;
    return {
      mode, provider, model: pick === CUSTOM ? $('tsCustom').value.trim() : pick, effort: $('tsEffort').value,
      length: $('tsLength').value, tone: $('tsTone').value, instructions: $('tsInstructions').value,
      resumeInstructions: $('tsResumeInstructions').value,
      serverKey: $('tsServerKey').checked, resume: $('tsResume').checked,
      maxAddedSkills: $('tsAddSkills').value === 'most' ? 3 : Number($('tsAddSkills').value), addMost: $('tsAddSkills').value === 'most',
      resumeMode: resumeMode(),
    };
  }
  const resumeMode = () => document.querySelector('input[name="tsResumeMode"]:checked')?.value || 'builtin';
  // "My prompt" modes: the box is the prompt (required); "My prompt only" adds no skills; "+ skills" needs a number
  function resumeModeSync() {
    const mode = resumeMode();
    const prompt = mode !== 'builtin';
    $('tsResumeLabel').textContent = prompt ? 'Your resume prompt (required)' : 'Your instructions for every resume';
    $('tsResumeNote').textContent = prompt
      ? 'The AI follows this prompt for every job you tailor, and for Auto bid: style, length, order, what to keep and stress. It still never invents employers, dates, degrees, numbers or skills. Needs an AI service.'
      : 'Used for every job you tailor, and for Auto bid. Needs an AI service: the built-in rules only put the job\'s skills first.';
    const box = document.querySelector('#view-tailor .ts-skills');
    box.classList.toggle('off', mode === 'prompt');
    $('tsAddSkills').disabled = mode === 'prompt';
    const off = $('tsAddSkills').querySelector('option[value="0"]');
    off.disabled = mode === 'prompt+skills';
    if (mode === 'prompt+skills' && $('tsAddSkills').value === '0') $('tsAddSkills').value = '3';
    document.querySelectorAll('#tsResumeMode label').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked));
  }
  const customPicked = () => (tsProvider() === 'anthropic'
    ? document.querySelector('input[name="tsModel"]:checked')?.value === CUSTOM : $('tsModelSel').value === CUSTOM);
  // AI options are dimmed in "rules only" mode; the custom ID box is on only for "Custom model ID".
  function tsSync() {
    const f = tsForm();
    document.querySelectorAll('#view-tailor .ts-ai').forEach((el) => el.classList.toggle('off', f.mode === 'rules'));
    const customOn = customPicked();
    $('tsCustom').disabled = !customOn;
    $('tsCustom').closest('.field').classList.toggle('off', !customOn);
    document.querySelectorAll('#tsMode .mode-card').forEach((c) => c.classList.toggle('on', c.querySelector('input').checked));
  }

  // Missing skills on the tailored resume: what the chosen number does (tailor.js skillGapAt)
  function addSkillsHint() {
    if (resumeMode() === 'prompt') {
      $('tsAddSkillsHint').textContent = 'Off with "My prompt only": missing skills are only listed to study. A job missing 4 or more gets a "Skill gap" alert.';
      return;
    }
    if ($('tsAddSkills').value === 'most') {
      $('tsAddSkillsHint').textContent = 'Every skill the job asks for that your resume doesn\'t show goes on the tailored resume\'s skills when there are 3 or fewer; when there are more, all but the 2 the posting asks for least (most-asked first, up to 15). They are listed so you can study them before an interview. No "Skill gap" alert. Applies to prepared jobs right away when you save (✨ Tailor again for a new letter).';
      return;
    }
    const n = Number($('tsAddSkills').value) || 0;
    const gap = Math.max(4, n + 1);
    $('tsAddSkillsHint').textContent = n
      ? `When a job asks for skills your resume doesn't show, up to ${n} ${n === 1 ? 'is' : 'are'} added to the tailored resume's skills and listed so you can study ${n === 1 ? 'it' : 'them'}. A job missing ${gap} or more gets a "Skill gap" alert and nothing is added. Applies to jobs tailored from now on (✨ Tailor again to redo one).`
      : `Nothing is added: missing skills are only listed to study. A job missing ${gap} or more gets a "Skill gap" alert.`;
  }
  $('tsAddSkills').addEventListener('change', addSkillsHint);

  async function showTailorSettings() {
    const { keys } = await api('/api/me/keys');
    keysData = keys;
    await loadTailorPage();
  }

  $('view-tailor').addEventListener('change', (e) => {
    if (e.target.closest('.key-edit')) return;
    $('tsDirty').hidden = false;
    if (e.target.name === 'tsProvider') {
      keyEditing = null;
      renderTsKey();
      const saved = tsData.provider === e.target.value ? tsData.settings.model : '';
      showModelsFor(e.target.value, saved, !saved).catch(() => {});
      return;
    }
    if (e.target.id === 'tsFreeOnly') renderModels(tsData, tsProvider(), tsForm().model);
    if (e.target.name === 'tsResumeMode') {
      resumeModeSync();
      addSkillsHint();
      if (e.target.value !== 'builtin' && !$('tsResumeInstructions').value.trim()) $('tsResumeInstructions').focus();
    }
    tsSync();
    if (e.target.value === CUSTOM) $('tsCustom').focus();
  });
  const tsCount = () => { const n = $('tsResumeInstructions').value.length; $('tsResumeCount').textContent = n ? `${n} / 10000` : ''; };
  $('view-tailor').addEventListener('input', (e) => {
    if (e.target.matches('#tsCustom, #tsInstructions, #tsResumeInstructions')) $('tsDirty').hidden = false;
    if (e.target.id === 'tsResumeInstructions') tsCount();
  });
  $('tsReload').onclick = async () => {
    const p = tsProvider();
    const model = tsForm().model;
    await loadModelList(p, true);
    renderModels(tsData, p, model);
    tsSync();
    flash(modelLists[p].error || `${modelLists[p].models.length} ${providerOf(p).short} models listed.`, Boolean(modelLists[p].error));
  };
  $('tsSave').onclick = async () => {
    const f = tsForm();
    if (customPicked() && !f.model) { flash('Type the custom model ID.', true); $('tsCustom').focus(); return; }
    $('tsSave').disabled = true;
    try {
      const put = await api('/api/me/tailor', { method: 'PUT', body: f });
      const t = await loadTailorPage();
      tailorInfo = t;
      const re = put.rechecked?.jobs ? ` ${plural(put.rechecked.jobs, 'prepared job')} re-checked with the new number of added skills (${put.rechecked.changed} changed).` : '';
      flash(`Tailor settings saved.${re} ${t.engine === 'ai' ? `Tailor uses ${t.provider === 'anthropic' ? t.modelLabel : `${t.who} (${t.model})`}.` : t.engine === 'none' ? t.why : `Tailor uses the built-in rules${t.why && f.mode !== 'rules' ? `: ${t.why}` : '.'}`}`, false, 10000);
    } catch (err) { flash(err.message, true); } finally { $('tsSave').disabled = false; }
  };
  $('tsTest').onclick = async () => {
    if (!$('tsDirty').hidden) { flash('Save the settings first, then check.', true); return; }
    $('tsTest').disabled = true;
    flash(`Checking the ${tsData?.who || 'AI'} key and model…`, false, 0);
    try {
      const r = await api('/api/me/tailor/test', { method: 'POST', body: {} });
      flash(r.note, false, 12000);
      await loadTailorPage(false);
    } catch (err) { flash(err.message, true); } finally { $('tsTest').disabled = false; }
  };

  // ---------------------------------------------------------------- Gmail job alerts
  function renderGmail(g, profiles) {
    const again = g.connected && g.status !== 'ok' && g.mode === 'imap'; // the app password stopped working: a new one
    $('gmailNew').hidden = g.connected && !again;
    $('gmailConnect').hidden = !g.configured;
    if (again && !$('gmailImapEmail').value) $('gmailImapEmail').value = g.email || '';
    $('gmailOn').hidden = !g.connected;
    if (!g.connected) return;
    const mine = profiles.filter((p) => p.userId === me?.id);
    $('gmailEmail').textContent = g.email;
    const ok = g.status === 'ok';
    $('gmailState').innerHTML = ok ? `<span class="status-ok">connected</span> · checked every ${g.everyHours} h`
      : `<span class="status-bad">needs reconnecting</span> ${esc(g.error || '')}`;
    $('gmailReconnect').hidden = ok || g.mode === 'imap';
    $('gmailSync').disabled = !ok;
    $('gmailProfile').innerHTML = '<option value="">Don\'t import alert jobs</option>'
      + mine.map((p) => `<option value="${esc(p.id)}">${esc(p.label)}</option>`).join('');
    $('gmailProfile').value = g.profileId || '';
    $('gmailReplies').checked = g.trackReplies !== false;
    const l = g.lastSync;
    $('gmailLast').textContent = !mine.length ? 'Create a profile first: alert jobs go into a profile\'s apply queue.'
      : !l ? 'Not imported yet.'
        : l.error ? `Last import ${when(l.at)} failed: ${l.error}` : `Last import ${when(l.at)}: ${syncText(l)}`;
  }
  /** "3 alert emails, 12 jobs, 5 new in the queue · replies: 2 on your jobs (1 moved), 1 to match by hand" */
  function syncText(l) {
    const bits = [];
    if (l.alerts != null) bits.push(`${l.alerts} alert emails, ${l.jobs} jobs, ${l.added} new in the queue`);
    if (l.replies) {
      const r = l.replies;
      bits.push(`replies: ${r.matched} on your jobs${r.updated ? ` (${r.updated} moved on the Track board)` : ''}${r.unmatched ? `, ${r.unmatched} to match by hand on Track` : ''}`);
    }
    return bits.join(' · ') || 'nothing to do';
  }
  $('gmailProfile').addEventListener('change', async () => {
    const id = $('gmailProfile').value;
    try { await api('/api/gmail', { method: 'PUT', body: { profileId: id } }); flash(id ? 'Saved: alert jobs go to this profile.' : 'Saved: alert jobs are not imported.'); } catch (err) { flash(err.message, true); }
  });
  $('gmailReplies').addEventListener('change', async () => {
    const on = $('gmailReplies').checked;
    try { await api('/api/gmail', { method: 'PUT', body: { trackReplies: on } }); flash(on ? 'Replies to your applications are tracked.' : 'Reply tracking is off.'); } catch (err) { flash(err.message, true); }
  });
  $('gmailSync').onclick = async () => {
    $('gmailSync').disabled = true;
    flash('Reading your Gmail…', false, 0);
    try {
      const { sync } = await api('/api/gmail/sync', { method: 'POST', body: {} });
      flash(`${syncText(sync)}.`, false, 15000);
    } catch (err) { flash(err.message, true); }
    showAccount();
  };
  $('gmailImapForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('gmailImapGo').disabled = true;
    flash('Signing in to Gmail…', false, 0);
    try {
      await api('/api/gmail/imap', { method: 'POST', body: { email: $('gmailImapEmail').value, appPassword: $('gmailImapPass').value } });
      $('gmailImapPass').value = '';
      flash('Gmail connected. Reading your job emails…', false, 0);
      const { sync } = await api('/api/gmail/sync', { method: 'POST', body: {} }).catch((err) => ({ sync: { error: err.message } }));
      flash(sync?.error ? `Connected; the first import failed: ${sync.error}` : `Gmail connected: ${syncText(sync)}.`, Boolean(sync?.error), 15000);
    } catch (err) { flash(err.message, true); } finally { $('gmailImapGo').disabled = false; }
    showAccount();
  });
  $('gmailDisconnect').onclick = async () => {
    if (!confirm('Disconnect Gmail? The service stops reading your job alerts and forgets the access (with an app password, delete it at myaccount.google.com/apppasswords too). Jobs already imported stay in the queue.')) return;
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
    showCleanup();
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
  // Storage clean-up (GET counts, POST removes): data left by deleted profiles
  const kb = (n) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
  const leftText = (c) => [c.jobs && plural(c.jobs, 'job'), c.shareLinks && plural(c.shareLinks, 'share link'), c.syncs && plural(c.syncs, 'synced link')].filter(Boolean).join(', ');
  async function showCleanup() {
    try {
      const c = await api('/api/admin/cleanup');
      const what = leftText(c);
      $('cleanupInfo').textContent = what ? `Left by deleted profiles: ${what} (about ${kb(c.bytes)}).` : 'Nothing left by deleted profiles.';
      $('cleanupGo').disabled = !what;
    } catch (e) { $('cleanupInfo').textContent = e.message; }
  }
  $('cleanupGo').onclick = async () => {
    if (!confirm('Remove the data left by deleted profiles? This can\'t be undone.')) return;
    $('cleanupGo').disabled = true;
    try {
      const c = await api('/api/admin/cleanup', { method: 'POST', body: {} });
      flash(leftText(c) ? `Removed ${leftText(c)}.` : 'Nothing to remove.');
    } catch (e) { flash(e.message, true); }
    showCleanup();
  };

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
