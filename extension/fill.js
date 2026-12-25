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
    { key: 'over18', re: /\b(at least|over|older than|above) (the age of )?18\b|\b18 (years (of age )?)?(or|and) (older|over|above)\b|\bare you 18\b|of legal (working )?age/ },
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
    { key: 'preferredName', re: /preferred (first )?name|nick ?name|name you (go|prefer to go) by|what should we call you/, not: /last|family|sur/ },
    { key: 'postalCode', re: /\bzip\b|zip ?code|postal ?code|post ?code|\bpostcode\b/ },
    { key: 'address2', re: /address (line )?2|apartment|\bapt\b|suite|\bunit\b/ },
    { key: 'address', re: /street address|address line 1|address 1\b|mailing address|home address|^address\b|\|\s*address\s*\*?\s*($|\|)|\[address\]/, not: /e-?mail|web|ip address|url|city|town|state|province|region|country|zip|postal/ },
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
    // "Are you able and willing to join us in the office 3 days/week?", "Working from the office at least 3 days per week
    // is a requirement": Yes when the profile takes hybrid or onsite jobs (never for a named other city: the AI decides)
    { key: 'onsite', re: /\boffice\b[^|]{0,60}\b(\d|one|two|three|four|five)\s*(days?|x)\b|\b(\d|one|two|three|four|five)\s*days?\b[^|]{0,40}\b(in|at|from) (the|our|an?) office|\b(work|come|be) (in|into|from) (the|our) office\b|\bhybrid (work|schedule|role|model|arrangement)\b[^|]{0,40}\b(able|willing|comfortable|okay|ok)\b|\b(able|willing|comfortable)\b[^|]{0,40}\bhybrid\b/, not: /relocat|\blive in\b|hubs?\b/ },
    { key: 'coverLetter', re: /cover[\s_-]*letter|motivation(al)? letter|letter of motivation/ },
    { key: 'whyThisJob', re: /why (do you want|are you interested|are you applying|this (role|job|position|company)|us\b|join|work (at|for|with))|what (interests|excites|attracts) you|why .{0,40}\b(join|work at|work for)\b/ },
    { key: 'salary', re: /salary|compensation|pay (expectation|range)|desired pay|expected pay|rate expectation/ },
    { key: 'notice', re: /notice period|start date|available to start|earliest (possible )?start|when (can|could) you start|availability/ },
    { key: 'yearsExperience', re: /years of (professional |relevant |work )?experience|how many years/ },
    // "What is your current (or most recent) title?", "Who is your current (or most recent) employer?"
    { key: 'currentTitle', re: /\b(current|most recent|present|latest)\b[^|?]{0,25}\b(job )?title\b|\b(current|most recent) (role|position)\b/ },
    { key: 'currentCompany', re: /\b(current|most recent|present|latest)\b[^|?]{0,25}\b(company|employer|organi[sz]ation)\b/ },
    { key: 'fullName', re: /full[\s_-]*name|legal name|your name|candidate name|^name\b|\bname\s*\*?$/, not: /company|employer|school|university|college|reference|manager|recruiter|referr|emergency|user ?name|file ?name|\bpreferred\b/ },
    // "the city and state/province/country you live in", "City, State": the whole place (a search box of places)
    { key: 'location', re: /\bcity\b[^|?]{0,30}\b(state|province|country)\b|\b(state|province)\b[^|?]{0,15}\bcity\b|where (do|are) you (currently )?(live|located|based|reside)|(place|city|town) (you|where you) (live|reside)/, not: /relocat|willing|office/ },
    // "State", "State / Province", "Region": the profile's state as a list wants it ("Colorado" or "CO")
    { key: 'state', re: /^(state|province|region|county)\b(?! of (the )?(art|mind))|state\s*\/\s*province|state or province|province\s*\/\s*state|state of residence|which (state|province)|\|\s*(state|province|region|address[\s_-]*state)\s*\*?\s*($|\|)|\[(state|province|region)\]/, not: /united states|statement|state (your|the|why|how|what)/ },
    { key: 'city', re: /^(city|town)\b|city of residence|\|\s*(city|town|address[\s_-]*city)\s*\*?\s*($|\|)|\[city\]/, not: /relocat|office|willing|cities/ },
    { key: 'country', re: /^country\b|country of residence|(which|what) country (do|are) you (currently )?(live|reside|based|located|in)|country (do you|you) (live|reside)|(current|home|residence) country|country\s*\/\s*region|country or region|\|\s*country\s*\*?\s*($|\|)|\[country\]/, not: /united states|authori|citizen of/ },
    { key: 'location', re: /location|current city|where are you (based|located)|city|address|where do you live/, not: /relocat|office location|willing/ },
  ];
  const YES_NO = new Set(['sponsorship', 'workAuthorization', 'relocate', 'onsite', 'formerEmployee', 'usPerson', 'exportAffected', 'over18']);

  // ------------------------------------------------------------ voluntary self-identification (US EEO)
  // Left alone ('skip') unless the profile holds the person's own answer (Profiles → Standard answers →
  // Self-identification). Never learned from forms, never asked to an AI.
  const EEO_RULES = [
    { key: 'pronouns', re: /pronoun/ },
    { key: 'transgender', re: /transgender|\btrans\b|gender identity[^|?]{0,60}(differ|same as|match)|assigned at birth/ },
    { key: 'orientation', re: /sexual orientation|orientation/ },
    { key: 'hispanic', re: /hispanic|latin[oax]/, not: /\brace\b/ },
    { key: 'veteran', re: /veteran|military (service|status)|armed forces|served in the (us |u\.s\. )?military/ },
    { key: 'disability', re: /disabilit/ },
    { key: 'race', re: /\brace\b|ethnic/ },
    { key: 'gender', re: /gender|\bsex\b/, not: /offender|harass/ },
  ];
  const DECLINE = ['Decline to self-identify', 'Decline to self identify', 'I decline to self-identify', 'I don\'t wish to answer', 'I do not wish to answer',
    'I do not want to answer', 'I don\'t want to answer', 'Prefer not to say', 'Prefer not to answer', 'I prefer not to answer', 'I prefer not to say',
    'Choose not to disclose', 'I choose not to disclose', 'Decline to answer', 'Decline to state', 'Not specified', 'Decline'];
  const EEO_NAMES = {
    gender: { male: ['Male', 'Man', 'M'], female: ['Female', 'Woman', 'F'], nonbinary: ['Non-binary', 'Nonbinary', 'Non binary', 'Non-Binary/Third Gender', 'Genderqueer', 'Gender non-conforming'] },
    transgender: { yes: ['Yes', 'Yes, I identify as transgender', 'Transgender'], no: ['No', 'No, I do not identify as transgender', 'Cisgender'] },
    orientation: {
      heterosexual: ['Heterosexual', 'Straight', 'Heterosexual or straight', 'Straight/Heterosexual'], gay: ['Gay', 'Gay or lesbian'], lesbian: ['Lesbian', 'Gay or lesbian'],
      bisexual: ['Bisexual', 'Bisexual and/or pansexual'], queer: ['Queer'], asexual: ['Asexual'],
    },
    hispanic: { yes: ['Yes', 'Hispanic or Latino', 'Hispanic/Latino', 'Hispanic or Latinx', 'Hispanic'], no: ['No', 'Not Hispanic or Latino', 'Not Hispanic/Latino', 'Not Hispanic'] },
    race: {
      'american-indian': ['American Indian or Alaska Native', 'American Indian or Alaskan Native', 'Native American or Alaska Native', 'Native American', 'American Indian'],
      asian: ['Asian'], black: ['Black or African American', 'Black', 'African American'],
      pacific: ['Native Hawaiian or Other Pacific Islander', 'Native Hawaiian or Pacific Islander', 'Pacific Islander'],
      white: ['White', 'Caucasian'], 'two-or-more': ['Two or More Races', 'Two or more races', 'Multiracial', 'Multi-racial'],
      mena: ['Middle Eastern or North African', 'Middle Eastern'],
    },
    veteran: {
      not: ['I am not a protected veteran', 'I am not a veteran', 'Not a protected veteran', 'Not a veteran', 'No'],
      protected: ['I identify as one or more of the classifications of protected veteran', 'I identify as a protected veteran', 'I am a protected veteran', 'Protected veteran', 'Yes'],
      veteran: ['I am a veteran but not a protected veteran', 'I am a veteran, but not a protected veteran', 'I am a veteran', 'Yes'],
    },
    disability: {
      yes: ['Yes, I have a disability (or previously had a disability)', 'Yes, I have a disability, or have had one in the past', 'Yes, I have a disability', 'Yes'],
      no: ['No, I do not have a disability and have not had one in the past', 'No, I do not have a disability', 'No, I don\'t have a disability', 'No'],
    },
  };
  /** The self-identification question `text` asks, when the profile holds an answer to it; else null (left alone). */
  function eeoKeyFor(text, f) {
    const t = String(text || '').toLowerCase().replace(/\s+/g, ' ').trim();
    const r = t && EEO_RULES.find((x) => x.re.test(t) && !(x.not && x.not.test(t)));
    if (!r) return null;
    return (r.key === 'pronouns' ? f?.pronouns : f?.eeo?.[r.key]) ? r.key : null;
  }
  /** What to look for in a self-identification list: the person's answer under the names forms use. */
  function eeoWants(key, f) {
    if (key === 'pronouns') return [f.pronouns];
    const v = f.eeo?.[key];
    if (!v) return [];
    if (v === 'decline') return DECLINE;
    // "Race / Ethnicity" lists that include Hispanic or Latino: that one first when the person said so
    const hisp = key === 'race' && f.eeo?.hispanic === 'yes' ? ['Hispanic or Latino', 'Hispanic/Latino', 'Hispanic or Latinx'] : [];
    return [...hisp, ...(EEO_NAMES[key]?.[v] || [v])];
  }
  // "How did you hear about us?" when its list has no entry for the site the job came from
  const HEARD_FALLBACK = ['job board', 'online job', 'internet', 'website', 'other'];
  // required "I have read the privacy notice" boxes, ticked only when the profile says so (Standard answers);
  // never marketing, text messages, talent pools, or statements about the application itself
  const POLICY = /privacy|personal (information|data)|applicant data|candidate data|data (protection|processing|privacy)|gdpr|ccpa|\bpolicy\b|\bnotice\b|^\s*i (understand|acknowledge|have read)\b/;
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
  // fields inside web components (open shadow roots): their labels are in the same shadow root
  const rootOf = (el) => (typeof ShadowRoot !== 'undefined' && el.getRootNode?.() instanceof ShadowRoot ? el.getRootNode() : el.ownerDocument);
  /** querySelectorAll that also looks inside open shadow roots (forms built from web components); never our own panel. */
  function deepAll(root, sel) {
    const out = [...root.querySelectorAll(sel)];
    const walk = (r) => {
      for (const el of r.querySelectorAll('*')) {
        if (!el.shadowRoot || el.hasAttribute('data-jc-panel')) continue;
        out.push(...el.shadowRoot.querySelectorAll(sel));
        walk(el.shadowRoot);
      }
    };
    walk(root);
    return out;
  }

  /** The question an input belongs to: its label, aria-label(ledby), the question container's label, placeholder, name, id. */
  function describe(el) {
    const doc = rootOf(el);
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
    // an option's own label ("Yes") isn't the question: then the text around the group
    return clean([groupText(el, box, q), el.getAttribute('name')].filter(Boolean).join(' | '));
  }
  /** A radio / checkbox group's question alone (no field name). */
  function groupText(el, box = el.closest('fieldset, [role="radiogroup"], [role="group"], .field, .application-question, [class*="question" i], li'),
    q = box?.querySelector('legend, [class*="label" i], [class*="question" i], label')) {
    const t = q && !q.contains(el) && !q.querySelector('input') ? clean(q.textContent) : '';
    return t || nearQuestion(el);
  }
  // checkboxes of one question: their fieldset / group when it holds several (Ashby names each box after its option)
  const boxSet = (el) => {
    if (el.type !== 'checkbox') return null;
    const fs = el.closest('fieldset, [role="group"]');
    const boxes = fs ? [...fs.querySelectorAll('input[type="checkbox"]')] : [];
    return boxes.length > 1 ? { fs, boxes } : null;
  };
  const groupIds = new WeakMap();
  /** One key per radio / checkbox question. */
  function groupKey(el) {
    const set = boxSet(el);
    if (set) { if (!groupIds.has(set.fs)) groupIds.set(set.fs, `g${Math.random().toString(36).slice(2)}`); return groupIds.get(set.fs); }
    return el.name || el.closest('fieldset, [role="group"], [role="radiogroup"]')?.id || groupText(el) || questionText(el);
  }
  /** The boxes of the group `el` is in: its fieldset's, same name, else (nameless boxes) the same question in the same root. */
  function groupBoxes(el) {
    const root = rootOf(el);
    const set = boxSet(el);
    if (set) return set.boxes;
    if (el.name) return [...root.querySelectorAll(`input[name="${CSS.escape(el.name)}"]`)];
    const q = groupText(el);
    return q ? [...root.querySelectorAll(`input[type="${el.type}"]:not([name])`)].filter((x) => groupText(x) === q) : [el];
  }
  /** The question as a person reads it (label, aria-label, the question box's label, placeholder), for learning. */
  // the question written around a field whose own box has none (Lever's custom cards: the radio sits in an option
  // <li>, the text box in .application-field, the question in .application-label two levels up): climbs while the box
  // holds no OTHER field (so it never takes the next question's label), reading label-like elements, then the text
  // just before the box
  const QUESTION_SEL = 'legend, label, [class*="label" i], [class*="question" i], [class*="title" i], [class*="prompt" i], h2, h3, h4, h5, p';
  function nearQuestion(el) {
    const doc = rootOf(el);
    const other = (node) => [...node.querySelectorAll('input:not([type="hidden"]), select, textarea, [contenteditable="true"]')]
      .some((x) => x !== el && !(el.name && x.name === el.name));
    let node = el.parentElement;
    for (let i = 0; i < 7 && node && node !== doc.body && node.tagName !== 'FORM' && !other(node); i++, node = node.parentElement) {
      for (const q of node.querySelectorAll(QUESTION_SEL)) {
        if (q.contains(el) || q.querySelector('input, select, textarea') || (q.htmlFor && q.htmlFor !== el.id)) continue;
        const t = clean(q.textContent);
        if (t.length > 2 && !YES_TEXT.test(t) && !NO_TEXT.test(t)) return t.slice(0, 500);
      }
      const prev = node.previousElementSibling;
      if (prev && !prev.querySelector('input, select, textarea, button')) {
        const t = clean(prev.textContent);
        if (t.length > 2 && t.length < 500) return t;
      }
    }
    return '';
  }
  // a name/id or placeholder isn't a question ("cards[90742990…][field0]", "communicationConsent", "Type your response")
  const NOT_A_QUESTION = { test: (t) => /^(type|enter|write|add|start typing|select|choose)\b.{0,30}$|^[\w-]*\[[\w-]+\](\[[\w-]+\])*$/i.test(t) || /^[a-z]+[A-Z]\w*$/.test(t) };
  function questionText(el) {
    const doc = rootOf(el);
    if (el.type === 'radio' || el.type === 'checkbox') {
      const box = el.closest('fieldset, [role="radiogroup"], [role="group"], .field, .application-question, [class*="question" i], li');
      const q = box?.querySelector('legend, [class*="label" i], [class*="question" i], label');
      return clean(q && !q.contains(el) ? q.textContent : '') || nearQuestion(el) || clean(el.getAttribute('name'));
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
    const own = clean(el.getAttribute('placeholder') || el.getAttribute('name'));
    if (own && !NOT_A_QUESTION.test(own)) return own;
    return nearQuestion(el) || own;
  }
  /**
   * The help text under a question ("Please provide context… In case you have few LLM projects, present…"):
   * aria-describedby, else the description / hint lines in its box, else the box's other text. '' when none.
   */
  function helpText(el) {
    const doc = rootOf(el);
    const by = clean(byIds(doc, el.getAttribute('aria-describedby')));
    if (by) return by.slice(0, 600);
    const box = el.closest('fieldset, [role="group"], .field, .application-question, .application-field, [class*="question" i], [class*="field" i], [data-automation-id*="formField" i], li');
    if (!box || box.querySelectorAll('input, textarea, select').length > 3) return '';
    const label = questionText(el);
    const bits = [];
    for (const n of box.querySelectorAll('p, small, em, i, [class*="description" i], [class*="help" i], [class*="hint" i], [class*="instruction" i], [class*="subtitle" i]')) {
      if (n.contains(el) || n.querySelector('input, textarea, select')) continue;
      const t = clean(n.textContent);
      if (t.length >= 8 && !label.includes(t) && !bits.some((b) => b.includes(t))) bits.push(t);
    }
    if (!bits.length) {
      const rest = clean(box.textContent.replace(label, ' ').replace(el.value || '', ' ')).replace(/^\s*\*\s*/, '');
      if (rest.length >= 12 && rest.length <= 600 && rest !== label) bits.push(rest);
    }
    return bits.join(' ').slice(0, 600);
  }
  /** The field an input asks for: by its own label first ("Country" inside a "Phone" group is a country), then all. */
  const keyOf = (el, f = null) => {
    const k = keyFor(questionText(el)) || keyFor(describe(el));
    return k === 'skip' && f ? eeoKeyFor(questionText(el), f) || eeoKeyFor(describe(el), f) || 'skip' : k;
  };
  // stand-ins custom widgets keep for the browser's "required" check (react-select's hidden input): never filled
  const standIn = (el) => el.getAttribute('aria-hidden') === 'true' || el.closest('[aria-hidden="true"]');
  const optionText = (el) => clean(el.closest('label')?.textContent || rootOf(el).querySelector(`label[for="${CSS.escape(el.id || '')}"]`)?.textContent || el.value);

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
    const o = bestOption(opts, Array.isArray(want) ? want : [want], yesNo);
    if (!o) return false;
    sel.value = o.value;
    for (const type of ['input', 'change']) sel.dispatchEvent(new Event(type, { bubbles: true }));
    return true;
  }
  // a <select> hidden under a styled list (Select2, Chosen, Selectize, Choices): set the select itself, the list follows
  const enhanced = (el) => el.tagName === 'SELECT' && (/select2-hidden-accessible|chosen-select|selectized|choices__input/.test(el.className)
    || el.hasAttribute('data-select2-id') || /select2|chosen-container|selectize-control/.test(el.nextElementSibling?.className || '') || Boolean(el.closest('.choices')));
  const shownBox = (el) => (enhanced(el) && el.nextElementSibling && visible(el.nextElementSibling) ? el.nextElementSibling : el.closest('.choices') || el);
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
  const comboValue = (el) => clean(comboBox(el).querySelector('[class*="single-value" i], [class*="singleValue"], [class*="multi-value__label" i]')?.textContent || '')
    || (el.getAttribute('aria-expanded') !== 'true' && el.ownerDocument.activeElement !== el ? clean(el.value) : '');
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
  // a menu's options: in the listbox the field names (aria-controls / aria-owns); else the open listbox next to it or
  // the one that opened last (menus drawn at the end of the page: "portals")
  const OPTION = '[role="option"], [class*="__option"]:not([class*="__options"])';
  const LISTS = '[role="listbox"], [class*="__menu-list"]';
  let openedLists = new Set(); // the lists already on the page before a menu was opened (not the one it opened)
  const noteLists = (el) => { openedLists = new Set(el.ownerDocument.querySelectorAll(LISTS)); };
  function comboOptions(el) {
    const doc = el.ownerDocument;
    const id = el.getAttribute('aria-controls') || el.getAttribute('aria-owns');
    let list = id && doc.getElementById(id);
    if (!list) {
      // a menu drawn elsewhere: one inside the field's box, or one that appeared when it was opened
      const box = comboBox(el).parentElement;
      const open = [...doc.querySelectorAll(LISTS)].filter((l) => visible(l) && l.querySelector(OPTION) && (box?.contains(l) || !openedLists.has(l)));
      list = open.find((l) => box?.contains(l)) || open.at(-1);
    }
    return list ? [...list.querySelectorAll(OPTION)].filter((o) => o.getAttribute('aria-disabled') !== 'true' && !/(^|_)disabled/.test(o.className)) : [];
  }
  /** A press on an option the way a pointer does it (some lists pick on mousedown / pointerup, not on click). */
  function pressOption(o) {
    const view = o.ownerDocument.defaultView;
    o.scrollIntoView?.({ block: 'nearest' });
    for (const type of ['pointerover', 'mouseover', 'pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
      const Ev = type.startsWith('pointer') && typeof view.PointerEvent === 'function' ? view.PointerEvent : view.MouseEvent;
      o.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, button: 0, buttons: type.endsWith('down') ? 1 : 0, view }));
    }
  }

  // ------------------------------------------------------------ button dropdowns (Workday "Select One", MUI, Headless UI)
  const isButtonCombo = (el) => (el.tagName === 'BUTTON' && /listbox|true|menu/.test(el.getAttribute('aria-haspopup') || ''))
    || (el.getAttribute('role') === 'combobox' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName));
  const PLACEHOLDER = /^(select|choose|please|pick|--|none selected|search)/i;
  /** What a button dropdown shows as chosen ('' = its placeholder). */
  const buttonValue = (el) => { const t = clean(el.textContent.replace(/[\u200b\u00a0]/g, ' ')); return t && !PLACEHOLDER.test(t) ? t : ''; };
  async function pickButton(el, wants, choose = null) {
    if (buttonValue(el)) return '';
    noteLists(el);
    el.focus();
    pressOption(el); // opens it
    const opts = await waitOptions(el, 2500);
    const o = choose ? choose(opts) : bestOption(opts, wants, false);
    if (!o) { el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true })); el.blur(); return ''; }
    pressOption(o);
    await sleep(250);
    el.blur();
    return buttonValue(el) || optText(o);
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
  // an option's text without a dialling code or flag ("United States +1", "🇺🇸 United States (+1)")
  const optText = (o) => clean(o.textContent).replace(/^[\u{1F1E6}-\u{1F1FF}]{2}\s*/u, '').replace(/\s*\(?\+\d{1,4}\)?$/, '');
  const optValue = (o) => String(o.value ?? o.getAttribute?.('data-value') ?? '').toLowerCase().trim();
  const reEsc = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const fold = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[.\s]+/g, ' ').trim();
  /**
   * The option for the first of `wants` that fits, trying every want at each step: the same text, the same value
   * ("CO" = <option value="CO">Colorado</option>), the text starting with it (the shortest: "United States", not
   * "United States Minor Outlying Islands"), containing it, or named inside it.
   */
  function bestOption(opts, wants, yesNo) {
    const ws = wants.map(fold).filter(Boolean);
    if (!ws.length || !opts.length) return null;
    if (yesNo) {
      for (const lw of ws) { const hit = opts.find((o) => new RegExp(`^\\s*${reEsc(lw)}\\b`, 'i').test(optText(o))); if (hit) return hit; }
      return null;
    }
    const t = (o) => fold(optText(o));
    const shortest = (list) => list.sort((a, b) => t(a).length - t(b).length)[0];
    // "Hispanic" is not "Not Hispanic", "protected veteran" is not "I am not a protected veteran"
    const NEG = /\b(not|no|non|don't|do not|never|without)\b|n't\b/;
    const same = (lw, o) => NEG.test(lw) || !NEG.test(t(o));
    const passes = [
      (lw) => opts.find((o) => t(o) === lw),
      (lw) => (lw.length <= 3 ? opts.find((o) => optValue(o) === lw) : opts.find((o) => fold(optValue(o)) === lw)),
      (lw) => shortest(opts.filter((o) => new RegExp(`^${reEsc(lw)}s?(\\b|$)`).test(t(o)) && same(lw, o))),
      (lw) => (lw.length >= 4 ? shortest(opts.filter((o) => new RegExp(`\\b${reEsc(lw)}s?\\b`).test(t(o)) && same(lw, o))) : null),
      (lw) => opts.filter((o) => t(o).length >= 6 && !/^other\b/.test(t(o)) && lw.includes(t(o)) && same(lw, o)).sort((a, b) => t(b).length - t(a).length)[0],
    ];
    for (const pass of passes) for (const lw of ws) { const hit = pass(lw); if (hit) return hit; }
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
    noteLists(el);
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
    if (!comboValue(el) && !el.value && o.isConnected) { pressOption(o); await sleep(150); } // lists that pick on mousedown
    el.blur();
    return comboValue(el) || (el.value && !PLACEHOLDER.test(el.value) ? el.value : '');
  }
  /** A searchable list: typing each of `wants` in turn ("United States", then "USA") until one fits. */
  async function pickTyped(el, wants) {
    for (const w of wants.slice(0, 4)) {
      const got = await pickCombo(el, wants, { type: String(w).slice(0, 40) });
      if (got) return got;
    }
    return '';
  }
  /** A custom dropdown's options (opened and closed again), for the questions Job Collector answers. */
  async function readComboOptions(el) {
    if (comboValue(el)) return [];
    noteLists(el);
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

  // other names lists give a country
  const COUNTRY_NAMES = {
    US: ['United States of America', 'USA', 'US', 'U.S.', 'U.S.A.', 'America'],
    CA: ['Canada'], GB: ['United Kingdom', 'UK', 'Great Britain', 'England'], AU: ['Australia'], DE: ['Germany', 'Deutschland'],
    IN: ['India'], IE: ['Ireland'], NL: ['Netherlands', 'The Netherlands', 'Holland'], FR: ['France'], ES: ['Spain'], MX: ['Mexico'],
  };
  const textValue = (key, f) => {
    if (EEO_NAMES[key] || key === 'pronouns') return eeoWants(key, f)[0] || '';
    if (key === 'preferredName') return f.preferredName || f.firstName || '';
    if (key === 'address') return f.address || f.location || '';
    if (key === 'address2') return '';
    if (key === 'state') return f.state || '';
    if (key === 'city') return f.city || '';
    if (YES_NO.has(key)) return f[key] ? (f[key] === 'yes' ? 'Yes' : 'No') : '';
    if (key === 'degree') return f.degreeName || f.degree || ''; // a text box: the degree as the resume writes it
    return f[key] || '';
  };
  // number fields want a number ("$120,000 - $140,000" -> 120000, "5+ years" -> 5, "120k" -> 120000)
  const numText = (s) => { const n = numberOf(s); return n == null ? '' : String(n); };
  const numberOf = (s) => {
    const m = String(s ?? '').replace(/,/g, '').match(/(\d+(?:\.\d+)?)\s*(k\b)?/i);
    return m ? Math.round(Number(m[1]) * (m[2] ? 1000 : 1)) : null;
  };
  // "Earliest start date": today + the notice period ("2 weeks", "1 month", "immediately"; none said = 2 weeks)
  const DATE_HINT = /\b(mm|dd)\s*[/.-]\s*(dd|mm)\s*[/.-]\s*(yyyy|yy)\b|\byyyy\s*-\s*mm\s*-\s*dd\b/i;
  function startDate(notice, type = 'date', placeholder = '', now = new Date()) {
    const t = String(notice || '').toLowerCase();
    const n = Number(t.match(/(\d+)/)?.[1] || (/\b(a|one)\b/.test(t) ? 1 : 0));
    const days = /immediate|asap|right away|\bnow\b|available$/.test(t) ? 0 : /week/.test(t) ? (n || 2) * 7 : /month/.test(t) ? (n || 1) * 30 : /day/.test(t) ? n : 14;
    const d = new Date(now.getTime() + days * 86400000);
    const [y, m, dd] = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')];
    if (type === 'month') return `${y}-${m}`;
    if (type === 'date' || /yyyy\s*-\s*mm/i.test(placeholder)) return `${y}-${m}-${dd}`;
    if (/dd\s*[/.-]\s*mm/i.test(placeholder)) return `${dd}/${m}/${y}`;
    return `${m}/${dd}/${y}`;
  }
  /** The value a field of this type takes for `key` ('' = leave it: a date field for anything but the start date…). */
  function fieldValue(el, key, f) {
    const type = (el.getAttribute('type') || '').toLowerCase();
    if (['week', 'time', 'datetime-local', 'color', 'range'].includes(type)) return '';
    if (type === 'date' || type === 'month' || DATE_HINT.test(el.getAttribute('placeholder') || '')) {
      return key === 'notice' ? startDate(f.notice, type, el.getAttribute('placeholder') || '') : '';
    }
    const v = textValue(key, f);
    if (type === 'number') { const n = numberOf(v); return n == null ? '' : String(n); }
    return v;
  }
  // rich text boxes (Quill, Draft.js, ProseMirror, TipTap…): a contenteditable area instead of a textarea
  const RICH = '[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]';
  const richFields = (doc) => deepAll(doc, RICH).filter((el) => visible(el) && !el.parentElement?.closest('[contenteditable]:not([contenteditable="false"])'));
  const richEmpty = (el) => !clean(el.textContent);
  /** Types `v` into a rich text box the way a person would (the editor hears it); plain text as a fallback. */
  function setRich(el, v) {
    el.focus();
    const doc = el.ownerDocument;
    let ok = false;
    try { doc.getSelection()?.selectAllChildren(el); ok = doc.execCommand('insertText', false, v); } catch { /* not supported */ }
    if (!ok || richEmpty(el)) {
      el.textContent = v;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText', data: v }));
    }
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.blur();
  }
  /**
   * An application form is on this page (not a job description with a newsletter box): an upload for a resume, or two
   * of name / email / phone. `step` (a later step of a form the run is in): any field or a Next / Submit is enough.
   */
  function formReady(doc) {
    // on screen (a styled upload hides its input: its box counts); a form still hidden behind an Apply button doesn't
    const showing = (el) => Boolean(el.getClientRects().length || el.parentElement?.getClientRects().length);
    const files = deepAll(doc, 'input[type="file"]').some((i) => showing(i) && /resume|r[ée]sum[ée]|\bcv\b|curriculum/i.test(contextText(i)));
    if (files) return true;
    const keys = new Set();
    for (const el of deepAll(doc, 'input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset', 'search', 'checkbox', 'radio', 'password'].includes(type) || !visible(el)) continue;
      const k = keyFor(describe(el));
      if (['firstName', 'lastName', 'fullName', 'email', 'phone'].includes(k)) keys.add(k === 'lastName' || k === 'firstName' ? 'name' : k === 'fullName' ? 'name' : k);
    }
    return keys.size >= 2;
  }
  /** A sign-in or create-an-account form (a password box): the run never signs in or creates accounts. */
  const accountWall = (doc) => deepAll(doc, 'input[type="password"]').some(visible);

  /** What to look for in a list for `key`, best first. */
  function wantsFor(key, f) {
    if (EEO_NAMES[key] || key === 'pronouns') return eeoWants(key, f);
    if (YES_NO.has(key)) return [f[key]];
    if (key === 'country') return [f.country, ...(COUNTRY_NAMES[f.countryCode] || []), f.countryCode].filter(Boolean);
    if (key === 'state') return [f.state, f.stateCode].filter(Boolean);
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
    return (el, text = questionText(el)) => {
      const a = learned.get(normQuestion(text, company));
      if (!a) return null;
      const other = String(a.company || '').toLowerCase().trim();
      if (other.length >= 2 && other !== company.toLowerCase().trim() && a.value.toLowerCase().includes(other)) { out.stale++; return null; }
      return a;
    };
  }

  // ------------------------------------------------------------ switches and Yes / No buttons
  // A yes/no question can also be a toggle switch (role="switch", or a checkbox drawn as one: on = Yes) or two buttons
  // "Yes" / "No" instead of radios. Set from the person's saved answer or the profile (sponsorship, work authorization,
  // relocation, 18+…, a privacy notice when Standard answers say so); each is decided once per page, so a later refill
  // never flips what the person changed.
  const SWITCHY = /switch|toggle/i;
  const classOf = (n) => (typeof n?.className === 'string' ? n.className : n?.getAttribute?.('class') || '');
  function isSwitch(el) {
    if (el.getAttribute('role') === 'switch') return true;
    if (el.tagName !== 'INPUT' || el.type !== 'checkbox') return false;
    if (el.name && el.ownerDocument.querySelectorAll(`input[type="checkbox"][name="${CSS.escape(el.name)}"]`).length > 1) return false; // a list of boxes
    return [el, el.parentElement, el.parentElement?.parentElement].some((n) => n && SWITCHY.test(`${classOf(n)} ${n.getAttribute('data-testid') || ''}`));
  }
  const switchOn = (el) => (el.tagName === 'INPUT' ? el.checked : el.getAttribute('aria-checked') === 'true');
  // a cookie banner's switches ("Analytics cookies") are no application questions
  const COOKIES = '[id*="cookie" i], [class*="cookie" i], [id*="onetrust" i], [class*="onetrust" i], [id*="consent-banner" i], [class*="consent-banner" i], [id*="cmp" i][role="dialog"]';
  const switchBox = (el) => (visible(el) && el.getBoundingClientRect().width > 4 ? el : el.closest('label') || el.parentElement || el);
  function findSwitches(doc) {
    return [...doc.querySelectorAll('[role="switch"], input[type="checkbox"]')].filter((el) => isSwitch(el) && !el.disabled
      && el.getAttribute('aria-disabled') !== 'true' && !isCaptcha(el) && !standIn(el) && !el.closest(COOKIES) && visible(switchBox(el)));
  }
  /** A switch's question: its own label ("I will require visa sponsorship") when it has one, else its box's. */
  function switchQuestion(el) {
    const own = el.tagName === 'INPUT' ? clean(el.closest('label')?.textContent || el.ownerDocument.querySelector(`label[for="${CSS.escape(el.id || '')}"]`)?.textContent || '') : '';
    return own && !/^(yes|no|on|off)$/i.test(own) ? own : questionText(el);
  }
  const YES_TEXT = /^\s*yes\s*$/i;
  const NO_TEXT = /^\s*no\s*$/i;
  const PRESSABLE = 'button, [role="button"], [role="radio"]:not(input)';
  const pressedFlag = (b) => ['aria-pressed', 'aria-checked', 'aria-selected'].some((a) => b.getAttribute(a) === 'true')
    || /(^|[\s_-])(active|selected|checked|chosen)([\s_-]|$)|\bis-?(active|selected|checked)\b/i.test(classOf(b));
  /** Which of a Yes/No pair is pressed: 'Yes', 'No' or ''. Also when only the pressed one wears an extra class. */
  function pairValue(p) {
    if (pressedFlag(p.yes)) return 'Yes';
    if (pressedFlag(p.no)) return 'No';
    const a = new Set(classOf(p.yes).split(/\s+/).filter(Boolean));
    const b = new Set(classOf(p.no).split(/\s+/).filter(Boolean));
    if (a.size > b.size && [...b].every((c) => a.has(c))) return 'Yes';
    if (b.size > a.size && [...a].every((c) => b.has(c))) return 'No';
    return '';
  }
  /** Yes / No button pairs (not radios): [{ box, yes, no }]. */
  function yesNoPairs(doc) {
    const out = [];
    const seen = new Set();
    for (const yes of doc.querySelectorAll(PRESSABLE)) {
      if (!YES_TEXT.test(yes.textContent || '') || yes.disabled || !visible(yes) || yes.closest(COOKIES)) continue;
      let box = yes.parentElement;
      let no = null;
      for (let i = 0; i < 3 && box && box !== doc.body && !no; i++) {
        const btns = [...box.querySelectorAll(PRESSABLE)].filter(visible);
        if (btns.length > 4) break;
        no = btns.find((b) => b !== yes && NO_TEXT.test(b.textContent || '')) || null;
        if (!no) box = box.parentElement;
      }
      if (!no || seen.has(box) || box.querySelector('input[type="radio"]')) continue; // radios are filled as radios
      seen.add(box);
      out.push({ box, yes, no });
    }
    return out;
  }
  /** The question above a Yes/No pair: the box's aria label, else the label / heading / text just before it. */
  function pairQuestion(box) {
    const doc = box.ownerDocument;
    const aria = clean(box.getAttribute('aria-label') || byIds(doc, box.getAttribute('aria-labelledby')));
    if (aria) return aria;
    // the question written in the same box as the buttons ("Are you willing to relocate? [Yes] [No]")
    const copy = box.cloneNode(true);
    for (const b of copy.querySelectorAll(PRESSABLE)) b.remove();
    const own = clean(copy.textContent);
    if (own.length > 3 && !YES_TEXT.test(own) && !NO_TEXT.test(own)) return own.slice(0, 400);
    let node = box;
    for (let i = 0; i < 5 && node && node !== doc.body; i++, node = node.parentElement) {
      const lab = node.querySelector(':scope > label, :scope > legend, :scope > [class*="label" i], :scope > [class*="question" i], :scope > [class*="title" i], :scope > h3, :scope > h4, :scope > p');
      const t = lab && !lab.contains(box) ? clean(lab.textContent) : '';
      if (t && !YES_TEXT.test(t) && !NO_TEXT.test(t)) return t.slice(0, 400);
      const prev = node.previousElementSibling;
      const pt = prev && !prev.querySelector('input, select, textarea, button') ? clean(prev.textContent) : '';
      if (pt && pt.length <= 400) return pt;
    }
    return '';
  }
  const pairRequired = (box, q) => /\*\s*$/.test(q) || box.getAttribute('aria-required') === 'true'
    || Boolean(box.closest('fieldset, [class*="question" i], [class*="field" i]')?.querySelector('[class*="required" i]'));
  const yesNoOf = (v) => {
    const t = String(v ?? '').trim().toLowerCase();
    return /^(yes|y|true|on|1)\b/.test(t) ? true : /^(no|n|false|off|0)\b/.test(t) ? false : null;
  };
  /** Yes (on: true) / No (on: false) for a yes/no question from the saved answer or the profile; null = left alone. */
  function yesNoWant(q, el, f, saved) {
    const a = saved(el, q);
    if (a && yesNoOf(a.value) != null) return { on: yesNoOf(a.value), learned: a };
    const all = `${q} | ${describe(el)}`.toLowerCase();
    const key = keyFor(q) || keyFor(all);
    if (key === 'skip') {
      const k = eeoKeyFor(q, f);
      return ['hispanic', 'transgender', 'disability'].includes(k) && ['yes', 'no'].includes(f.eeo?.[k]) ? { on: f.eeo[k] === 'yes', key: k } : null;
    }
    if (YES_NO.has(key) && yesNoOf(f[key]) != null) return { on: yesNoOf(f[key]), key };
    if (f.acknowledgePolicies === 'yes' && POLICY.test(all) && !NOT_POLICY.test(all) && (isRequired(el) || /\*\s*$/.test(q))) return { on: true, key: 'policy' };
    return null;
  }
  const decided = new WeakSet(); // switches and pairs already set on this page
  function fillYesNo(doc, f, saved, out) {
    const note = (want) => (want.learned ? out.learned.push(want.learned.label || want.learned.q) : out.filled.push(want.key));
    for (const el of findSwitches(doc)) {
      if (decided.has(el)) continue;
      decided.add(el);
      const q = switchQuestion(el);
      const want = q && yesNoWant(q, el, f, saved);
      if (!want) continue;
      if (switchOn(el) !== want.on) el.click();
      putByUs.set(el, want.on ? 'Yes' : 'No');
      note(want);
      mark(switchBox(el), true);
    }
    for (const p of yesNoPairs(doc)) {
      if (decided.has(p.box) || pairValue(p)) continue;
      const q = pairQuestion(p.box);
      const want = q && yesNoWant(q, p.box, f, saved);
      if (!want) continue; // the AI may answer it (openQuestions)
      decided.add(p.box);
      (want.on ? p.yes : p.no).click();
      putByUs.set(p.box, want.on ? 'Yes' : 'No');
      note(want);
      mark(p.box, true);
    }
  }

  // Step by step (2026-12-24 user request: "fill step by step, your action is too rapid, make it work smoothly"): the
  // fields are filled one after another (fillSteps yields after each), fillPageSlow waits a moment between them so
  // the site's scripts (React re-renders, a State list that loads after Country…) keep up; fillPage does it all at once.
  /** Fills what the profile and the saved answers know, one field at a time: yields each field filled; returns the report. */
  function* fillSteps(doc, data, files = {}) {
    const f = data.fields;
    const out = { filled: [], learned: [], files: [], todo: [], skipped: 0, stale: 0 };
    const saved = savedFor(data, out);

    // text fields and selects (web components' too)
    for (const el of deepAll(doc, 'input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'checkbox', 'radio', 'file', 'password', 'search', 'image', 'reset'].includes(type) || el.disabled || el.readOnly) continue;
      if ((!visible(el) || standIn(el)) && !enhanced(el)) continue;
      const key = keyOf(el, f);
      if (key === 'skip') { out.skipped++; continue; }
      const isSelect = el.tagName === 'SELECT';
      if (isSelect ? el.value && el.selectedIndex > 0 : el.value.trim()) continue; // never overwrite
      if (!isSelect && isCombo(el)) continue; // custom dropdowns: fillCombos() picks in them
      // the person's own answer to this question beats the rules
      const a = saved(el);
      if (a && (isSelect ? chooseOption(el, a.value, false) : (setValue(el, el.type === 'number' ? numText(a.value) : a.value), true))) {
        putByUs.set(el, isSelect ? el.value : a.value);
        out.learned.push(a.label || a.q);
        mark(isSelect ? shownBox(el) : el, true);
        yield el;
        continue;
      }
      if (!key) continue;
      if (isSelect) {
        const wants = wantsFor(key, f);
        if (wants.length && chooseOption(el, wants, YES_NO.has(key))) { putByUs.set(el, el.value); out.filled.push(key); mark(shownBox(el), true); yield el; }
        continue;
      }
      const v = fieldValue(el, key, f);
      if (!v) continue;
      setValue(el, v);
      putByUs.set(el, v);
      out.filled.push(key);
      mark(el, true);
      yield el;
    }

    // rich text boxes: the saved answer, else the profile's text for that question (cover letter, why this job…)
    for (const el of richFields(doc)) {
      if (!richEmpty(el)) continue;
      const key = keyOf(el, f);
      if (key === 'skip') { out.skipped++; continue; }
      const a = saved(el);
      const v = a ? a.value : key && !YES_NO.has(key) ? textValue(key, f) : '';
      if (!v) continue;
      setRich(el, v);
      putByUs.set(el, v);
      if (a) out.learned.push(a.label || a.q); else out.filled.push(key);
      mark(el, true);
      yield el;
    }

    // yes/no radio questions
    const groups = new Map();
    for (const r of deepAll(doc, 'input[type="radio"]')) if (r.name && visible(r)) groups.set(r.name, [...(groups.get(r.name) || []), r]);
    for (const radios of groups.values()) {
      if (radios.some((r) => r.checked)) continue;
      let key = keyFor(groupQuestion(radios[0]));
      if (key === 'skip') key = eeoKeyFor(groupQuestion(radios[0]), f) || 'skip';
      if (key === 'skip') { out.skipped++; continue; }
      const a = saved(radios[0]);
      const mine = a && radios.find((r) => optionText(r).toLowerCase() === a.value.toLowerCase());
      if (mine) { mine.click(); putByUs.set(mine, a.value); out.learned.push(a.label || a.q); yield mine; continue; }
      if (!key) continue;
      let pick = null;
      if (YES_NO.has(key)) pick = f[key] ? radios.find((r) => new RegExp(`^\\s*${f[key]}\\b`, 'i').test(optionText(r))) : null;
      else if (['country', 'state', 'heardFrom', 'degree'].includes(key) || EEO_NAMES[key]) {
        // "What country do you live in?  ○ United States  ○ Other": the option naming the profile's
        const opts = radios.map((r) => ({ r, textContent: optionText(r), value: r.value }));
        pick = bestOption(opts, wantsFor(key, f), false)?.r || null;
      }
      if (pick) { pick.click(); putByUs.set(pick, optionText(pick)); out.filled.push(key); yield pick; }
    }

    // self-identification asked with boxes ("Race / ethnicity: select all that apply"): the person's answer
    const boxGroups = new Map();
    for (const c of deepAll(doc, 'input[type="checkbox"]')) {
      if (!visible(c) || c.disabled) continue;
      const q = boxSet(c) ? groupText(c) : groupQuestion(c);
      const rule = keyFor(q);
      const key = rule === 'skip' ? eeoKeyFor(q, f) : YES_NO.has(rule) && f[rule] ? rule : null;
      if (key && (EEO_NAMES[key] || YES_NO.has(key))) boxGroups.set(q, { key, boxes: [...(boxGroups.get(q)?.boxes || []), c] });
    }
    for (const { key, boxes } of boxGroups.values()) {
      if (boxes.length < 2 || boxes.some((c) => c.checked)) continue;
      if (YES_NO.has(key)) { // "Are you authorized to work in the US? (Y/N)  ☐ Yes ☐ No": a box per answer
        const hit = boxes.find((c) => new RegExp(`^\\s*${f[key]}\\b`, 'i').test(optionText(c)));
        if (hit && boxes.length <= 3) { hit.click(); putByUs.set(hit, 'on'); out.filled.push(key); yield hit; }
        continue;
      }
      const hit = bestOption(boxes.map((c) => ({ c, textContent: optionText(c), value: c.value })), eeoWants(key, f), false);
      if (hit) { hit.c.click(); putByUs.set(hit.c, 'on'); out.filled.push(key); yield hit.c; }
    }

    // required "I have read the privacy notice" boxes: only when the profile says to tick them (Standard answers)
    if (f.acknowledgePolicies === 'yes') {
      const boxes = new Map();
      for (const c of deepAll(doc, 'input[type="checkbox"]')) if (visible(c) && !c.disabled) boxes.set(c.name || c.id || questionText(c), [...(boxes.get(c.name || c.id || questionText(c)) || []), c]);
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

    // toggle switches and Yes / No buttons
    if (fillYesNo(doc, f, saved, out)) yield null;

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
    for (const input of deepAll(doc, 'input[type="file"]')) {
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
  /** Fills the page at once (fillSteps to the end): the report { filled, learned, files, todo, skipped, stale, uploads }. */
  function fillPage(doc, data, files = {}) {
    const g = fillSteps(doc, data, files);
    let r = g.next();
    while (!r.done) r = g.next();
    return r.value;
  }
  /** fillPage one field at a time, `pace` ms apart (`onStep(el)` after each: content.js scrolls to it for the person). */
  async function fillPageSlow(doc, data, files = {}, { pace = 120, onStep = null } = {}) {
    const g = fillSteps(doc, data, files);
    let r = g.next();
    while (!r.done) {
      try { onStep?.(r.value); } catch { /* only a view */ }
      await sleep(pace);
      r = g.next();
    }
    return r.value;
  }

  /**
   * The custom dropdowns fillPage leaves (Greenhouse's yes/no questions, Country, Location (City)…): picks the saved
   * answer or the profile's, waiting for each menu. Adds to `out` (fillPage's report) and returns it.
   */
  async function fillCombos(doc, data, out = { filled: [], learned: [], files: [], todo: [], skipped: 0, stale: 0 }, { pace = 0 } = {}) {
    const f = data.fields;
    const saved = savedFor(data, out);
    for (const el of deepAll(doc, 'input[role="combobox"]')) {
      if (pace) await sleep(pace);
      if (!isCombo(el) || el.disabled || !visible(el) || comboValue(el)) continue;
      const key = keyOf(el, f);
      if (key === 'skip') { out.skipped++; continue; }
      let got = '';
      const a = saved(el);
      if (a) {
        got = await pickCombo(el, [a.value]);
        if (got) { putByUs.set(el, got); out.learned.push(a.label || a.q); mark(comboBox(el), true); continue; }
      }
      if (!key) continue;
      if (key === 'location' || key === 'city') {
        const city = f.city || String(f.location || '').split(',')[0].trim();
        if (city) got = await pickCombo(el, [], { type: city, choose: (opts) => cityOption(opts, f.location || city) });
      } else if (YES_NO.has(key)) {
        if (f[key]) got = await pickCombo(el, [f[key]], { yesNo: true });
      } else if (key === 'heardFrom' || key === 'degree') got = await pickCombo(el, wantsFor(key, f));
      else if (key === 'school') {
        // long lists: type the first words, then pick the closest name
        if (f.school) got = await pickCombo(el, [], { type: f.school.split(/\s+/).slice(0, 3).join(' '), choose: (opts) => schoolOption(opts, f.school) });
      } else if (key === 'country' || key === 'state') {
        const wants = wantsFor(key, f);
        if (wants.length) got = await pickCombo(el, wants) || await pickTyped(el, wants);
      } else if (EEO_NAMES[key]) {
        got = await pickCombo(el, wantsFor(key, f));
      } else {
        const v = textValue(key, f);
        if (v && v.length <= 80) got = await pickCombo(el, [v]);
      }
      if (got) { putByUs.set(el, got); out.filled.push(key); mark(comboBox(el), true); }
    }
    // button dropdowns ("Country: Select One"): the saved answer or the profile's, the list read once opened
    for (const el of deepAll(doc, 'button[aria-haspopup], [role="combobox"]:not(input):not(select):not(textarea)')) {
      if (!isButtonCombo(el) || el.disabled || el.getAttribute('aria-disabled') === 'true' || !visible(el) || buttonValue(el)) continue;
      if (pace) await sleep(pace);
      const key = keyOf(el, f);
      if (key === 'skip') { out.skipped++; continue; }
      const a = saved(el);
      let got = a ? await pickButton(el, [a.value]) : '';
      if (got) { putByUs.set(el, got); out.learned.push(a.label || a.q); mark(el, true); continue; }
      if (!key) continue;
      if (key === 'location' || key === 'city') got = await pickButton(el, [], (opts) => cityOption(opts, f.location || f.city));
      else if (key === 'school') got = f.school ? await pickButton(el, [], (opts) => schoolOption(opts, f.school)) : '';
      else {
        const wants = YES_NO.has(key) || EEO_NAMES[key] || key === 'heardFrom' || key === 'degree' || key === 'country' || key === 'state' ? wantsFor(key, f) : [textValue(key, f)];
        if (wants.filter(Boolean).length) got = await pickButton(el, wants.filter(Boolean));
      }
      if (got) { putByUs.set(el, got); out.filled.push(key); mark(el, true); }
    }
    out.todo = requiredLeft(doc);
    return out;
  }

  // required: the field says so, its label ends in "*", or the question's label is styled required (Ashby: class
  // "_required_…", the "*" drawn by CSS)
  const isRequired = (el) => el.required || el.getAttribute('aria-required') === 'true' || /\*\s*$/.test(clean(describe(el).split(' | ')[0]))
    || Boolean(el.closest('fieldset, [role="radiogroup"], [role="group"], [class*="field" i], [class*="question" i]')?.querySelector('label[class*="required" i], legend[class*="required" i], [class*="question-title"][class*="required" i]'));
  /** Required fields still empty (orange outline): their names. */
  function requiredLeft(doc) {
    const todo = [];
    for (const el of deepAll(doc, 'input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'image', 'reset'].includes(type) || ((!visible(el) || standIn(el)) && !enhanced(el)) || !isRequired(el)) continue;
      const group = type === 'radio' || type === 'checkbox' ? groupBoxes(el) : null;
      const empty = group ? !group.some((x) => x.checked) : type === 'file' ? !el.files?.length
        : isCombo(el) ? !comboValue(el) : !String(el.value || '').trim();
      // a nameless group of boxes ("Select all that apply") counts once
      const id = (group && group.length > 1 ? `group:${groupKey(el)}` : '') || el.name || el.id || describe(el).slice(0, 40);
      if (empty && !todo.includes(id)) { todo.push(id); mark(isCombo(el) ? comboBox(el) : shownBox(el), false); }
    }
    for (const el of richFields(doc)) {
      if (!richEmpty(el) || !isRequired(el)) continue;
      const id = el.id || questionText(el).slice(0, 40) || 'text box';
      if (!todo.includes(id)) { todo.push(id); mark(el, false); }
    }
    for (const el of doc.querySelectorAll('button[aria-haspopup], [role="combobox"]:not(input):not(select):not(textarea)')) {
      if (!isButtonCombo(el) || !visible(el) || buttonValue(el) || !(el.getAttribute('aria-required') === 'true' || /\*|required/i.test(questionText(el)))) continue;
      const id = el.id || questionText(el).slice(0, 40);
      if (!todo.includes(id)) { todo.push(id); mark(el, false); }
    }
    // a required Yes / No question nobody answered (one we pressed counts, even if the site's look doesn't tell)
    for (const p of yesNoPairs(doc)) {
      if (pairValue(p) || putByUs.has(p.box) || picked.has(p.box)) continue;
      const q = pairQuestion(p.box);
      if (!pairRequired(p.box, q)) continue;
      const id = q.slice(0, 40) || 'Yes / No';
      if (!todo.includes(id)) { todo.push(id); mark(p.box, false); }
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
    const add = (els, kind, options, combo = false, yn = null) => { // combo: true (an input dropdown) | 'button'
      const raw = yn ? yn.q : kind === 'radio' || kind === 'checkbox' ? groupText(els[0]) || questionText(els[0]) : questionText(els[0]);
      const label = raw.replace(/\s*(\*|\((required|optional)\))\s*$/i, '').slice(0, 500);
      const all = `${raw} | ${describe(els[0])}`.toLowerCase();
      if (!label || label.length < 3 || skipLabels.has(label) || keyFor(all) === 'skip' || NEVER_LEARN.test(all)) return;
      if (out.some((q) => q.label === label && q.kind === kind)) return;
      const id = `q${out.length + 1}`;
      asked.set(id, { els, kind, combo, yn });
      const hint = ['text', 'textarea'].includes(kind) ? helpText(els[0]) : '';
      out.push({ id, label, ...(hint && { hint }), kind, options, required: els.some(isRequired), max: Number(els[0].maxLength) > 0 ? Number(els[0].maxLength) : 0, ...(combo && { combo: true }) });
    };
    const groups = new Map();
    for (const el of richFields(doc)) if (richEmpty(el) && !putByUs.has(el)) add([el], 'textarea', []);
    for (const el of deepAll(doc, 'input, textarea, select')) {
      const type = (el.getAttribute('type') || '').toLowerCase();
      if (['hidden', 'submit', 'button', 'file', 'password', 'search', 'image', 'reset', 'email', 'tel', 'week', 'time', 'datetime-local', 'color', 'range'].includes(type)
        || el.disabled || el.readOnly || !visible(el) || isCaptcha(el) || standIn(el)) continue;
      if (type === 'date' || type === 'month') { if (!el.value) add([el], 'date', [type]); continue; } // [type]: the format wanted
      if (isCombo(el)) { if (!comboValue(el)) add([el], 'select', [], true); continue; } // options: loadComboOptions()
      if (el.getAttribute('role') === 'combobox' || el.closest('[role="combobox"]')) continue;
      if (type === 'radio' || type === 'checkbox') {
        const k = `${type}:${groupKey(el)}`;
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
    // yes/no switches and button pairs the rules couldn't answer (never consents: those stay the person's)
    for (const el of findSwitches(doc)) {
      if (putByUs.has(el) || switchOn(el)) continue;
      const q = switchQuestion(el);
      if (q && !CONSENT.test(q)) add([el], 'radio', ['Yes', 'No'], false, { q, type: 'switch' });
    }
    for (const p of yesNoPairs(doc)) {
      if (pairValue(p) || putByUs.has(p.box)) continue;
      const q = pairQuestion(p.box);
      if (q && !CONSENT.test(q)) add([p.box], 'radio', ['Yes', 'No'], false, { q, type: 'pair', yes: p.yes, no: p.no });
    }
    // button dropdowns ("Select One": Workday, MUI…) the rules couldn't answer: their options are read when asked
    for (const el of deepAll(doc, 'button[aria-haspopup], [role="combobox"]:not(input):not(select):not(textarea)')) {
      if (!isButtonCombo(el) || el.disabled || el.getAttribute('aria-disabled') === 'true' || !visible(el) || buttonValue(el) || putByUs.has(el)) continue;
      add([el], 'select', [], 'button');
    }
    return out;
  }
  /** A button dropdown's options (opened and closed again). */
  async function readButtonOptions(el) {
    if (buttonValue(el)) return [];
    noteLists(el);
    el.focus();
    pressOption(el);
    const opts = (await waitOptions(el, 1500)).map((o) => optText(o)).filter(Boolean);
    el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true }));
    el.blur();
    await sleep(150);
    return opts.length > 80 ? [] : opts;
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
      const options = !f ? [] : f.combo === 'button' ? await readButtonOptions(f.els[0]) : await readComboOptions(f.els[0]);
      // a typeahead (its options show only after typing: a place search…): asked as text, the answer is typed in
      if (options.length) out.push({ ...q, options });
      else if (f && f.combo !== 'button') out.push({ ...q, kind: 'text', options: [] });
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
      if (f.combo === 'button') {
        const got = a.value ? await pickButton(el, [a.value]) : '';
        if (got) { putByUs.set(el, got); el.style.outline = '2px solid #8b5cf6'; done.push({ label: q.label, source: a.source }); }
        await sleep(200);
        continue;
      }
      if (f.combo) {
        const got = await pickCombo(el, [a.value]);
        if (got) { putByUs.set(el, got); comboBox(el).style.outline = '2px solid #8b5cf6'; done.push({ label: q.label, source: a.source }); }
        await sleep(200);
        continue;
      }
      if (f.yn) {
        const on = yesNoOf(a.value);
        if (on == null || putByUs.has(el) || (f.yn.type === 'pair' && (pairValue(f.yn) || picked.has(el)))) continue;
        if (f.yn.type === 'switch') { if (switchOn(el) !== on) el.click(); } else (on ? f.yn.yes : f.yn.no).click();
        decided.add(el);
        putByUs.set(el, on ? 'Yes' : 'No');
        const shown = f.yn.type === 'switch' ? switchBox(el) : el;
        shown.style.outline = '2px solid #8b5cf6';
        shown.style.outlineOffset = '1px';
        done.push({ label: q.label, source: a.source });
        continue;
      }
      if (f.kind === 'select') ok = !(el.value && el.selectedIndex > 0) && chooseOption(el, a.value, false);
      else if (f.kind === 'radio') {
        // the option as written, else the closest one ("Yes, I live in one of these hubs" for "Yes")
        const r = f.els.find((x) => optionText(x).toLowerCase() === String(a.value).toLowerCase())
          || (a.value ? bestOption(f.els.map((x) => ({ x, textContent: optionText(x), value: x.value })), [String(a.value)], false)?.x : null);
        if (r && !f.els.some((x) => x.checked)) { r.click(); ok = true; }
      } else if (f.kind === 'checkbox') {
        const opts = f.els.map((x) => ({ x, textContent: optionText(x), value: x.value }));
        for (const v of a.values || []) {
          const c = f.els.find((x) => optionText(x).toLowerCase() === String(v).toLowerCase()) || bestOption(opts, [String(v)], false)?.x;
          if (c && !c.checked) { c.click(); ok = true; await sleep(80); }
        }
      } else if (el.isContentEditable) { if (richEmpty(el) && a.value) { setRich(el, a.value); ok = true; } } else if (!String(el.value || '').trim() && a.value) {
        const v = el.type === 'number' ? numText(a.value) : a.value; // "5 years" -> 5 for a number box
        if (v !== '') { setValue(el, v); ok = true; }
      }
      if (!ok) continue;
      await sleep(120); // one answer at a time: the page's own checks run between them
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
      // a switch the person flipped, a Yes / No button pair they pressed (yesNoTarget)
      if ((el.matches?.('[role="switch"], input[type="checkbox"]') && isSwitch(el)) || picked.has(el)) {
        const label = picked.has(el) ? pairQuestion(el) : switchQuestion(el);
        const value = picked.has(el) ? picked.get(el) : switchOn(el) ? 'Yes' : 'No';
        const all = `${label} | ${describe(el)}`.toLowerCase();
        if (label && keyFor(all) !== 'skip' && !NEVER_LEARN.test(all) && !CONSENT.test(label) && putByUs.get(el) !== value) {
          out.set(label.toLowerCase(), { label: label.replace(/\s*(\*|\((required|optional)\))\s*$/i, '').slice(0, 300), kind: 'radio', value });
        }
        continue;
      }
      if (isButtonCombo(el)) {
        const label = questionText(el);
        const value = buttonValue(el);
        const all = `${label} | ${describe(el)}`.toLowerCase();
        if (label && value && keyFor(all) !== 'skip' && !NEVER_LEARN.test(all) && putByUs.get(el) !== value) {
          out.set(label.toLowerCase(), { label: label.replace(/\s*(\*|\((required|optional)\))\s*$/i, '').slice(0, 300), kind: 'select', value });
        }
        continue;
      }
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

  // the Yes / No the person pressed in each pair (content.js tells: yesNoTarget on their click)
  const picked = new WeakMap();
  /** For a click by the person: the switch, or the Yes / No pair's box (its answer noted), to remember; else null. */
  function yesNoTarget(target) {
    const sw = target?.closest?.('[role="switch"]');
    if (sw) return sw;
    const b = target?.closest?.(PRESSABLE);
    if (!b || !(YES_TEXT.test(b.textContent || '') || NO_TEXT.test(b.textContent || ''))) return null;
    const p = yesNoPairs(b.ownerDocument).find((x) => x.yes === b || x.no === b);
    if (!p) return null;
    picked.set(p.box, b === p.yes ? 'Yes' : 'No');
    decided.add(p.box);
    return p.box;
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

  // job boards whose terms forbid automated tools: a 🤖 run never opens or clicks through them
  const AUTO_BLOCKED = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice|lensa|jobright)\.[a-z.]+$/i;
  /**
   * Where a 🤖 run can start for a job that has no known form link (needs the "all sites" permission): any https page
   * that isn't on a job board, e.g. the company's careers page or a listing with an Apply button. '' = none.
   */
  function autoStartUrl(u) {
    const form = applyFormUrl(u);
    if (form) return form;
    let url;
    try { url = new URL(u); } catch { return ''; }
    if (url.protocol !== 'https:' || AUTO_BLOCKED.test(url.hostname)) return '';
    url.hash = '';
    return url.href;
  }

  globalThis.JCFill = {
    RULES, keyFor, describe, contextText, normQuestion, questionText, fillPage, fillPageSlow, fillSteps, fillCombos, collectAnswers, bestOption, wantsFor, eeoKeyFor, eeoWants, setValue, setFile, dropFile, attached, asksResume,
    requiredLeft, openQuestions, loadComboOptions, applyAnswers, NEVER_LEARN, applyFormUrl, POLICY, NOT_POLICY, isCombo, comboValue,
    yesNoTarget, findSwitches, yesNoPairs, yesNoOf, deepAll, formReady, accountWall, numberOf, startDate, autoStartUrl, AUTO_BLOCKED,
  };
})();
