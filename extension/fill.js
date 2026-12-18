// Job Collector Autofill: finds the fields of a job application form and fills them in. Loaded before content.js
// (and in node by test/extension-fill.test.js, which tests `keyFor`). Sets globalThis.JCFill.
//
// Rules: never overwrite what is already filled; never touch voluntary self-identification questions (gender, race,
// veteran, disability…), consent checkboxes or the Submit button. The person checks the form and submits it.
//
// Learned answers: what the person types into questions the rules don't know is sent to Job Collector (content.js,
// on Submit / Next or "Remember"), kept on the profile and filled the next time a form asks the same question
// (same wording once `normQuestion` has dropped case, punctuation, "required" and the company's name).
// Questions still empty after that (`openQuestions`) are answered by Job Collector (saved answers also when reworded,
// the resume, the AI service: src/form-answers.js) and filled by `applyAnswers` (violet outline).
// Files: hidden inputs inside upload boxes are read with the labels around them (`contextText`); boxes with no input
// get the file dropped on them (`dropZones`, `dropFile`).

(() => {
  if (globalThis.JCFill) return;

  // first match wins; `not` excludes look-alikes ("company name" is not the candidate's name)
  const RULES = [
    { key: 'skip', re: /gender|\brace\b|ethnic|hispanic|latino|veteran|disabilit|pronoun|sexual orientation|transgender|date of birth|\bage\b|social security|\bssn\b|criminal|convicted/ },
    // "Have you previously worked for Acme?" (No unless the resume names the company), "U.S. person" / deemed export rule
    { key: 'formerEmployee', re: /\b(previously|ever|formerly|before|in the past)\b[^|?]{0,30}\b(worked|been employed|employed)\s+(for|at|by)\b|\b(former|previous|past|ex-?)\s*employee\b|\bworked (for|at)\b[^|?]{0,60}\b(before|previously|in the past)\b/ },
    { key: 'usPerson', re: /\bu\.?\s?s\.?\s+person\b|protected individual/ },
    { key: 'exportAffected', re: /deemed export|export (control|administration)[^|?]{0,60}\b(affect|appl(y|ies)|subject)|subject to (u\.?s\.? )?export/ },
    { key: 'heardFrom', re: /how did you (hear|learn|find out) (about|of)|where did you (hear|find|see|learn) (about|of)|how did you (find|come across) (this|the|our|us)|referral source|source of (your )?(application|referral)/ },
    // education, from the resume ("Start date year" in an education block is not "when can you start")
    { key: 'eduStartYear', re: /start_date\]\[year|education[^|]{0,40}start|\bstart (date )?year\b/ },
    { key: 'gradYear', re: /graduat(ion|ed)?\s*(year|date)|year (of )?graduat|end_date\]\[year|\bend (date )?year\b|expected graduation/ },
    { key: 'school', re: /^school\b|school name|^(university|college|institution)( name)?\s*\*?\s*($|\|)|name of (your )?(school|university|college)|(school|university|college) attended|which (school|university|college)/ },
    { key: 'degree', re: /^degree\b|degree (type|level|obtained|earned|received)|highest (level of )?(education|degree)|level of education|education level/ },
    { key: 'discipline', re: /^discipline\b|field of study|^major\b|area of study|what did you study|^concentration\b/ },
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
    // "What is your current (or most recent) title?", "Who is your current (or most recent) employer?"
    { key: 'currentTitle', re: /\b(current|most recent|present|latest)\b[^|?]{0,25}\b(job )?title\b|\b(current|most recent) (role|position)\b/ },
    { key: 'currentCompany', re: /\b(current|most recent|present|latest)\b[^|?]{0,25}\b(company|employer|organi[sz]ation)\b/ },
    { key: 'fullName', re: /full[\s_-]*name|legal name|your name|candidate name|^name\b|\bname\s*\*?$/, not: /company|employer|school|university|college|reference|manager|recruiter|referr|emergency|user ?name|file ?name|\bpreferred\b/ },
    { key: 'location', re: /location|current city|where are you (based|located)|city|address|where do you live/, not: /relocat|office location|willing/ },
    { key: 'country', re: /^country\b|country of residence|which country do you (live|reside)|\|\s*country\s*$/ },
  ];
  const YES_NO = new Set(['sponsorship', 'workAuthorization', 'relocate', 'formerEmployee', 'usPerson', 'exportAffected']);
  // "How did you hear about us?" when its list has no entry for the site the job came from
  const HEARD_FALLBACK = ['job board', 'online job', 'internet', 'website', 'other'];
  // required "I have read the privacy notice" boxes, ticked only when the profile says so (Standard answers);
  // never marketing, text messages, talent pools, or statements about the application itself
  const POLICY = /privacy|personal (information|data)|applicant data|candidate data|data (protection|processing|privacy)|gdpr|ccpa|\bpolicy\b|\bnotice\b/;
  const NOT_POLICY = /market|newsletter|\bsms\b|text messag|subscribe|future (job|opportunit|role|opening|position)|talent (community|network|pool)|keep me|contact me|e-?mail me|whatsapp|promot|arbitration|background check|certify|attest|true and (complete|correct|accurate)/;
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
  /**
   * Text near an element (a hidden file input, a drop zone): its own describe() plus, going up a few levels, the
   * labels and headings just before it ("Resume/CV *" above a "Choose a file or drop it here" box).
   */
  function contextText(el) {
    const parts = [el.tagName === 'INPUT' ? describe(el) : clean(el.textContent).slice(0, 200)];
    let node = el;
    for (let i = 0; i < 6 && node && node !== el.ownerDocument.body; i++, node = node.parentElement) {
      const lab = node.querySelector?.(':scope > label, :scope > legend, :scope > [class*="label" i], :scope > h3, :scope > h4');
      if (lab && !lab.contains(el)) parts.push(clean(lab.textContent).slice(0, 150));
      const prev = node.previousElementSibling;
      if (prev && clean(prev.textContent).length <= 150) parts.push(clean(prev.textContent));
      if (/resume|r[ée]sum[ée]|\bcv\b|curriculum|cover/i.test(parts.join(' '))) break;
    }
    return clean(parts.filter(Boolean).join(' | ')).slice(0, 600);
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
  /** The field an input asks for: by its own label first ("Country" inside a "Phone" group is a country), then all. */
  const keyOf = (el) => keyFor(questionText(el)) || keyFor(describe(el));
  // stand-ins custom widgets keep for the browser's "required" check (react-select's hidden input): never filled
  const standIn = (el) => el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]');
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

  // ------------------------------------------------------------ custom dropdowns (react-select and the like: Greenhouse)
  // <input role="combobox"> in a "control" box; the menu opens on a press of the box, its options are [role=option] in
  // the listbox the input's aria-controls names, a click picks one and the box then shows it ("single-value").
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const isCombo = (el) => el.tagName === 'INPUT' && el.getAttribute('role') === 'combobox' && !/(^|\s)iti/.test(`${el.id} ${el.className}`); // not the phone widget's country search
  const comboBox = (el) => el.closest('[class*="control" i]') || el.parentElement?.parentElement || el;
  /** What a custom dropdown shows as chosen ('' = nothing yet). */
  const comboValue = (el) => clean(comboBox(el).querySelector('[class*="single-value" i], [class*="singleValue"], [class*="multi-value__label" i]')?.textContent || '');
  function typeInto(el, v) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function pressOpen(el) {
    const box = comboBox(el);
    const view = el.ownerDocument.defaultView;
    for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ev = type.startsWith('pointer') && typeof view.PointerEvent === 'function' ? view.PointerEvent : view.MouseEvent;
      box.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, button: 0, buttons: 1, view }));
    }
  }
  function comboOptions(el) {
    const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
    const list = id && el.ownerDocument.getElementById(id);
    return list ? [...list.querySelectorAll('[role="option"]')].filter((o) => o.getAttribute('aria-disabled') !== 'true') : [];
  }
  async function waitOptions(el, ms) {
    for (let t = 0; t <= ms; t += 100) {
      const o = comboOptions(el);
      if (o.length) return o;
      await sleep(100);
    }
    return [];
  }
  function closeCombo(el) {
    if (el.value) typeInto(el, '');
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    el.blur();
  }
  // an option's text without a dialling code ("United States +1")
  const optText = (o) => clean(o.textContent).replace(/\s*\+\d{1,4}$/, '');
  const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function bestOption(opts, wants, yesNo) {
    for (const w of wants) {
      const lw = String(w || '').toLowerCase().trim();
      if (!lw) continue;
      const t = (o) => optText(o).toLowerCase();
      const hit = yesNo
        ? opts.find((o) => new RegExp(`^\\s*${reEsc(lw)}\\b`, 'i').test(optText(o)))
        : opts.find((o) => t(o) === lw) || opts.find((o) => t(o).startsWith(lw)) || (lw.length >= 4 ? opts.find((o) => t(o).includes(lw)) : null)
          || opts.filter((o) => t(o).length >= 6 && !/^other\b/.test(t(o)) && lw.includes(t(o))).sort((a, b) => t(b).length - t(a).length)[0];
      if (hit) return hit;
    }
    return null;
  }
  const STATES = { AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas', CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware', DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia', HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa', KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine', MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota', MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska', NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico', NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio', OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island', SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee', TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia', WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming' };
  /** The city suggestion for "Denver, CO": same city, and the same state when the place names one. */
  function cityOption(opts, place) {
    const [city, region = ''] = String(place || '').split(',').map((x) => x.trim());
    if (!city) return null;
    const state = (STATES[region.toUpperCase()] || region).toLowerCase();
    const same = opts.filter((o) => optText(o).toLowerCase().startsWith(`${city.toLowerCase()},`) || optText(o).toLowerCase() === city.toLowerCase());
    return (state && same.find((o) => optText(o).toLowerCase().split(',').slice(1).some((x) => x.trim() === state || x.trim() === region.toLowerCase()))) || same[0] || null;
  }
  /**
   * Picks an option in a custom dropdown: opens it (typing `type` first, for searchable lists such as cities), then
   * clicks the first option matching `wants` (or `choose(options)`). Returns the text it now shows, '' if none fit
   * (the dropdown is closed again, untouched).
   */
  async function pickCombo(el, wants, { yesNo = false, type = '', choose = null } = {}) {
    if (comboValue(el)) return '';
    el.focus();
    pressOpen(el);
    if (type) typeInto(el, type);
    let opts = await waitOptions(el, type ? 4000 : 1500);
    // a long list that only shows matches once something is typed
    if (!opts.length && !type && !yesNo && wants[0]) { typeInto(el, String(wants[0]).slice(0, 40)); opts = await waitOptions(el, 2500); }
    const o = choose ? choose(opts) : bestOption(opts, wants, yesNo);
    if (!o) { closeCombo(el); return ''; }
    o.click();
    await sleep(150);
    el.blur();
    return comboValue(el) || '';
  }
  /** A custom dropdown's options (opened and closed again), for the questions Job Collector answers. */
  async function readComboOptions(el) {
    if (comboValue(el)) return [];
    el.focus();
    pressOpen(el);
    const opts = (await waitOptions(el, 1200)).map((o) => clean(o.textContent)).filter(Boolean);
    closeCombo(el);
    return opts.length > 60 ? [] : opts; // a long list (schools, countries) is searched by typing: not guessed from
  }

  /** Drops a file on a drag-and-drop box the way a person's drag would (for boxes with no file input to set). */
  function dropFile(zone, file) {
    const dt = new DataTransfer();
    dt.items.add(file);
    for (const type of ['dragenter', 'dragover', 'drop']) zone.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
  }
  const DROP_TEXT = /drag (and|&|or|n) drop|drop (your |a |the )?(files?|resume|cv|it|document)s?( here)?|choose (a )?file|select (a )?file|browse (files|your)|upload (a |your )?(file|resume|cv|document)|attach (a |your )?(file|resume|cv)/i;
  /** Drag-and-drop boxes with no file input of their own: the smallest elements saying "drop it here", "choose a file"… */
  function dropZones(doc) {
    const hits = [...doc.querySelectorAll('div, section, label, button, span, p')]
      .filter((el) => visible(el) && DROP_TEXT.test(clean(el.textContent).slice(0, 200)) && clean(el.textContent).length <= 200);
    return hits.filter((el) => !hits.some((o) => o !== el && el.contains(o)))
      .map((el) => el.closest('[class*="drop" i], [class*="upload" i], [role="button"], label, button') || el)
      .filter((z, i, all) => all.indexOf(z) === i && !z.querySelector('input[type="file"]') && !z.parentElement?.querySelector(':scope > input[type="file"]')); // inputs: set above
  }
  /** Whether the form asks for a resume / CV anywhere (a file input or an upload box under such a label). */
  const asksResume = (doc) => [...doc.querySelectorAll('input[type="file"]')].some((i) => /resume|r[ée]sum[ée]|\bcv\b|curriculum/i.test(contextText(i)))
    || dropZones(doc).some((z) => /resume|r[ée]sum[ée]|\bcv\b|curriculum/i.test(contextText(z)));
  /** Whether a file named `name` looks attached: a file input holds it, or the page shows its name (upload widgets do). */
  function attached(doc, name) {
    if (!name) return false;
    if ([...doc.querySelectorAll('input[type="file"]')].some((i) => [...(i.files || [])].some((f) => f.name === name))) return true;
    return (doc.body?.innerText || '').includes(name);
  }

  const textValue = (key, f) => {
    if (YES_NO.has(key)) return f[key] ? (f[key] === 'yes' ? 'Yes' : 'No') : '';
    if (key === 'degree') return f.degreeName || f.degree || ''; // a text box: the degree as the resume writes it
    return f[key] || '';
  };
  /** What to look for in a list for `key`, best first. */
  function wantsFor(key, f) {
    if (YES_NO.has(key)) return [f[key]];
    if (key === 'heardFrom') return [f.heardFrom, ...HEARD_FALLBACK];
    if (key === 'degree') return [f.degree, String(f.degree || '').replace(/'s degree$|\s*\(.*\)$/i, ''), f.degreeName].filter(Boolean);
    return [textValue(key, f)];
  }
  // a school's name in a list: most of its words the same ("University of Colorado Boulder" ~ "… at Boulder")
  const nameWords = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter((w) => w.length > 1 && !['of', 'the', 'at', 'and', 'in', 'for'].includes(w));
  function schoolOption(opts, name) {
    const want = new Set(nameWords(name));
    if (!want.size) return null;
    let best = null; let score = 0;
    for (const o of opts) {
      const ws = nameWords(optText(o));
      const shared = ws.filter((w) => want.has(w)).length;
      const sc = shared / Math.max(want.size, ws.length);
      if (sc > score) { best = o; score = sc; }
    }
    return score >= 0.6 ? best : null;
  }

  /**
   * Fill the form(s) in `doc` with `data` (from GET /api/me/autofill). `files`: { resume: File, coverLetter: File }.
   * Returns { filled: [key…], files: [name…], todo: [required fields left empty], skipped: count of personal questions }.
   */
  // what the extension itself put in each field (a field the person then leaves as it is isn't "learned")
  const putByUs = new WeakMap();

  const mark = (el, ok) => { el.style.outline = ok ? '2px solid #22c55e' : '2px solid #f59e0b'; el.style.outlineOffset = '1px'; };
  /** The saved answer for `el`'s question; one that names another company ("I'd love to join Acme") isn't reused. */
  function savedFor(data, out) {
    const company = data.match?.company || '';
    const learned = new Map((data.learned || []).map((a) => [a.q, a]));
    return (el) => {
      const a = learned.get(normQuestion(questionText(el), company));
      if (!a) return null;
      const other = String(a.company || '').toLowerCase().trim();
      if (other.length >= 2 && other !== company.toLowerCase().trim() && a.value.toLowerCase().includes(other)) { out.stale++; return null; }
      return a;
    };
  }

  function fillPage(doc, data, files = {}) {
    const f = data.fields;
    const out = { filled: [], learned: [], files: [], todo: [], skipped: 0, stale: 0 };
    const saved = savedFor(data, out);

    // text fields and selects
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'password', 'search', 'image', 'reset'].includes(type) || el.disabled || el.readOnly || !visible(el) || standIn(el)) continue;
      const key = keyOf(el);
      if (key === 'skip') { out.skipped++; continue; }
      const isSelect = el.tagName === 'SELECT';
      if (isSelect ? el.value && el.selectedIndex > 0 : el.value.trim()) continue; // never overwrite
      if (!isSelect && isCombo(el)) continue; // custom dropdowns: fillCombos() picks in them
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
        const wants = wantsFor(key, f);
        if (wants.some((v) => v && chooseOption(el, v, YES_NO.has(key)))) { putByUs.set(el, el.value); out.filled.push(key); mark(el, true); }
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

    // required "I have read the privacy notice" boxes: only when the profile says to tick them (Standard answers)
    if (f.acknowledgePolicies === 'yes') {
      const boxes = new Map();
      for (const c of doc.querySelectorAll('input[type="checkbox"]')) if (visible(c) && !c.disabled) boxes.set(c.name || c.id || questionText(c), [...(boxes.get(c.name || c.id || questionText(c)) || []), c]);
      for (const [, group] of boxes) {
        const [c] = group;
        if (group.length !== 1 || c.checked) continue;
        const q = questionText(c);
        const all = `${q} | ${optionText(c)}`.toLowerCase();
        if (!(isRequired(c) || /\*\s*$/.test(q)) || keyFor(all) === 'skip' || !POLICY.test(all) || NOT_POLICY.test(all)) continue;
        c.click();
        putByUs.set(c, 'on');
        out.filled.push('policy');
      }
    }

    // files: the resume, and a cover letter where there's a file field for it but no text box. File inputs are often
    // hidden inside a "Choose a file or drop it here" box: the text around them says what they are for.
    const pick = (what) => {
      if (/cover/.test(what)) return files.coverLetter && !attached(doc, files.coverLetter.name) ? files.coverLetter : null;
      if (/photo|picture|avatar|headshot|image|transcript|portfolio|sample|writing/.test(what) && !/resume|r[ée]sum[ée]|\bcv\b/.test(what)) return null;
      const r = files.resume;
      if (!r || attached(doc, r.name)) return null;
      return /resume|r[ée]sum[ée]|\bcv\b|curriculum/.test(what) || !files.attached ? r : null;
    };
    out.uploads = [];
    for (const input of doc.querySelectorAll('input[type="file"]')) {
      if (input.files?.length || input.disabled) continue;
      const what = contextText(input).toLowerCase();
      const file = pick(what);
      if (!file) continue;
      try {
        setFile(input, file);
        out.files.push(file.name);
        out.uploads.push({ input, file, zone: input.closest('[class*="drop" i], [class*="upload" i], [class*="file" i], .field, li') || input.parentElement });
        if (file === files.resume) files.attached = true;
      } catch { /* the site blocks it: the person attaches it */ }
    }
    // drag-and-drop boxes without a file input: drop the file on them
    for (const zone of dropZones(doc)) {
      const file = pick(contextText(zone).toLowerCase());
      if (!file) continue;
      try { dropFile(zone, file); out.files.push(file.name); if (file === files.resume) files.attached = true; } catch { /* left for the person */ }
    }

    out.todo = requiredLeft(doc);
    return out;
  }

  /**
   * The custom dropdowns fillPage leaves (Greenhouse's yes/no questions, Country, Location (City)…): picks the saved
   * answer or the profile's, waiting for each menu. Adds to `out` (fillPage's report) and returns it.
   */
  async function fillCombos(doc, data, out = { filled: [], learned: [], files: [], todo: [], skipped: 0, stale: 0 }) {
    const f = data.fields;
    const saved = savedFor(data, out);
    for (const el of doc.querySelectorAll('input[role="combobox"]')) {
      if (!isCombo(el) || el.disabled || !visible(el) || comboValue(el)) continue;
      const key = keyOf(el);
      if (key === 'skip') { out.skipped++; continue; }
      let got = '';
      const a = saved(el);
      if (a) {
        got = await pickCombo(el, [a.value]);
        if (got) { putByUs.set(el, got); out.learned.push(a.label || a.q); mark(comboBox(el), true); continue; }
      }
      if (!key) continue;
      if (key === 'location') {
        const city = f.city || String(f.location || '').split(',')[0].trim();
        if (city) got = await pickCombo(el, [], { type: city, choose: (opts) => cityOption(opts, f.location || city) });
      } else if (YES_NO.has(key)) {
        if (f[key]) got = await pickCombo(el, [f[key]], { yesNo: true });
      } else if (key === 'heardFrom' || key === 'degree') got = await pickCombo(el, wantsFor(key, f));
      else if (key === 'school') {
        // long lists: type the first words, then pick the closest name
        if (f.school) got = await pickCombo(el, [], { type: f.school.split(/\s+/).slice(0, 3).join(' '), choose: (opts) => schoolOption(opts, f.school) });
      } else if (key === 'country') {
        if (f.country) got = await pickCombo(el, [f.country], { type: f.country });
      } else {
        const v = textValue(key, f);
        if (v && v.length <= 80) got = await pickCombo(el, [v]);
      }
      if (got) { putByUs.set(el, got); out.filled.push(key); mark(comboBox(el), true); }
    }
    out.todo = requiredLeft(doc);
    return out;
  }

  const isRequired = (el) => el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(clean(describe(el).split(' | ')[0]));
  /** Required fields still empty (orange outline): their names. */
  function requiredLeft(doc) {
    const todo = [];
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset'].includes(type) || !visible(el) || standIn(el) || !isRequired(el)) continue;
      const empty = type === 'radio' || type === 'checkbox'
        ? !doc.querySelector(`input[name="${CSS.escape(el.name)}"]:checked`) : type === 'file' ? !el.files?.length
          : isCombo(el) ? !comboValue(el) : !String(el.value || '').trim();
      const id = el.name || el.id || describe(el).slice(0, 40);
      if (empty && !todo.includes(id)) { todo.push(id); mark(isCombo(el) ? comboBox(el) : el, false); }
    }
    return todo;
  }

  // ------------------------------------------------------------ questions the rules don't know (answered by Job Collector)
  const CONSENT = /\b(agree|consent|acknowledge|certify|attest|confirm|understand|accept)\b|terms|privacy|policy|gdpr|data processing/i;
  let asked = new Map(); // id -> the field(s), from the last openQuestions()
  /**
   * The questions still empty after fillPage: [{ id, label, kind: text|textarea|select|radio|checkbox, options,
   * required, max }]. Left out: personal questions, consents, files, passwords, CAPTCHAs, custom dropdowns, and
   * questions in `skipLabels` (already asked on this page).
   */
  function openQuestions(doc, skipLabels = new Set()) {
    asked = new Map();
    const out = [];
    const add = (els, kind, options, combo = false) => {
      const raw = questionText(els[0]);
      const label = raw.replace(/\s*(\*|\((required|optional)\))\s*$/i, '').slice(0, 500);
      const all = `${raw} | ${describe(els[0])}`.toLowerCase();
      if (!label || label.length < 3 || skipLabels.has(label) || keyFor(all) === 'skip' || NEVER_LEARN.test(all)) return;
      if (out.some((q) => q.label === label && q.kind === kind)) return;
      const id = `q${out.length + 1}`;
      asked.set(id, { els, kind, combo });
      out.push({ id, label, kind, options, required: els.some(isRequired), max: Number(els[0].maxLength) > 0 ? Number(els[0].maxLength) : 0, ...(combo && { combo: true }) });
    };
    const groups = new Map();
    for (const el of doc.querySelectorAll('input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'file', 'password', 'search', 'image', 'reset', 'email', 'tel', 'date', 'month', 'week', 'time', 'datetime-local', 'color', 'range'].includes(type)
        || el.disabled || el.readOnly || !visible(el) || isCaptcha(el) || standIn(el)) continue;
      if (isCombo(el)) { if (!comboValue(el)) add([el], 'select', [], true); continue; } // options: loadComboOptions()
      if (el.getAttribute('role') === 'combobox' || el.closest('[role="combobox"]')) continue;
      if (type === 'radio' || type === 'checkbox') {
        const k = `${type}:${el.name || el.closest('fieldset, [role="group"], [role="radiogroup"]')?.id || questionText(el)}`;
        groups.set(k, [...(groups.get(k) || []), el]);
        continue;
      }
      if (el.tagName === 'SELECT') {
        if (el.value && el.selectedIndex > 0) continue;
        const options = [...el.options].filter((o) => o.value !== '' && !/^(select|choose|please|--)/i.test(clean(o.textContent))).map((o) => clean(o.textContent));
        if (options.length) add([el], 'select', options.slice(0, 60));
        continue;
      }
      if (String(el.value || '').trim()) continue;
      add([el], el.tagName === 'TEXTAREA' ? 'textarea' : 'text', []);
    }
    for (const [k, els] of groups) {
      if (els.some((e) => e.checked)) continue;
      const options = els.map(optionText);
      if (k.startsWith('checkbox:') && (els.length < 2 || CONSENT.test(`${questionText(els[0])} ${options.join(' ')}`))) continue; // a single box = a consent
      add(els, k.startsWith('radio:') ? 'radio' : 'checkbox', options.slice(0, 60));
    }
    return out;
  }

  /**
   * The options of openQuestions()'s custom dropdowns (each opened and closed again); dropdowns that list nothing
   * until something is typed (cities, schools) are left out. Returns the questions to send.
   */
  async function loadComboOptions(questions) {
    const out = [];
    for (const q of questions) {
      if (!q.combo) { out.push(q); continue; }
      const f = asked.get(q.id);
      const options = f ? await readComboOptions(f.els[0]) : [];
      if (options.length) out.push({ ...q, options });
    }
    return out;
  }

  /** Fills Job Collector's answers into the fields openQuestions() found (violet outline). Returns the labels filled. */
  async function applyAnswers(doc, questions, answers) {
    const done = [];
    for (const a of answers || []) {
      const f = asked.get(a.id);
      const q = questions.find((x) => x.id === a.id);
      if (!f || !q) continue;
      const [el] = f.els;
      let ok = false;
      if (f.combo) {
        const got = await pickCombo(el, [a.value]);
        if (got) { putByUs.set(el, got); comboBox(el).style.outline = '2px solid #8b5cf6'; done.push({ label: q.label, source: a.source }); }
        continue;
      }
      if (f.kind === 'select') ok = !(el.value && el.selectedIndex > 0) && chooseOption(el, a.value, false);
      else if (f.kind === 'radio') {
        const r = f.els.find((x) => optionText(x).toLowerCase() === String(a.value).toLowerCase());
        if (r && !f.els.some((x) => x.checked)) { r.click(); ok = true; }
      } else if (f.kind === 'checkbox') {
        const want = new Set((a.values || []).map((v) => String(v).toLowerCase()));
        for (const c of f.els) if (want.has(optionText(c).toLowerCase()) && !c.checked) { c.click(); ok = true; }
      } else if (!String(el.value || '').trim() && a.value) { setValue(el, a.value); ok = true; }
      if (!ok) continue;
      for (const x of f.els) { x.style.outline = '2px solid #8b5cf6'; x.style.outlineOffset = '1px'; }
      putByUs.set(f.kind === 'radio' ? f.els.find((x) => x.checked) || el : el, f.kind === 'select' ? el.value : a.value); // not "learned" unless changed
      done.push({ label: q.label, source: a.source });
    }
    return done;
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
      const combo = isCombo(el);
      if (!combo && el.tagName !== 'SELECT' && el.getAttribute('role') === 'combobox') continue;
      const label = questionText(el);
      const all = `${label} | ${describe(el)}`.toLowerCase();
      if (!label || keyFor(all) === 'skip' || NEVER_LEARN.test(all)) continue;
      let kind = 'text';
      let value;
      if (combo) {
        kind = 'select';
        value = comboValue(el);
      } else if (type === 'radio') {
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
      if (ours != null && String(ours) === (el.tagName === 'SELECT' && !combo ? el.value : value)) continue; // left as we filled it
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

  globalThis.JCFill = {
    RULES, keyFor, describe, contextText, normQuestion, questionText, fillPage, fillCombos, collectAnswers, setValue, setFile, dropFile, attached, asksResume,
    requiredLeft, openQuestions, loadComboOptions, applyAnswers, NEVER_LEARN, applyFormUrl, POLICY, NOT_POLICY, isCombo, comboValue,
  };
})();
