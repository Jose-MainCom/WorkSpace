// Job Collector Autofill, on a job application page: finds the job in the Job Collector queue, fills the form,
// attaches the tailored resume and shows what is left for the person to do. They check the form and click Submit
// themselves; after that the job can be marked applied in the queue.
//
// What the person types or picks themselves (trusted input events only, not the extension's own fills) is sent to
// Job Collector as soon as they leave the field (also on Submit / Next / Continue / Save, or "Remember my answers"):
// it is kept on the candidate's profile, filled in right away wherever this page asks the same question again, and
// by itself the next time any form asks it.
//
// Pages that aren't a job in the queue are filled too, from the profile used last (its resume, standard and saved
// answers). Questions that appear later (the next step of a form, "If yes, please explain…") are filled as they show.
//
// 🤖 In a run started from Job Collector (background.js opens this tab for a job): after filling, it checks that every
// required question is answered and the resume is attached, counts down (the person can stop it), clicks Submit and
// reports the outcome. A CAPTCHA (before or after Submit) pauses the run: the tab comes to the front and waits for the
// person to solve it, then it fills anything new and submits. CAPTCHAs are never solved or bypassed by the extension:
// it only reads whether the person has solved one. Anything else it can't finish is left open with the reason.
//
// Runs by itself on company application forms (manifest content_scripts), or on any other page when the person
// clicks "Fill this page" in the extension's sidebar. Its report shows in the sidebar (or a small bar on the page). Never on LinkedIn, Indeed, ZipRecruiter or Glassdoor.

