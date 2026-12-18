// Job Collector Autofill, on a job application page: finds the job in the Job Collector queue, fills the form,
// attaches the tailored resume and shows what is left for the person to do. They check the form and click Submit
// themselves; after that the job can be marked applied in the queue.
//
// What the person types or picks themselves (trusted input events only, not the extension's own fills) is sent to
// Job Collector when they click Submit / Next / Continue / Save, or "Remember my answers": it is kept on the
// candidate's profile and filled in by itself the next time a form asks the same question.
//
// Runs by itself on company application forms (manifest content_scripts), or on any other page when the person
// clicks "Fill this page" in the extension's popup. Never on LinkedIn, Indeed, ZipRecruiter or Glassdoor.

(() => {
  if (globalThis.__jcLoaded) return;
  globalThis.__jcLoaded = true;

  const BLOCKED = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice)\.com$/i;
  const FORM_READY = 'input[type="email"], input[type="file"], input[name*="name" i], input[autocomplete="given-name"], textarea';
  const DONE_TEXT = /thank(s| you) for (applying|your application|your interest)|application (has been |was )?(submitted|received)|we('ve| have) received your application|application complete/i;
  const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: chrome.runtime.lastError?.message || 'No answer from the extension.' })));
  const state = { data: null, report: null, cfg: {}, remembered: 0 };
  // fields the person filled in themselves (the extension's own events aren't trusted, so they don't count)
  const touched = new Set();
  for (const type of ['input', 'change']) {
    document.addEventListener(type, (e) => {
      if (e.isTrusted && e.target?.matches?.('input, textarea, select')) touched.add(e.target);
    }, true);
  }

  // ------------------------------------------------------------ the panel (shadow DOM: the page's styles don't leak in)
  let host;
  function panel(html) {
    if (window.top !== window && !document.querySelector(FORM_READY)) return; // frames: only the one with the form
    if (!host) {
      host = document.createElement('div');
      host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;';
      host.attachShadow({ mode: 'open' });
      document.documentElement.appendChild(host);
    }
    host.shadowRoot.innerHTML = `<style>
      .p{width:340px;max-height:70vh;overflow:auto;font:13px/1.45 system-ui,sans-serif;color:#0f172a;background:#fff;border:1px solid #c7d2fe;border-top:4px solid #4f46e5;border-radius:10px;box-shadow:0 10px 30px rgba(15,23,42,.25);padding:12px 14px}
      h3{margin:0 0 6px;font-size:14px;display:flex;justify-content:space-between;align-items:center}
      .x{border:0;background:none;font-size:16px;cursor:pointer;color:#64748b}
      ul{margin:6px 0;padding-left:18px} li{margin:2px 0} .ok{color:#15803d} .warn{color:#a16207} .bad{color:#b91c1c} .m{color:#64748b;font-size:12px}
      .b{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px} button.a{border:1px solid #c7d2fe;background:#eef2ff;color:#3730a3;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit}
      button.a.pri{background:#4f46e5;color:#fff;border-color:#4f46e5}
    </style><div class="p" role="status"><h3>⚡ Job Collector <button class="x" data-x="close" aria-label="Close">✕</button></h3>${html}</div>`;
    host.shadowRoot.querySelector('[data-x="close"]').onclick = () => { host.remove(); host = null; };
    host.shadowRoot.querySelectorAll('[data-act]').forEach((b) => { b.onclick = () => act(b.dataset.act, b); });
  }
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const LABEL = {
    firstName: 'first name', lastName: 'last name', fullName: 'name', email: 'email', phone: 'phone', location: 'location', linkedin: 'LinkedIn',
    github: 'GitHub', portfolio: 'website', sponsorship: 'sponsorship', workAuthorization: 'work authorization', relocate: 'relocation',
    coverLetter: 'cover letter', whyThisJob: '"why this job"', salary: 'salary', notice: 'start date', yearsExperience: 'years of experience',
    currentCompany: 'current company', currentTitle: 'current title',
  };

  function showReport() {
    const { data: d, report: r } = state;
    const j = d.match;
    const warn = (j.check?.warnings || []).slice(0, 3).map((w) => `<li class="warn">${esc(w.text)}</li>`).join('');
    panel(`<div><b>${esc(j.title)}</b>${j.company ? ` · ${esc(j.company)}` : ''}</div>
      ${d.guess ? '<div class="m">Best guess: the job you opened last from your queue. Not this one? Close this and open the right job from Review &amp; apply.</div>' : ''}
      <ul>
        <li class="ok">✓ Filled ${r.filled.length} field${r.filled.length === 1 ? '' : 's'}${r.filled.length ? `: ${esc([...new Set(r.filled)].map((k) => LABEL[k] || k).join(', '))}` : ''}</li>
        ${r.learned.length ? `<li class="ok">✓ ${r.learned.length} from your saved answers: ${esc(r.learned.slice(0, 4).map((q) => `"${q.length > 40 ? `${q.slice(0, 38)}…` : q}"`).join(', '))}${r.learned.length > 4 ? '…' : ''}</li>` : ''}
        ${r.stale ? `<li class="m">${r.stale} saved answer${r.stale === 1 ? ' names' : 's name'} another company, so ${r.stale === 1 ? 'it was' : 'they were'} left for you.</li>` : ''}
        ${r.files.length ? `<li class="ok">✓ Attached ${esc(r.files.join(', '))}</li>` : `<li class="warn">${j.hasResume ? 'Attach the resume yourself (this form didn\'t take it)' : 'No tailored resume for this job: attach yours'}</li>`}
        ${r.todo.length ? `<li class="bad">⚠ ${r.todo.length} required field${r.todo.length === 1 ? '' : 's'} left for you (orange outline)</li>` : ''}
        ${r.skipped ? `<li class="m">Personal questions (gender, veteran status…) are left for you to answer or decline.</li>` : ''}
        ${warn}
      </ul>
      ${state.cfg.learn ? `<div class="m">${state.remembered ? `<span class="ok">💾 ${state.remembered} answer${state.remembered === 1 ? '' : 's'} remembered for next time.</span> ` : ''}Answer the rest yourself: Job Collector remembers what you type when you click Submit, Next or Continue, and fills it in next time.</div>` : ''}
      <div class="m"><b>Check everything, then click the site's Submit button yourself.</b></div>
      <div class="b"><button class="a" data-act="fill">Fill again</button>
        ${state.cfg.learn ? '<button class="a" data-act="learn">💾 Remember my answers</button>' : ''}
        ${j.status === 'applied' ? '<span class="ok">Applied ✓</span>' : '<button class="a pri" data-act="applied">✓ Mark applied</button>'}</div>`);
  }

  async function act(what, btn) {
    if (what === 'fill') run(true);
    if (what === 'learn') {
      btn.disabled = true;
      const r = await learn();
      if (r.error) { panel(`<p class="bad">${esc(r.error)}</p>`); return; }
      if (!r.saved) { btn.textContent = 'Nothing new to remember'; return; }
      showReport();
    }
    if (what === 'applied') {
      btn.disabled = true;
      const r = await send({ type: 'applied', id: state.data.match.id });
      if (r.ok) { state.data.match.status = 'applied'; showReport(); } else panel(`<p class="bad">${esc(r.error)}</p>`);
    }
  }

  // ------------------------------------------------------------ fill
  const b64File = (b64, name, type) => {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new File([bytes], name, { type });
  };
  const waitForForm = async (ms) => {
    for (let t = 0; t < ms; t += 500) {
      if (document.querySelector(FORM_READY)) return true;
      await new Promise((r) => setTimeout(r, 500));
    }
    return false;
  };

  // one run at a time (the popup's "Fill this page" can arrive while the automatic run is still going)
  let chain = Promise.resolve();
  const run = (manual = false) => { chain = chain.then(() => fill(manual)).catch(() => {}); return chain; };

  async function fill(manual) {
    if (BLOCKED.test(location.hostname)) {
      if (manual) panel('<p class="bad">This site forbids automated tools in its terms, so Job Collector doesn\'t fill it. Use the site\'s own saved profile (Easy Apply / Indeed Apply), or open the company\'s own application form.</p>');
      return;
    }
    const cfg = await send({ type: 'config' });
    if (!cfg.ok || !cfg.data.ready) { if (manual) panel(`<p class="bad">${esc(cfg.error || 'Set up the extension first: open its Options (server address and API token).')}</p>`); return; }
    state.cfg = cfg.data;
    if (!manual && !cfg.data.autoFill) return;
    if (!(await waitForForm(manual ? 3000 : 15000))) { if (manual) panel('<p>No application form on this page yet. Click the site\'s Apply button, then "Fill this page" again.</p>'); return; }
    try {
      const look = await send({ type: 'lookup', url: location.href });
      if (!look.ok) { if (manual || look.status !== 404) panel(`<p class="${look.status === 404 ? 'warn' : 'bad'}">${esc(look.error)}</p>`); return; }
      state.data = look.data;
      const files = {};
      if (look.data.match.hasResume) {
        const pdf = await send({ type: 'resume', id: look.data.match.id });
        if (pdf.ok) files.resume = b64File(pdf.data.b64, look.data.match.resumeFile, 'application/pdf');
      }
      if (look.data.fields.coverLetter) {
        files.coverLetter = new File([look.data.fields.coverLetter], look.data.match.resumeFile.replace(/-?Resume/, '-Cover-Letter').replace(/\.pdf$/, '.txt'), { type: 'text/plain' });
      }
      state.report = JCFill.fillPage(document, look.data, files);
      showReport();
      watchButtons();
    } catch (e) {
      panel(`<p class="bad">${esc(e.message)}</p>`);
    }
  }

  // ------------------------------------------------------------ remembering the person's own answers
  /** Send the answers the person typed to Job Collector (kept on the profile). { saved } or { error }. */
  async function learn() {
    if (!state.data || !state.cfg.learn) return { saved: 0 };
    const answers = JCFill.collectAnswers(document, touched);
    if (!answers.length) return { saved: 0 };
    const sent = [...touched];
    touched.clear(); // a click on Submit also fires the form's submit event: send once
    const r = await send({ type: 'learn', id: state.data.match.id, answers });
    if (!r.ok) { for (const el of sent) touched.add(el); return { error: r.error }; }
    state.remembered += r.data.saved;
    state.data.learned = r.data.learned || state.data.learned; // "Fill again" uses them too
    return { saved: r.data.saved };
  }

  // ------------------------------------------------------------ Submit / Next (clicked by the person)
  const KEY = () => `jc-submitted:${state.data?.match.id}`;
  const STEP = /submit|send application|apply now|complete application|\bnext\b|continue|save|review/i;
  function watchButtons() {
    if (watchButtons.on) return;
    watchButtons.on = true;
    const onStep = (isSubmit) => {
      if (!state.data) return;
      learn(); // before the page moves on (the extension's service worker finishes the request)
      if (isSubmit && state.cfg.markApplied) {
        sessionStorage.setItem(KEY(), state.data.match.id);
        setTimeout(confirmIfDone, 4000);
      }
    };
    document.addEventListener('click', (e) => {
      const b = e.target.closest?.('button, input[type="submit"], [role="button"]');
      if (!b || host?.contains(b)) return;
      const label = `${b.textContent || ''} ${b.value || ''} ${b.getAttribute('aria-label') || ''}`;
      if (!(b.type === 'submit' || STEP.test(label))) return;
      onStep(b.type === 'submit' || /submit|send application|apply now|complete application/i.test(label));
    }, true);
    document.addEventListener('submit', () => onStep(true), true); // Enter in a field
  }
  async function confirmIfDone() {
    const id = state.data?.match.id || Object.keys(sessionStorage).filter((k) => k.startsWith('jc-submitted:')).map((k) => sessionStorage.getItem(k))[0];
    if (!id || !DONE_TEXT.test(document.body?.innerText || '')) return;
    sessionStorage.removeItem(`jc-submitted:${id}`);
    const r = await send({ type: 'applied', id });
    panel(r.ok ? '<p class="ok">✓ Application sent. Marked applied in your Job Collector queue.</p>' : `<p class="bad">${esc(r.error)}</p>`);
  }

  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'jc-fill') { run(true); reply({ ok: true }); }
  });
  // a confirmation page after Submit (same tab, same site): mark the job applied
  if (Object.keys(sessionStorage).some((k) => k.startsWith('jc-submitted:'))) confirmIfDone();
  run(false);
})();
