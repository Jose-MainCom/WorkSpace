// Job Collector Autofill: finds the fields of a job application form and fills them in. Loaded before content.js
// (and in node by test/extension-fill.test.js, which tests `keyFor`). Sets globalThis.JCFill.
//
// Rules: never overwrite what is already filled; never touch voluntary self-identification questions (gender, race,
// veteran, disability…), consent checkboxes or the Submit button. The person checks the form and submits it.
//
// Learned answers: what the person types into questions the rules don't know is sent to Job Collector (content.js,
// on Submit / Next or "Remember"), kept on the profile and filled the next time a form asks the same question
// (same wording once `normQuestion` has dropped case, punctuation, "required" and the company's name).

(() => {
  if (globalThis.JCFill) return;

  // first match wins; `not` excludes look-alikes ("company name" is not the candidate's name)
  const RULES = [
    { key: 'skip', re: /gender|\brace\b|ethnic|hispanic|latino|veteran|disabilit|pronoun|sexual orientation|transgender|date of birth|\bage\b|social security|\bssn\b|criminal|convicted/ },
    { key: 'firstName', re: /first[\s_-]*name|given[\s_-]*name|\bfname\b|preferred first/ },
    { key: 'lastName', re: /last[\s_-]*name|family[\s_-]*name|surname|\blname\b/ },
    { key: 'email', re: /e-?mail/ },
    { key: 'phone', re: /phone|mobile|\bcell\b|telephone/ },
    { key: 'linkedin', re: /linked\s?in/ },
    { key: 'github', re: /github/ },
    { key: 'portfolio', re: /portfolio|personal (web)?site|\bwebsite\b|\bblog\b|other (url|link|website)|\burl\b/ },
    { key: 'sponsorship', re: /sponsor/ },
    { key: 'workAuthorization', re: /authori[sz]ed to work|legally (authorized|eligible|able|permitted) to work|work authori[sz]ation|eligible to work|right to work|work permit/ },
    { key: 'relocate', re: /relocat/ },
    { key: 'coverLetter', re: /cover[\s_-]*letter|motivation(al)? letter|letter of motivation/ },
    { key: 'whyThisJob', re: /why (do you want|are you interested|are you applying|this (role|job|position|company)|us\b|join|work (at|for|with))|what (interests|excites|attracts) you|why .{0,40}\b(join|work at|work for)\b/ },
    { key: 'salary', re: /salary|compensation|pay (expectation|range)|desired pay|expected pay|rate expectation/ },
    { key: 'notice', re: /notice period|start date|available to start|earliest (possible )?start|when (can|could) you start|availability/ },
    { key: 'yearsExperience', re: /years of (professional |relevant |work )?experience|how many years/ },
    { key: 'currentCompany', re: /current (company|employer)|most recent (company|employer)|present employer/ },
    { key: 'currentTitle', re: /current (job |role )?title|current (role|position)|most recent (job )?title/ },
    { key: 'fullName', re: /full[\s_-]*name|legal name|your name|candidate name|^name\b|\bname\s*\*?$/, not: /company|employer|school|university|college|reference|manager|recruiter|referr|emergency|user ?name|file ?name|\bpreferred\b/ },
    { key: 'location', re: /location|current city|where are you (based|located)|city|address|where do you live/, not: /relocat|office location|willing/ },
  ];
  const YES_NO = new Set(['sponsorship', 'workAuthorization', 'relocate']);
  // never remembered, even when the person types them (identity documents, money, passwords, one-time codes)
  const NEVER_LEARN = /password|passcode|captcha|verification code|one[- ]time|\botp\b|passport (number|no\b|#|id)|licen[cs]e (number|no\b|#)|\bbank\b|routing|account number|card number|credit card|\biban\b|tax (id|number)|\bssn\b|social security|national (id|insurance)|date of birth|birth ?date|signature/;

  /**
   * A question's wording for remembering its answer: lower case, no punctuation, no "required" / "optional" / "*",
   * and the company's name replaced by {company} ("Why Acme?" and "Why Birch?" are the same question). Same function
   * in src/apply-lookup.js (test/extension-fill.test.js checks they agree).
   */
  function normQuestion(text, company = '') {
    let t = String(text || '').toLowerCase();
    const c = String(company || '').toLowerCase().trim();
    if (c.length >= 2) t = t.split(c).join(' {company} ');
    return t.replace(/\((required|optional)\)|\b(required|optional)\b|\*/g, ' ')
      .replace(/[^\p{L}\p{N}{}+#]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  }

  /** The field a label means ('skip' = leave it alone), or null. `text` is the label, name, placeholder… lower-cased. */
  function keyFor(text) {
    const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    if (!t) return null;
    for (const r of RULES) if (r.re.test(t) && !(r.not && r.not.test(t))) return r.key;
    return null;
  }

  // ------------------------------------------------------------ reading the page
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  // a CAPTCHA's answer field (reCAPTCHA, hCaptcha, Turnstile): never filled, counted or remembered
  const isCaptcha = (el) => /captcha|turnstile/i.test(`${el.name || ''} ${el.id || ''}`);
  const visible = (el) => {
    if (el.type === 'hidden' || isCaptcha(el)) return false;
    const r = el.getBoundingClientRect();
    const st = getComputedStyle(el);
    return st.visibility !== 'hidden' && st.display !== 'none' && (r.width > 0 || r.height > 0);
  };
  const byIds = (doc, ids) => clean(String(ids || '').split(/\s+/).map((id) => doc.getElementById(id)?.textContent || '').join(' '));

  /** The question an input belongs to: its label, aria-label(ledby), the question container's label, placeholder, name, id. */
  function describe(el) {
    const doc = el.ownerDocument;
    const parts = [];
    if (el.id) {
      const l = doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (l) parts.push(l.textContent);
    }
    const wrap = el.closest('label');
    if (wrap) parts.push(wrap.textContent);
    parts.push(el.getAttribute('aria-label'), byIds(doc, el.getAttribute('aria-labelledby')));
    const box = el.closest('fieldset, [role="group"], [role="radiogroup"], .field, .application-question, .application-field, [class*="question" i], [class*="field" i], [data-automation-id*="formField" i], li');
    if (box) {
      const q = box.querySelector('legend, label, [class*="label" i], [class*="question-text" i], h3, h4');
      if (q && !q.contains(el)) parts.push(q.textContent);
    }
    parts.push(el.getAttribute('placeholder'), el.getAttribute('name'), el.id, el.getAttribute('autocomplete'), el.getAttribute('data-automation-id'));
    return clean(parts.filter(Boolean).join(' | ')).slice(0, 400);
  }
  // radios: the question is the group's, not the option's ("Yes")
  function groupQuestion(el) {
    const box = el.closest('fieldset, [role="radiogroup"], [role="group"], .field, .application-question, [class*="question" i], li');
    const q = box?.querySelector('legend, [class*="label" i], [class*="question" i], label');
    return clean([q?.textContent, el.getAttribute('name')].filter(Boolean).join(' | '));
  }
  /** The question as a person reads it (label, aria-label, the question box's label, placeholder), for learning. */
  function questionText(el) {
    const doc = el.ownerDocument;
    if (el.type === 'radio' || el.type === 'checkbox') {
      const box = el.closest('fieldset, [role="radiogroup"], [role="group"], .field, .application-question, [class*="question" i], li');
      const q = box?.querySelector('legend, [class*="label" i], [class*="question" i], label');
      return clean(q && !q.contains(el) ? q.textContent : '') || clean(el.getAttribute('name'));
    }
    const l = el.id && doc.querySelector(`label[for="${CSS.escape(el.id)}"]`);
    if (l) return clean(l.textContent);
    const wrap = el.closest('label');
    if (wrap) return clean([...wrap.childNodes].filter((n) => !n.contains?.(el) && n.tagName !== 'SELECT').map((n) => n.textContent).join(' '));
    const aria = clean(el.getAttribute('aria-label') || byIds(doc, el.getAttribute('aria-labelledby')));
    if (aria) return aria;
    const box = el.closest('fieldset, [role="group"], .field, .application-question, .application-field, [class*="question" i], [class*="field" i], [data-automation-id*="formField" i], li');
    const q = box?.querySelector('legend, label, [class*="label" i], [class*="question-text" i], h3, h4');
    if (q && !q.contains(el)) return clean(q.textContent);
    return clean(el.getAttribute('placeholder') || el.getAttribute('name'));
  }
  const optionText = (el) => clean(el.closest('label')?.textContent || el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id || '')}"]`)?.textContent || el.value);

  // ------------------------------------------------------------ writing values the way a person would (React-safe)
  function setValue(el, v) {
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
    el.focus();
    if (setter) setter.call(el, v); else el.value = v;
    for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, { bubbles: true }));
    el.blur();
  }
  function chooseOption(sel, want, yesNo) {
    const opts = [...sel.options].filter((o) => o.value !== '' && !/^(select|choose|please|--)/i.test(clean(o.textContent)));
    const w = String(want).toLowerCase();
    const o = yesNo
      ? opts.find((x) => new RegExp(`^\\s*${w}\\b`, 'i').test(x.textContent))
      : opts.find((x) => clean(x.textContent).toLowerCase() === w) || opts.find((x) => clean(x.textContent).toLowerCase().includes(w));
    if (!o) return false;
    sel.value = o.value;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }
  function setFile(input, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input.files = dt.files;
    for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, { bubbles: true }));
  }

  const textValue = (key, f) => {
    if (YES_NO.has(key)) return f[key] ? (f[key] === 'yes' ? 'Yes' : 'No') : '';
    return f[key] || '';
  };

  /**
   * Fill the form(s) in `doc` with `data` (from GET /api/me/autofill). `files`: { resume: File, coverLetter: File }.
   * Returns { filled: [key…], files: [name…], todo: [required fields left empty], skipped: count of personal questions }.
   */
  // what the extension itself put in each field (a field the person then leaves as it is isn't "learned")
  const putByUs = new WeakMap();

  function fillPage(doc, data, files = {}) {
    const f = data.fields;
    const company = data.match?.company || '';
    const out = { filled: [], learned: [], files: [], todo: [], skipped: 0, stale: 0 };
    const mark = (el, ok) => { el.style.outline = ok ? '2px solid #22c55e' : '2px solid #f59e0b'; el.style.outlineOffset = '1px'; };
    const learned = new Map((data.learned || []).map((a) => [a.q, a]));
    // a saved answer for this question; one that names another company ("I'd love to join Acme") isn't reused
    const saved = (el) => {
      const a = learned.get(normQuestion(questionText(el), company));
      if (!a) return null;
      const other = String(a.company || '').toLowerCase().trim();
      if (other.length >= 2 && other !== company.toLowerCase().trim() && a.value.toLowerCase().includes(other)) { out.stale++; return null; }
      return a;
    };

    // text fields and selects
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'password', 'search', 'image', 'reset'].includes(type) || el.disabled || el.readOnly || !visible(el)) continue;
      const key = keyFor(describe(el));
      if (key === 'skip') { out.skipped++; continue; }
      const isSelect = el.tagName === 'SELECT';
      if (isSelect ? el.value && el.selectedIndex > 0 : el.value.trim()) continue; // never overwrite
      if (!isSelect && el.getAttribute('role') === 'combobox' && key !== 'location') continue; // custom dropdowns: the person picks
      // the person's own answer to this question beats the rules
      const a = saved(el);
      if (a && (isSelect ? chooseOption(el, a.value, false) : (setValue(el, a.value), true))) {
        putByUs.set(el, isSelect ? el.value : a.value);
        out.learned.push(a.label || a.q);
        mark(el, true);
        continue;
      }
      if (!key) continue;
      if (isSelect) {
        const v = YES_NO.has(key) ? f[key] : textValue(key, f);
        if (v && chooseOption(el, v, YES_NO.has(key))) { putByUs.set(el, el.value); out.filled.push(key); mark(el, true); }
        continue;
      }
      const v = textValue(key, f);
      if (!v) continue;
      setValue(el, v);
      putByUs.set(el, v);
      out.filled.push(key);
      mark(el, true);
    }

    // yes/no radio questions
    const groups = new Map();
    for (const r of doc.querySelectorAll('input[type="radio"]')) if (r.name && visible(r)) groups.set(r.name, [...(groups.get(r.name) || []), r]);
    for (const radios of groups.values()) {
      if (radios.some((r) => r.checked)) continue;
      const key = keyFor(groupQuestion(radios[0]));
      if (key === 'skip') { out.skipped++; continue; }
      const a = saved(radios[0]);
      const mine = a && radios.find((r) => optionText(r).toLowerCase() === a.value.toLowerCase());
      if (mine) { mine.click(); putByUs.set(mine, a.value); out.learned.push(a.label || a.q); continue; }
      if (!YES_NO.has(key) || !f[key]) continue;
      const pick = radios.find((r) => new RegExp(`^\\s*${f[key]}\\b`, 'i').test(optionText(r)));
      if (pick) { pick.click(); putByUs.set(pick, optionText(pick)); out.filled.push(key); }
    }

    // files: the resume, and a cover letter where there's a file field for it but no text box
    for (const input of doc.querySelectorAll('input[type="file"]')) {
      if (input.files?.length) continue;
      const what = describe(input).toLowerCase();
      const isCover = /cover/.test(what);
      const file = isCover ? files.coverLetter : /resume|r[ée]sum[ée]|\bcv\b|curriculum/.test(what) || !files.attached ? files.resume : null;
      if (!file) continue;
      try { setFile(input, file); out.files.push(file.name); if (!isCover) files.attached = true; } catch { /* the site blocks it: the person attaches it */ }
    }

    // required fields still empty: show them
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset'].includes(type) || !visible(el)) continue;
      const required = el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(clean(describe(el).split(' | ')[0]));
      if (!required) continue;
      const empty = type === 'radio' || type === 'checkbox'
        ? !doc.querySelector(`input[name="${CSS.escape(el.name)}"]:checked`) : type === 'file' ? !el.files?.length : !String(el.value || '').trim();
      if (empty && !out.todo.includes(el.name || el.id)) { out.todo.push(el.name || el.id || describe(el).slice(0, 40)); mark(el, false); }
    }
    return out;
  }

  /**
   * The answers the person gave themselves, to remember: `touched` = fields they typed in or picked (trusted input
   * events, content.js). Personal questions, passwords, ID numbers, bank details, files, checkboxes and custom
   * dropdowns are left out. Returns [{ label, kind: text|select|radio, value }].
   */
  function collectAnswers(doc, touched) {
    const out = new Map();
    for (const el of touched) {
      if (!el.isConnected || el.disabled) continue;
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'file', 'password', 'search', 'image', 'reset'].includes(type) || isCaptcha(el)) continue;
      if (el.tagName !== 'SELECT' && el.getAttribute('role') === 'combobox') continue;
      const label = questionText(el);
      const all = `${label} | ${describe(el)}`.toLowerCase();
      if (!label || keyFor(all) === 'skip' || NEVER_LEARN.test(all)) continue;
      let kind = 'text';
      let value;
      if (type === 'radio') {
        const on = el.name ? doc.querySelector(`input[type="radio"][name="${CSS.escape(el.name)}"]:checked`) : el.checked && el;
        kind = 'radio';
        value = on ? optionText(on) : '';
      } else if (el.tagName === 'SELECT') {
        const o = el.options[el.selectedIndex];
        kind = 'select';
        value = o && o.value !== '' && !/^(select|choose|please|--)/i.test(clean(o.textContent)) ? clean(o.textContent) : '';
      } else value = String(el.value || '').trim();
      if (!value || value.length > 3000) continue;
      const ours = putByUs.get(type === 'radio' ? doc.querySelector(`input[type="radio"][name="${CSS.escape(el.name || '')}"]:checked`) || el : el);
      if (ours != null && String(ours) === (el.tagName === 'SELECT' ? el.value : value)) continue; // left as we filled it
      const shown = label.replace(/\s*(\*|\((required|optional)\))\s*$/i, '').trim() || label;
      out.set(label.toLowerCase(), { label: shown.slice(0, 300), kind, value });
    }
    return [...out.values()];
  }

  // ------------------------------------------------------------ 🤖 automatic applying: which forms
  // One-page application forms that need no account: Greenhouse, Lever, Ashby, Workable. (Workday, SmartRecruiters…
  // have sign-ups and several steps: those are filled for the person, who submits.) Also used by background.js.
  const AUTO_HOSTS = /^(boards|job-boards)\.greenhouse\.io$|^jobs\.lever\.co$|^jobs\.ashbyhq\.com$|^apply\.workable\.com$/;
  /** The application form's address for a posting on one of those, or '' (not applied to automatically). */
  function applyFormUrl(u) {
    let url;
    try { url = new URL(u); } catch { return ''; }
    if (url.protocol !== 'https:' || !AUTO_HOSTS.test(url.hostname)) return '';
    url.hash = '';
    const path = url.pathname.replace(/\/+$/, '');
    const host = url.hostname;
    if (host.endsWith('greenhouse.io')) return /^\/[^/]+\/jobs\/\d+$/.test(path) || (/\/embed\/job_app$/.test(path) && url.searchParams.get('token')) ? url.href : '';
    const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
    if (host === 'jobs.lever.co') {
      if (!new RegExp(`^/[^/]+/${uuid}(/apply)?$`, 'i').test(path)) return '';
      url.pathname = path.endsWith('/apply') ? path : `${path}/apply`;
    } else if (host === 'jobs.ashbyhq.com') {
      if (!new RegExp(`^/[^/]+/${uuid}(/application)?$`, 'i').test(path)) return '';
      url.pathname = path.endsWith('/application') ? path : `${path}/application`;
    } else {
      const m = path.match(/^(\/[^/]+)?\/j\/([A-Z0-9]{6,12})(\/apply)?$/i);
      if (!m) return '';
      url.pathname = `${m[1] || ''}/j/${m[2]}/apply/`;
    }
    return url.href;
  }

  globalThis.JCFill = { RULES, keyFor, describe, normQuestion, questionText, fillPage, collectAnswers, setValue, setFile, NEVER_LEARN, applyFormUrl };
})();