(() => {
  if (globalThis.__jcLoaded) return;
  globalThis.__jcLoaded = true;

  const BLOCKED = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice)\.com$/i;
  const FORM_READY = 'input[type="email"], input[type="file"], input[name*="name" i], input[autocomplete="given-name"], textarea';
  // the site's "application sent" message. Only text that appeared after Submit counts: job descriptions often say
  // "Thank you for your interest" already (doneCount() before Submit is the baseline).
  const DONE_TEXT = /thank(s| you)( so much| very much)?,? for (applying|your application|submitting|your submission|your interest)|(your )?application (has been |was |is )?(successfully )?(submitted|received|sent|complete)|we('ve| have)? (successfully )?received your application|your application (is|has been) (in|on its way)|successfully (applied|submitted)|you('ve| have) (successfully )?applied|submission (received|successful|complete)/i;
  const doneCount = () => (document.body?.innerText.match(new RegExp(DONE_TEXT.source, 'gi')) || []).length;
  /** The site confirmed since `since` = { base: doneCount() then, url }: a new message, or any on the page it moved to. */
  const confirmedSince = (since) => (since && location.href !== since.url ? doneCount() > 0 : doneCount() > (since?.base ?? 0));
  const mark = () => ({ base: doneCount(), url: location.href });
  const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: chrome.runtime.lastError?.message || 'No answer from the extension.' })));
  const state = { data: null, report: null, cfg: {}, remembered: 0, smart: [], asked: new Set(), smartWhy: '' };
  // fields the person filled in themselves (the extension's own events aren't trusted, so they don't count)
  const touched = new Set();
  let lastOpener = null;
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      if (e.isTrusted && e.target?.matches?.('input, textarea, select')) touched.add(e.target);
    }, true);
  }
  // a custom dropdown's option the person clicked (or picked with the keyboard): its question counts as theirs
  for (const type of ['mousedown', 'keydown']) {
    document.addEventListener(type, (e) => {
      if (!e.isTrusted) return;
      if (type === 'keydown') { if (e.target?.getAttribute?.('role') === 'combobox') touched.add(e.target); return; }
      // a button dropdown the person opened ("Country: Select One"): its menu often isn't linked to it
      const opener = e.target?.closest?.('button[aria-haspopup], [role="combobox"]:not(input)');
      if (opener && !host?.contains(opener)) { lastOpener = opener; return; }
      const list = e.target?.closest?.('[role="option"]')?.closest('[role="listbox"]');
      const input = (list?.id && document.querySelector(`[aria-controls="${CSS.escape(list.id)}"]`)) || (list && lastOpener?.isConnected ? lastOpener : null);
      if (input) { touched.add(input); rememberSoon(900); } // the picked value shows a moment later
    }, true);
  }
  // a switch the person flipped or a Yes / No button they pressed: remembered like any answer
  document.addEventListener('click', (e) => {
    if (!e.isTrusted || host?.contains(e.target)) return;
    const el = JCFill.yesNoTarget(e.target);
    if (el) { touched.add(el); rememberSoon(900); } // the new state shows a moment later
  }, true);
  // 💾 remembered as soon as the person leaves a field they answered (change fires then; at once for lists and boxes)
  document.addEventListener('change', (e) => {
    if (e.isTrusted && e.target?.matches?.('input, textarea, select') && !host?.contains(e.target)) rememberSoon();
  }, true);
  let rememberTimer;
  function rememberSoon(ms = 700) {
    clearTimeout(rememberTimer);
    rememberTimer = setTimeout(() => { if (state.data && state.cfg.learn) remember(); }, ms);
  }

  // ------------------------------------------------------------ the report: in the sidebar, or a box on the page
  // Everything this script says (what it filled, what is left, its buttons) goes to background.js, which keeps it per
  // tab, paints the toolbar icon and shows it in the extension's sidebar (side panel). Options → "Show the report" picks
  // ONE place: 'sidebar' (nothing on the page) or 'floating' (a box on the page, shadow DOM so the page's styles don't
  // leak in; it folds into a small bar). A 🤖 run's tab always shows the box too (its countdown and Stop button).
  let host;
  let view = 'sidebar'; // Options → Show the report (background.js says which with each report)
  let folded = false;
  let lastHtml = '';
  let lastStatus = {};
  const BULB = '<svg viewBox="0 0 64 64" width="18" height="18" aria-hidden="true"><rect width="64" height="64" rx="14" fill="#4f46e5"/><path d="M32 8c-9.9 0-18 7.8-18 17.5 0 6.2 3.3 10.8 6.6 14.1 2 2 2.9 3.8 2.9 5.9V47h17v-1.5c0-2.1.9-3.9 2.9-5.9 3.3-3.3 6.6-7.9 6.6-14.1C50 15.8 41.9 8 32 8z" fill="#fde047"/><rect x="23.5" y="49" width="17" height="4.2" rx="2.1" fill="#fff"/><rect x="26.5" y="55.2" width="11" height="3.8" rx="1.9" fill="#fff"/></svg>';
  /** What the toolbar icon shows: kind (filled, applied, working, needs, error, blocked, noform, ready) + counts. */
  function statusOf(kind, text = '') {
    if (kind) return { kind, text };
    const r = state.report;
    if (!state.data || !r) return { kind: 'ready', text };
    if (state.data.match.status === 'applied' && !state.data.page) return { kind: 'applied' };
    return { kind: 'filled', filled: new Set(r.filled).size + r.learned.length + state.smart.length, todo: r.todo.length };
  }
  function panel(html, kind = '', text = '') {
    if (window.top !== window && !document.querySelector(FORM_READY)) return; // frames: only the one with the form
    lastHtml = html;
    lastStatus = statusOf(kind, text);
    send({ type: 'panel', html, status: lastStatus }).then((r) => {
      if (r.ok) view = r.data?.view === 'floating' ? 'floating' : 'sidebar';
      drawBox();
    });
  }
  /** Only lights the toolbar icon (nothing shown on the page). */
  const signal = (kind, text = '') => { if (window.top === window || document.querySelector(FORM_READY)) send({ type: 'panel', html: '', status: { kind, text } }); };
  function barText() {
    const st = lastStatus;
    if (st.kind === 'filled') return st.todo ? `${st.filled} filled · <b>${st.todo} left for you</b>` : `✓ ${st.filled} filled · check it, then Submit`;
    if (st.kind === 'applied') return '✓ Applied';
    const t = document.createElement('div');
    t.innerHTML = lastHtml;
    const words = (t.textContent || '').replace(/\s+/g, ' ').trim();
    return esc(words.length > 90 ? `${words.slice(0, 88)}…` : words);
  }
  function drawBox() {
    const auto = Boolean(state.cfg?.auto);
    // sidebar only: nothing on the page (a 🤖 run's tab keeps its box: the countdown and Stop must be at hand)
    if (!lastHtml || (view === 'sidebar' && !auto)) { host?.remove(); host = null; return; }
    if (!host || !host.isConnected) { // the page may have rendered itself again and dropped it
      host = document.createElement('div');
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
      host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
    }
    const small = folded && !auto;
    host.shadowRoot.innerHTML = `<style>
      .p{width:340px;max-height:70vh;overflow:auto;font:13px/1.45 system-ui,sans-serif;color:#0f172a;background:#fff;border:1px solid #c7d2fe;border-top:4px solid #4f46e5;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.25);padding:12px 14px}
      .bar{display:flex;align-items:center;gap:8px;max-width:420px;font:13px/1.3 system-ui,sans-serif;color:#0f172a;background:#fff;border:1px solid #c7d2fe;border-radius:999px;box-shadow:0 6px 20px rgba(15,23,42,.2);padding:6px 6px 6px 10px}
      .bar .t{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      h3{margin:0 0 6px;font-size:14px;display:flex;gap:6px;align-items:center} h3 .sp{flex:1}
      .x{border:0;background:none;font-size:15px;cursor:pointer;color:#64748b;padding:2px 4px;border-radius:6px} .x:hover{background:#f1f5f9;color:#0f172a}
      ul{margin:6px 0;padding-left:18px} li{margin:2px 0} .ok{color:#15803d} .warn{color:#a16207} .bad{color:#b91c1c} .m{color:#64748b;font-size:12px}
      .b{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px} button.a{border:1px solid #c7d2fe;background:#eef2ff;color:#3730a3;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit}
      button.a.pri{background:#4f46e5;color:#fff;border-color:#4f46e5} a{color:#4338ca}
    </style>${small
      ? `<div class="bar" role="status">${BULB}<span class="t">${barText()}</span>
          <button class="x" data-x="unfold" title="Show the whole report">▴</button><button class="x" data-x="close" aria-label="Close">✕</button></div>`
      : `<div class="p" role="status"><h3>${BULB}<span class="sp">Job Collector</span>
          ${auto ? '' : '<button class="x" data-x="fold" title="Make small">▁</button>'}<button class="x" data-x="close" aria-label="Close">✕</button></h3>${lastHtml}</div>`}`;
    const root = host.shadowRoot;
    root.querySelector('[data-x="close"]').onclick = () => { host.remove(); host = null; };
    const fold = root.querySelector('[data-x="fold"]');
    if (fold) fold.onclick = () => { folded = true; drawBox(); };
    const unfold = root.querySelector('[data-x="unfold"]');
    if (unfold) unfold.onclick = () => { folded = false; drawBox(); };
    root.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act, b); });
  }
  // Options changed while the page is open: the report moves at once
  chrome.storage.onChanged.addListener((ch, area) => {
    if (area === 'sync' && ch.view) { view = ch.view.newValue === 'floating' ? 'floating' : 'sidebar'; drawBox(); }
  });
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LABEL = {
    firstName: 'first name', lastName: 'last name', fullName: 'name', email: 'email', phone: 'phone', location: 'location', linkedin: 'LinkedIn',
    github: 'GitHub', portfolio: 'website', sponsorship: 'sponsorship', workAuthorization: 'work authorization', relocate: 'relocation',
    coverLetter: 'cover letter', whyThisJob: '"why this job"', salary: 'salary', notice: 'start date', yearsExperience: 'years of experience',
    currentCompany: 'current company', currentTitle: 'current title', country: 'country', heardFrom: '"how did you hear"',
    formerEmployee: '"worked here before"', usPerson: 'U.S. person', exportAffected: 'export rule', policy: 'privacy notice',
    state: 'state', city: 'city', school: 'school', degree: 'degree', discipline: 'field of study', gradYear: 'graduation year',
    preferredName: 'preferred name', pronouns: 'pronouns', address: 'street address', postalCode: 'ZIP code', over18: '18 or older',
    gender: 'gender', hispanic: 'Hispanic/Latino', race: 'race', veteran: 'veteran status', disability: 'disability',
    transgender: 'transgender', orientation: 'sexual orientation',
  };

  function showReport(extra = '') {
    const { data: d, report: r } = state;
    const j = d.match;
    const warn = (j.check?.warnings || []).slice(0, 3).map((w) => `<li class="warn">${esc(w.text)}</li>`).join('');
    panel(`<div><b>${esc(j.title)}</b>${j.company ? ` · ${esc(j.company)}` : ''}</div>
      ${d.guess ? '<div class="m">Best guess: the job you opened last from your queue. Not this one? Close this and open the right job from Review &amp; apply.</div>' : ''}
      ${d.page ? `<div class="m">Not a job in your queue: filled from your profile <b>${esc(d.page.label)}</b> (its resume and saved answers). Open the job from Review &amp; apply for the tailored resume and letter.</div>` : ''}
      <ul>
        <li class="ok">✓ Filled ${r.filled.length} field${r.filled.length === 1 ? '' : 's'}${r.filled.length ? `: ${esc([...new Set(r.filled)].map((k) => LABEL[k] || k).join(', '))}` : ''}</li>
        ${r.learned.length ? `<li class="ok">✓ ${r.learned.length} from your saved answers: ${esc(r.learned.slice(0, 4).map((q) => `"${q.length > 40 ? `${q.slice(0, 38)}…` : q}"`).join(', '))}${r.learned.length > 4 ? '…' : ''}</li>` : ''}
        ${r.stale ? `<li class="m">${r.stale} saved answer${r.stale === 1 ? ' names' : 's name'} another company, so ${r.stale === 1 ? 'it was' : 'they were'} left for you.</li>` : ''}
        ${smartLine()}
        ${r.files.length ? `<li class="ok">✓ Attached ${esc([...new Set(r.files)].join(', '))}</li>` : `<li class="warn">${j.hasResume ? 'Attach the resume yourself (this form didn\'t take it): download it below' : 'No tailored resume for this job: attach yours'}</li>`}
        ${fileLinks(j)}
        ${r.todo.length ? `<li class="bad">⚠ ${r.todo.length} required field${r.todo.length === 1 ? '' : 's'} left for you (orange outline)</li>` : ''}
        ${r.skipped ? `<li class="m">Personal questions you left empty (gender, veteran status…) are left for you. Set them once in your profile → Standard answers → Voluntary self-identification.</li>` : ''}
        ${warn}
      </ul>
      ${state.cfg.learn ? `<div class="m">${state.remembered ? `<span class="ok">💾 ${state.remembered} answer${state.remembered === 1 ? '' : 's'} remembered.</span> ` : ''}Answer the rest yourself: each answer is remembered as soon as you leave the field, and filled in by itself here and on every later form.</div>` : ''}
      ${extra || '<div class="m"><b>Check everything, then click the site\'s Submit button yourself.</b></div>'}
      <div class="b"><button class="a" data-act="fill">Fill again</button>
        ${state.cfg.learn ? '<button class="a" data-act="learn">💾 Remember my answers</button>' : ''}
        ${d.page ? '' : j.status === 'applied' ? '<span class="ok">Applied ✓</span>' : '<button class="a pri" data-act="applied">✓ Mark applied</button>'}</div>`);
  }

  // the tailored files, to attach by hand ("Attach" → pick the downloaded file); links to the Job Collector server
  function fileLinks(j) {
    const base = String(state.cfg.server || '').replace(/\/+$/, '');
    if (!base || !(j.hasResume || j.hasLetter)) return '';
    const url = (what, kind) => (String(j.id).startsWith('profile:')
      ? `${base}/api/profiles/${encodeURIComponent(String(j.id).slice(8))}/${what}.${kind}`
      : `${base}/api/matches/${encodeURIComponent(j.id)}/${what}.${kind}`);
    const links = [j.hasResume && `<a href="${esc(url('resume', 'pdf'))}" target="_blank" rel="noopener">⤓ Resume (PDF)</a>`,
      j.hasLetter && `<a href="${esc(url('cover-letter', 'pdf'))}" target="_blank" rel="noopener">⤓ Cover letter (PDF)</a>`].filter(Boolean);
    return `<li class="m">Tailored files: ${links.join(' · ')}</li>`;
  }

  // ✨ the questions Job Collector answered (saved answers, also reworded; the resume; the AI service)
  function smartLine() {
    const s = state.smart;
    const by = (src) => s.filter((x) => x.source === src).length;
    const parts = [by('ai') && `${by('ai')} written by AI`, by('saved') && `${by('saved')} from your saved answers`,
      by('resume') && `${by('resume')} from your resume`, by('letter') && `${by('letter')} from your cover letter`,
      by('cached') && `${by('cached')} as before`].filter(Boolean);
    return (s.length ? `<li style="color:#6d28d9">✨ Answered ${s.length} more question${s.length === 1 ? '' : 's'} (${esc(parts.join(', '))}): violet outline, check them</li>` : '')
      + (state.smartWhy && state.report?.todo.length ? `<li class="m">${esc(state.smartWhy)}</li>` : '');
  }

  async function act(what, btn) {
    if (what === 'fill') run(true);
    if (what === 'auto-now' || what === 'auto-stop') countdownDone?.(what === 'auto-now');
    if (what === 'auto-skip') waitSkip?.();
    if (what === 'learn') {
      btn.disabled = true;
      const r = await learn();
      if (r.error) { panel(`<p class="bad">${esc(r.error)}</p>`, 'error', r.error); return; }
      showReport(r.saved ? '' : '<div class="m">💾 Nothing new to remember yet: answer a question first.</div>');
    }
    if (what === 'applied') {
      btn.disabled = true;
      const r = await send({ type: 'applied', id: state.data.match.id });
      if (r.ok) { state.data.match.status = 'applied'; showReport(); } else panel(`<p class="bad">${esc(r.error)}</p>`, 'error', r.error);
    }
  }

  // ------------------------------------------------------------ fill
  const b64File = (b64, name, type) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type });
  };
  /**
   * Waits until the page stops changing (no DOM changes for `quietMs`, at most `maxMs`). Pages built with React that
   * render themselves again after loading ("hydration": Greenhouse's job-boards forms) throw away anything filled or
   * attached before, and the panel with it.
   */
  async function settled(maxMs = 10000, quietMs = 1200) {
    if (document.readyState !== 'complete') await new Promise((r) => { addEventListener('load', r, { once: true }); setTimeout(r, maxMs); });
    await new Promise((resolve) => {
      let quiet;
      const done = () => { obs.disconnect(); clearTimeout(quiet); clearTimeout(cap); resolve(); };
      const obs = new MutationObserver((list) => {
        if (list.every((m) => host && (host === m.target || host.contains(m.target)))) return; // our own panel
        clearTimeout(quiet);
        quiet = setTimeout(done, quietMs);
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      quiet = setTimeout(done, quietMs);
      const cap = setTimeout(done, maxMs);
    });
  }
  const waitForForm = async (ms) => {
    for (let t = 0; t < ms; t += 500) {
      if (document.querySelector(FORM_READY)) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };

  // one run at a time (the sidebar's "Fill this page" can arrive while the automatic run is still going)
  let chain = Promise.resolve();
  const run = (manual = false) => { chain = chain.then(() => fill(manual)).catch(() => {}); return chain; };

  async function fill(manual) {
    if (BLOCKED.test(location.hostname)) {
      if (manual) panel('<p class="bad">This site forbids automated tools in its terms, so Job Collector doesn\'t fill it. Use the site\'s own saved profile (Easy Apply / Indeed Apply), or open the company\'s own application form.</p>', 'blocked');
      else signal('blocked');
      return;
    }
    const cfg = await send({ type: 'config' });
    if (!cfg.ok || !cfg.data.ready) {
      if (manual) panel(`<p class="bad">${esc(cfg.error || 'Set up the extension first: open its Options (server address and API token).')}</p>`, 'needs', 'set it up first (Options)');
      else signal('needs', 'set it up first (Options)');
      return;
    }
    state.cfg = cfg.data;
    const auto = !manual && window.top === window ? cfg.data.auto : null; // this tab is a 🤖 run's current job
    if (auto && sessionStorage.getItem(AUTO_FLAG)) return; // the page after Submit: afterSubmit() is watching it
    if (!manual && !cfg.data.autoFill && !auto) { signal('ready', 'application site: click the light bulb to fill it'); return; }
    if (!(await waitForForm(manual ? 3000 : 15000)) && !(auto && await openForm())) {
      if (manual) panel('<p>No application form on this page yet. Click the site\'s Apply button, then "Fill this page" again.</p>', 'noform', 'no application form here yet');
      else signal('noform', 'application site: no form on this page yet');
      if (auto) stopFor(auto, 'No application form on this page (the job may be closed).');
      return;
    }
    signal('working');
    await settled(); // let the page finish rendering itself first: what's filled before is lost
    try {
      const look = await send({ type: 'lookup', url: location.href, match: auto?.matchId, title: document.title });
      if (!look.ok) {
        if (manual || look.status !== 404) panel(`<p class="${look.status === 404 ? 'warn' : 'bad'}">${esc(look.error)}</p>`, look.status === 404 ? 'noform' : 'error', look.error);
        else signal('ready', look.error);
        if (auto) report(auto, 'error', look.error);
        return;
      }
      state.data = look.data;
      const files = {};
      if (look.data.match.hasResume) {
        const pdf = await send({ type: 'resume', id: look.data.match.id });
        if (pdf.ok) files.resume = b64File(pdf.data.b64, look.data.match.resumeFile, 'application/pdf');
      }
      if (look.data.fields.coverLetter) {
        // the letter as a PDF with the resume's header (as a .txt if that can't be had: older server)
        const pdf = await send({ type: 'letter', id: look.data.match.id });
        const name = look.data.match.coverLetterFile || look.data.match.resumeFile.replace(/-?Resume/, '-Cover-Letter');
        files.coverLetter = pdf.ok
          ? b64File(pdf.data.b64, name.replace(/\.\w+$/, '.pdf'), 'application/pdf')
          : new File([look.data.fields.coverLetter], name.replace(/\.\w+$/, '.txt'), { type: 'text/plain' });
      }
      state.files = files;
      state.smart = [];
      state.asked = new Set();
      // something filled now that must still be on the page afterwards (else the page rendered itself again)
      const marker = document.querySelector('input[type="file"], input[type="email"], form');
      state.report = JCFill.fillPage(document, look.data, files);
      showReport();
      watchButtons();
      await JCFill.fillCombos(document, look.data, state.report); // dropdowns: one menu at a time
      showReport();
      await smartFill();
      await checkUploads();
      // the page replaced its form meanwhile (late rendering): fill it again, at most twice
      await sleep(1500);
      if (marker && !marker.isConnected && (state.redone = (state.redone || 0) + 1) <= 2) {
        await settled();
        return fill(manual);
      }
      watchNewFields(); // later steps and follow-up questions: filled as they appear
      if (auto) await autoSubmit(auto, files);
    } catch (e) {
      panel(`<p class="bad">${esc(e.message)}</p>`, 'error', e.message);
      if (auto) report(auto, 'error', e.message);
    }
  }

  /** ✨ Questions the rules didn't fill: Job Collector answers them (saved answers, resume, the AI service). */
  // the employer asks applicants not to use AI for their answers: ✨ answers stay off on this page
  const NO_AI = /refrain from using (ai|artificial intelligence|chatgpt|generative)|(do not|don'?t|please don'?t|must not|should not) use (any )?(ai|artificial intelligence|chatgpt|generative ai|llms?)\b|without (the )?(use|help|assistance) of (ai|artificial intelligence|chatgpt|generative)|no (ai|chatgpt)[- ](generated|written) (answers|responses|content)|(ai|chatgpt)[- ]generated (answers|responses|content) (are|is|will be) not (accepted|allowed|permitted)/i;
  async function smartFill() {
    if (!state.cfg.smart || !state.data) return;
    if (NO_AI.test(document.body?.innerText || '')) {
      state.smartWhy = 'This employer asks applicants not to use AI for their answers, so ✨ answers are off here: answer the open questions yourself (they are remembered for next time).';
      showReport();
      return;
    }
    const open = JCFill.openQuestions(document, state.asked);
    if (!open.length) return;
    for (const q of open) state.asked.add(q.label);
    const questions = await JCFill.loadComboOptions(open); // dropdowns: their options
    if (!questions.length) return;
    showReport(`<div class="m">✨ Answering ${questions.length} question${questions.length === 1 ? '' : 's'} from your profile and resume…</div>`);
    const r = await send({ type: 'answer', id: state.data.match.id, questions, ...pageCtx() });
    if (!r.ok) { state.smartWhy = r.error; showReport(); return; }
    state.smart.push(...(await JCFill.applyAnswers(document, questions, r.data.answers)));
    state.smartWhy = r.data.why ? `Some questions are left for you: ${r.data.why}` : '';
    state.report.todo = JCFill.requiredLeft(document);
    showReport();
  }

  /** Upload boxes that took the file into their own list and emptied the input are fine; others get the file dropped on. */
  async function checkUploads() {
    const ups = state.report?.uploads || [];
    if (!ups.length) return;
    await sleep(1500);
    for (const u of ups) {
      if (JCFill.attached(document, u.file.name) || !u.zone?.isConnected) continue;
      try { JCFill.dropFile(u.zone, u.file); } catch { /* the person attaches it */ }
    }
    state.report.uploads = [];
  }

  // ------------------------------------------------------------ 🤖 submitting for the person (a run's job)
  const AUTO_FLAG = 'jc-auto-submitted';
  // a CAPTCHA box on the form (invisible reCAPTCHA isn't one: it only shows a CHALLENGE, if any, after Submit)
  const CAPTCHA = 'iframe[src*="recaptcha/api2/anchor"]:not([src*="size=invisible"]), iframe[src*="recaptcha/enterprise/anchor"]:not([src*="size=invisible"]), iframe[src*="hcaptcha.com"]:not([src*="frame=challenge"]):not([src*="size=invisible"]), iframe[src*="challenges.cloudflare.com"], .g-recaptcha:not([data-size="invisible"]), .h-captcha:not([data-size="invisible"]), .cf-turnstile';
  const CHALLENGE = 'iframe[src*="recaptcha/api2/bframe"], iframe[src*="recaptcha/enterprise/bframe"], iframe[src*="hcaptcha.com"][src*="frame=challenge"]';
  // where a CAPTCHA puts its answer once the person has solved it (read only: the extension never fills these)
  const TOKEN = 'textarea[name="g-recaptcha-response"], input[name="g-recaptcha-response"], textarea[name="h-captcha-response"], input[name="h-captcha-response"], input[name="cf-turnstile-response"]';
  const WAIT_MINUTES = 10; // as background.js
  const solved = () => [...document.querySelectorAll(TOKEN)].some((t) => (t.value || '').length > 20);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const shown = (el) => {
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return r.width > 20 && r.height > 20 && st.visibility !== 'hidden' && st.display !== 'none' && Number(st.opacity) > 0.1;
  };
  const anyShown = (sel) => [...document.querySelectorAll(sel)].some(shown);
  const report = (auto, status, reason = '') => send({ type: 'auto-result', id: auto.matchId, status, reason });
  const say = (html) => (state.data ? showReport(html) : panel(html));
  function stopFor(auto, reason) {
    say(`<div class="bad"><b>🤖 Left for you:</b> ${esc(reason)}</div><div class="m">Finish this application here and click Submit. Job Collector goes on with the next job.</div>`);
    return report(auto, 'needs', reason);
  }

  // ⏸ the person's turn (a CAPTCHA): the run waits, background.js brings this tab to the front
  let waitSkip = null;
  /** Waits up to WAIT_MINUTES for `ready()`: 'ok', 'done' (the site confirmed: the person submitted), 'skip' or 'timeout'. */
  async function waitForPerson(auto, reason, ready) {
    let skipped = false;
    waitSkip = () => { skipped = true; };
    state.waiting = auto.matchId; // a Submit the person clicks meanwhile is followed up (watchButtons)
    say(`<div class="warn"><b>⏸ Paused for you:</b> ${esc(reason)}</div>
      <div class="m">Job Collector goes on by itself once it's solved: it fills anything new and submits. The other jobs wait.</div>
      <div class="b"><button class="a" data-act="auto-skip">Skip: I'll finish this one myself</button></div>`);
    send({ type: 'auto-wait', id: auto.matchId, reason });
    let out = 'timeout';
    const since = mark();
    for (const end = Date.now() + WAIT_MINUTES * 60000; Date.now() < end;) {
      await sleep(1000);
      if (skipped) { out = 'skip'; break; }
      if (confirmedSince(since)) { out = 'done'; break; }
      if (ready()) { out = 'ok'; break; }
    }
    waitSkip = null;
    state.waiting = null;
    if (out === 'ok') send({ type: 'auto-resume', id: auto.matchId });
    return out;
  }
  const waitStop = (auto, out) => (out === 'done' ? applied(auto) : stopFor(auto, out === 'skip'
    ? 'You took over this one.'
    : `The CAPTCHA wasn't solved within ${WAIT_MINUTES} minutes.`));
  function applied(auto) {
    sessionStorage.removeItem(AUTO_FLAG);
    panel('<p class="ok">🤖 ✓ Application sent. Marked applied in Job Collector; going on with the next job.</p>', 'applied');
    return report(auto, 'applied');
  }

  // some job pages show the form only after their own "Apply" button
  async function openForm() {
    const b = [...document.querySelectorAll('a, button')].find((x) => shown(x) && /^\s*apply( for this (job|position|role)| now)?\s*$/i.test(x.textContent || ''));
    if (!b) return false;
    b.click();
    return waitForForm(10000);
  }
  function submitButton() {
    const ok = (b) => shown(b) && !b.disabled && !host?.contains(b);
    const label = (b) => `${b.textContent || ''} ${b.value || ''} ${b.getAttribute('aria-label') || ''}`.trim();
    const all = [...document.querySelectorAll('button, input[type="submit"]')].filter(ok);
    return all.find((b) => b.type === 'submit' && /submit|send|apply/i.test(label(b)))
      || all.find((b) => /^(submit( (your )?application)?|send application|apply|submit & apply)$/i.test(label(b)))
      || all.find((b) => b.type === 'submit' && b.closest('form')?.querySelector('input[type="file"], input[type="email"]'));
  }
  const invalid = () => [...document.querySelectorAll('[aria-invalid="true"]')].filter(shown);

  let countdownDone = null;
  /** Count down `secs` in the panel: true = submit, false = the person stopped it. */
  function countdown(secs) {
    return new Promise((resolve) => {
      let left = secs;
      const finish = (go) => { clearInterval(timer); countdownDone = null; resolve(go); };
      countdownDone = finish;
      const draw = () => showReport(`<div class="ok"><b>🤖 Submitting in ${left} s.</b> Everything required is filled and the resume is attached.</div>
        <div class="b"><button class="a pri" data-act="auto-now">Submit now</button><button class="a" data-act="auto-stop">Stop: I'll finish it</button></div>`);
      draw();
      const timer = setInterval(() => { left -= 1; if (left <= 0) finish(true); else draw(); }, 1000);
    });
  }

  /** Fills again (questions that show up later, and the saved answers for them); the report adds up. */
  async function refill(files) {
    const more = JCFill.fillPage(document, state.data, { ...files, attached: state.report.files.length > 0 });
    await JCFill.fillCombos(document, state.data, more);
    state.report = { ...more, filled: [...state.report.filled, ...more.filled], learned: [...state.report.learned, ...more.learned], files: [...state.report.files, ...more.files] };
    showReport();
    await smartFill();
    await checkUploads();
  }
  /** Why the form can't be sent yet ('' = it can). */
  function notReady() {
    if (state.report.todo.length) return `${state.report.todo.length} required question${state.report.todo.length === 1 ? '' : 's'} it couldn't answer (orange outline). Your answers are remembered for next time.`;
    if (JCFill.asksResume(document) && !JCFill.attached(document, state.files?.resume?.name)) return 'The resume couldn\'t be attached to this form.';
    if (!submitButton()) return 'No Submit button found.';
    return '';
  }

  async function autoSubmit(auto, files) {
    if (state.data.match.id !== auto.matchId || state.data.guess) return stopFor(auto, 'This page doesn\'t match the queued job.');
    // never a second application: marked applied (by hand, another run or another tab) since the run started
    if (!['new', 'saved'].includes(state.data.match.status)) return stopFor(auto, `Already marked ${state.data.match.status} in Job Collector: not sent again.`);
    await sleep(2000); // questions that show up after the resume is attached
    await refill(files);
    const why = notReady();
    if (why) return stopFor(auto, why);
    let secs = auto.countdown;
    if (anyShown(CAPTCHA) && !solved()) {
      const out = await waitForPerson(auto, 'This form has a CAPTCHA: solve it here (just the CAPTCHA, not Submit).', () => solved() || !anyShown(CAPTCHA));
      if (out !== 'ok') return waitStop(auto, out);
      await refill(files); // anything the form added meanwhile
      const still = notReady();
      if (still) return stopFor(auto, still);
      secs = Math.min(secs, 3); // a solved CAPTCHA expires after about 2 minutes
    }
    if (!(await countdown(secs))) {
      // the person clicked the site's Submit during the countdown: theirs is followed up, never a second one
      if (state.personSince) return afterSubmit(auto, state.personSince);
      return stopFor(auto, 'You stopped it.');
    }
    const since = mark();
    sessionStorage.setItem(AUTO_FLAG, JSON.stringify({ id: auto.matchId, ...since }));
    state.autoClick = true; // our own click: not the person's Submit (watchButtons)
    submitButton()?.click();
    state.autoClick = false;
    return afterSubmit(auto, since);
  }

  /**
   * After Submit (this page, or the next one if the site moved on): the site's confirmation, a CAPTCHA or errors. No
   * confirmation within the time: "needs you", but this tab keeps watching (lateWatch) and a confirmation that comes
   * later still marks the job applied.
   */
  async function afterSubmit(auto, since) {
    const needs = (reason) => { sessionStorage.removeItem(AUTO_FLAG); lateWatch(auto.matchId, since); return stopFor(auto, reason); };
    let limit = 30; // seconds for the site to confirm
    for (let t = 0; t < limit; t++) {
      await sleep(1000);
      if (confirmedSince(since)) return applied(auto);
      if (anyShown(CHALLENGE) || (anyShown(CAPTCHA) && !solved() && !invalid().length && t >= 2)) {
        const out = await waitForPerson(auto, 'A CAPTCHA appeared after Submit: solve it here.', () => !anyShown(CHALLENGE) && (solved() || !anyShown(CAPTCHA)));
        if (out !== 'ok') { sessionStorage.removeItem(AUTO_FLAG); return waitStop(auto, out); }
        // the site usually sends by itself now; if it doesn't, the person clicks Submit (never twice by the extension)
        say('<div class="ok"><b>🤖 Thanks!</b> Waiting for the site to send the application…</div><div class="m">Nothing happening? Click the site\'s Submit button.</div>');
        t = 0;
        limit = 90; // time for the person's own click, too
        continue;
      }
      if (t >= 4 && invalid().length) return needs('The site flagged some answers after Submit: fix them in this tab and submit again.');
    }
    return needs('No confirmation from the site after Submit: check this tab.');
  }

  // a job sent (by the run or the person) whose confirmation hasn't shown yet: watched for LATE_MINUTES more, here and
  // on the page the site moves to (sessionStorage), then marked applied if the site confirms
  const LATE = 'jc-late-confirm';
  const LATE_MINUTES = 15;
  function lateWatch(id, since) {
    const late = { id, ...(since || mark()), until: Date.now() + LATE_MINUTES * 60000 };
    sessionStorage.setItem(LATE, JSON.stringify(late));
    watchLate(late);
  }
  let lateTimer = null;
  function watchLate(late) {
    clearInterval(lateTimer);
    lateTimer = setInterval(async () => {
      if (Date.now() > late.until) { clearInterval(lateTimer); sessionStorage.removeItem(LATE); return; }
      if (!confirmedSince(late)) return;
      clearInterval(lateTimer);
      sessionStorage.removeItem(LATE);
      const r = await send({ type: 'auto-result', id: late.id, status: 'applied', reason: 'The site confirmed it after the time was up.' });
      // not a run's job (any more): marked applied all the same
      if (!r.data?.handled) await send({ type: 'applied', id: late.id, confirmed: true });
      panel('<p class="ok">✓ The site confirmed the application: marked applied in Job Collector.</p>', 'applied');
    }, 2000);
  }

  // ------------------------------------------------------------ remembering the person's own answers
  /** Send the answers the person typed to Job Collector (kept on the profile). { saved } or { error }. */
  async function learn() {
    if (!state.data || !state.cfg.learn) return { saved: 0 };
    const answers = JCFill.collectAnswers(document, touched);
    if (!answers.length) return { saved: 0 };
    const sent = [...touched];
    touched.clear(); // a click on Submit also fires the form's submit event: send once
    const r = await send({ type: 'learn', id: state.data.match.id, answers, ...pageCtx() });
    if (!r.ok) { for (const el of sent) touched.add(el); return { error: r.error }; }
    state.remembered += r.data.saved;
    state.lastRemembered = answers.map((a) => a.label);
    if (r.data.learned) {
      // the answers worked out for this job before stay; the person's own come last, so they win
      const fresh = new Set(r.data.learned.map((a) => a.q));
      state.data.learned = [...(state.data.learned || []).filter((a) => !fresh.has(a.q)), ...r.data.learned];
    }
    return { saved: r.data.saved };
  }
  /** 💾 Remember now, then fill every other empty field on the page that asks the same question. */
  async function remember() {
    const r = await learn();
    if (!r.saved || !state.report) return;
    chain = chain.then(async () => {
      const more = JCFill.fillPage(document, state.data, {});
      addReport(more);
      showReport(`<div class="m"><span class="ok">💾 Remembered ${esc(state.lastRemembered.slice(0, 3).map((l) => `"${l.length > 40 ? `${l.slice(0, 38)}…` : l}"`).join(', '))}${state.lastRemembered.length > 3 ? '…' : ''}</span>: filled in by itself from now on${more.learned.length ? `, and ${more.learned.length} more here` : ''}.</div>`);
    }).catch(() => {});
  }
  // the page a request is about when it isn't a job in the queue (the server reads its job and company from it)
  const pageCtx = () => (state.data?.page ? { url: location.href, title: document.title, company: state.data.match.company } : {});
  function addReport(more) {
    const r = state.report;
    r.filled.push(...more.filled);
    r.learned.push(...more.learned);
    r.files.push(...more.files);
    r.skipped = Math.max(r.skipped, more.skipped);
    r.uploads = [...(r.uploads || []), ...(more.uploads || [])];
    r.todo = JCFill.requiredLeft(document);
  }

  // ------------------------------------------------------------ questions that show up later
  // the next step of a form, "If yes, please explain…", an added "Work experience" block: filled as they appear
  const seen = new WeakSet();
  const FIELDS = 'input:not([type="hidden"]), textarea, select';
  const markSeen = () => { for (const el of document.querySelectorAll(FIELDS)) seen.add(el); };
  let watching = false;
  let moreTimer;
  let refills = 0;
  function watchNewFields() {
    markSeen();
    if (watching) return;
    watching = true;
    new MutationObserver((list) => {
      if (list.every((m) => host && (host === m.target || host.contains(m.target)))) return; // our own panel
      clearTimeout(moreTimer);
      moreTimer = setTimeout(() => {
        if (!state.data || refills >= 30) return;
        const fresh = [...document.querySelectorAll(FIELDS)].filter((el) => !seen.has(el) && !host?.contains(el));
        if (!fresh.length) return;
        refills++;
        chain = chain.then(fillMore).catch(() => {});
      }, 1200);
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
  async function fillMore() {
    markSeen();
    addReport(JCFill.fillPage(document, state.data, state.files || {}));
    await JCFill.fillCombos(document, state.data, state.report);
    await smartFill();
    await checkUploads();
    markSeen();
    showReport();
  }

  // ------------------------------------------------------------ Submit / Next (clicked by the person)
  const KEY = () => `jc-submitted:${state.data?.match.id}`;
  const STEP = /submit|send application|apply now|complete application|\bnext\b|continue|save|review/i;
  function watchButtons() {
    if (watchButtons.on) return;
    watchButtons.on = true;
    const onStep = (isSubmit) => {
      if (!state.data || state.autoClick) return;
      learn(); // before the page moves on (the extension's service worker finishes the request)
      // 🤖 paused on a CAPTCHA and the person clicked Submit themselves: the next page is followed up like an automatic Submit
      if (isSubmit && state.waiting) { sessionStorage.setItem(AUTO_FLAG, JSON.stringify({ id: state.waiting, ...mark() })); return; }
      // 🤖 the countdown is on and the person clicked Submit: the countdown stops and their Submit is followed up
      if (isSubmit && countdownDone && state.cfg.auto) {
        state.personSince = mark();
        sessionStorage.setItem(AUTO_FLAG, JSON.stringify({ id: state.cfg.auto.matchId, ...state.personSince }));
        countdownDone(false);
        return;
      }
      // the person's own Submit (a job a run left for them included): marked applied once the site confirms
      if (isSubmit && (state.cfg.markApplied || state.cfg.auto) && !state.data.page && !state.data.guess) {
        sessionStorage.setItem(KEY(), JSON.stringify({ id: state.data.match.id, ...mark() }));
        confirmSoon();
      }
    };
    document.addEventListener('click', (e) => {
      if (!e.isTrusted) return; // the run's own Submit is followed up by afterSubmit()
      const b = e.target.closest?.('button, input[type="submit"], [role="button"]');
      if (!b || host?.contains(b)) return;
      const label = `${b.textContent || ''} ${b.value || ''} ${b.getAttribute('aria-label') || ''}`;
      if (!(b.type === 'submit' || STEP.test(label))) return;
      onStep(b.type === 'submit' || /submit|send application|apply now|complete application/i.test(label));
    }, true);
    document.addEventListener('submit', (e) => { if (e.isTrusted) onStep(true); }, true); // Enter in a field
  }
  // the person's Submit: the confirmation is looked for every 2 s for a minute (uploads can take a while), and on the
  // page the site moves to; after that, lateWatch() keeps an eye on it
  let confirmTimer = null;
  function confirmSoon() {
    clearInterval(confirmTimer);
    let n = 0;
    confirmTimer = setInterval(async () => {
      if (await confirmIfDone()) { clearInterval(confirmTimer); return; }
      if (++n >= 30) {
        clearInterval(confirmTimer);
        const k = Object.keys(sessionStorage).find((x) => x.startsWith('jc-submitted:'));
        if (k) { const sub = readSubmitted(k); sessionStorage.removeItem(k); if (sub) lateWatch(sub.id, sub); }
      }
    }, 2000);
  }
  const readSubmitted = (k) => {
    const v = sessionStorage.getItem(k);
    try { return JSON.parse(v); } catch { return v ? { id: v } : null; } // older versions kept the id only
  };
  /** The site confirmed the person's Submit: the job is marked applied. True when done. */
  async function confirmIfDone() {
    const k = (state.data && sessionStorage.getItem(KEY()) != null && KEY()) || Object.keys(sessionStorage).find((x) => x.startsWith('jc-submitted:'));
    const sub = k && readSubmitted(k);
    if (!sub?.id || !confirmedSince(sub.url ? sub : null)) return false;
    sessionStorage.removeItem(k);
    const r = await send({ type: 'applied', id: sub.id, confirmed: true });
    panel(r.ok ? `<p class="ok">✓ Application sent. Marked applied in your Job Collector queue.${r.data?.queued ? ' (Job Collector can\'t be reached right now: it is told as soon as it can.)' : ''}</p>` : `<p class="bad">${esc(r.error)}</p>`, r.ok ? 'applied' : 'error', r.error);
    return true;
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'jc-fill') { run(true); reply({ ok: true }); }
    // a button in the sidebar (sent to the frame that holds the form)
    if (msg?.type === 'jc-act' && lastHtml) { act(msg.act, {}); reply({ ok: true }); }
    // floating: the toolbar icon was clicked (only the frame that has the report answers)
    if (msg?.type === 'jc-show' && lastHtml) { folded = false; drawBox(); reply({ ok: true }); }
  });
  // a confirmation page after Submit (same tab, same site): mark the job applied
  if (window.top === window && Object.keys(sessionStorage).some((k) => k.startsWith('jc-submitted:'))) confirmSoon();
  // a sent job still waiting for its confirmation (lateWatch)
  if (window.top === window && sessionStorage.getItem(LATE)) {
    try { watchLate(JSON.parse(sessionStorage.getItem(LATE))); } catch { sessionStorage.removeItem(LATE); }
  }
  // 🤖 the page the site moved to after an automatic Submit
  const submitted = window.top === window && sessionStorage.getItem(AUTO_FLAG);
  if (submitted) {
    send({ type: 'config' }).then((c) => {
      let flag = {};
      try { flag = JSON.parse(submitted); } catch { /* broken */ }
      if (c.ok && flag.id && c.data.auto?.matchId === flag.id) afterSubmit(c.data.auto, flag.url ? flag : null);
      else {
        sessionStorage.removeItem(AUTO_FLAG);
        // the run moved on meanwhile (its time was up): a confirmation here still counts
        if (flag.id) lateWatch(flag.id, flag.url ? flag : null);
      }
    });
  }
  run(false);
})();
