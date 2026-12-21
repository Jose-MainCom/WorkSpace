// Job Collector's sidebar (Chrome side panel, opened with the toolbar icon). Shows what content.js did on the tab in
// front: the page's own icon and site, what was filled, what is left for the person, the tailored files and the
// buttons (Fill again, Remember my answers, Mark applied), which content.js carries out on the page. On a page it
// hasn't filled: "Fill this page" (never on LinkedIn, Indeed, ZipRecruiter, Glassdoor or Dice).

const BLOCKED = /(^|\.)(linkedin|indeed|ziprecruiter|glassdoor|dice)\.com$/i;
const $ = (id) => document.getElementById(id);
const send = (msg) => new Promise((resolve) => chrome.runtime.sendMessage(msg, (r) => resolve(r || { ok: false, error: chrome.runtime.lastError?.message || 'No answer from the extension.' })));
let tab = null;
let cfg = {};
let windowId = null;

$('opts').onclick = (e) => { e.preventDefault(); chrome.runtime.openOptionsPage(); };
$('openApp').onclick = (e) => { e.preventDefault(); if (cfg.server) chrome.tabs.create({ url: `${cfg.server.replace(/\/+$/, '')}/app.html#queue` }); };

// ---------------------------------------------------------------- the report (HTML made by content.js)
// Built by our own content script with every page value escaped; cleaned again here before it is shown.
const TAGS = new Set(['DIV', 'P', 'B', 'I', 'EM', 'STRONG', 'SPAN', 'UL', 'OL', 'LI', 'A', 'BUTTON', 'BR', 'SMALL']);
const ATTRS = new Set(['class', 'data-act', 'title', 'style', 'href', 'target', 'rel']);
function clean(html) {
  const t = document.createElement('template');
  t.innerHTML = html;
  for (const el of [...t.content.querySelectorAll('*')]) {
    if (!TAGS.has(el.tagName)) { el.remove(); continue; }
    for (const a of [...el.attributes]) {
      if (!ATTRS.has(a.name)) el.removeAttribute(a.name);
      else if (a.name === 'href' && !/^https?:\/\//i.test(a.value)) el.removeAttribute('href');
    }
    if (el.tagName === 'A') { el.target = '_blank'; el.rel = 'noopener noreferrer'; }
    if (el.tagName === 'BUTTON') el.type = 'button';
  }
  return t.content;
}

const KIND = {
  filled: (s) => (s.todo ? [`${s.todo} left for you`, 'todo'] : ['✓ Filled', 'ok']),
  applied: () => ['✓ Applied', 'ok'],
  working: () => ['Filling…', ''],
  needs: () => ['Needs you', 'bad'],
  error: () => ['Problem', 'bad'],
  blocked: () => ['Not filled', 'off'],
  noform: () => ['No form yet', 'off'],
  ready: () => ['Application site', ''],
};
function chip(status) {
  const k = KIND[status?.kind];
  $('chip').hidden = !k;
  if (!k) return;
  const [text, cls] = k(status);
  $('chip').textContent = text;
  $('chip').className = `chip ${cls}`;
}

function siteLine(st) {
  let host = '';
  try { host = new URL(tab?.url || st?.url || '').hostname; } catch { /* no access to this tab's address */ }
  $('host').textContent = host || (tab ? 'This tab' : 'No tab');
  // the page's own icon (Chrome's favicon cache: the "favicon" permission), so it is clear which site this is about
  const pageUrl = tab?.url || st?.url || '';
  const fav = /^https?:/.test(pageUrl) ? chrome.runtime.getURL(`/_favicon/?pageUrl=${encodeURIComponent(pageUrl)}&size=32`) : '';
  $('favicon').hidden = !fav;
  if (fav) $('favicon').src = fav;
  const k = st?.status?.kind;
  $('kind').textContent = BLOCKED.test(host) ? 'This site forbids automated tools: apply with its own tools, or on the company\'s site.'
    : k === 'filled' || k === 'working' || k === 'applied' ? 'Application form'
      : k === 'noform' ? 'Application site: no form on this page yet'
        : k === 'ready' ? (st.status.text || 'Application site') : '';
  return host;
}

async function render(st) {
  const host = siteLine(st);
  chip(st?.status);
  if (st?.html) {
    $('idle').hidden = true;
    $('report').hidden = false;
    $('report').replaceChildren(clean(st.html));
    $('report').querySelectorAll('[data-act]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        const r = await send({ type: 'tab-act', tabId: tab.id, act: b.dataset.act });
        if (!r.ok) { b.disabled = false; $('report').insertAdjacentHTML('beforeend', '<p class="bad">The page didn\'t answer: reload it, then press Fill again.</p>'); }
      };
    });
    return;
  }
  $('report').hidden = true;
  $('idle').hidden = false;
  const fill = $('fill');
  fill.disabled = false;
  fill.textContent = 'Fill this page';
  if (!cfg.ready) {
    $('idleText').innerHTML = '<span class="bad">Set up the extension first:</span> open Options and enter your Job Collector address and API token.';
    fill.textContent = 'Open Options';
    fill.onclick = () => chrome.runtime.openOptionsPage();
    return;
  }
  if (BLOCKED.test(host)) {
    $('idleText').innerHTML = '<span class="bad">This site forbids automated tools</span>, so Job Collector doesn\'t fill it. Use its own Easy Apply / saved profile, or open the company\'s own application form.';
    fill.disabled = true;
    return;
  }
  if (st?.status?.kind === 'working') {
    $('idleText').textContent = 'Filling the form on this page…';
    fill.disabled = true;
    return;
  }
  $('idleText').textContent = st?.status?.kind === 'noform'
    ? 'No application form on this page yet. Click the site\'s Apply button, then Fill this page.'
    : 'Fills the application form on this page from your profile and attaches the tailored resume. Check it, then click Submit yourself.';
  fill.onclick = fillPage;
}

/** "Fill this page" on a page content.js doesn't run on by itself: put it there (asking for the site when needed). */
async function fillPage() {
  const fill = $('fill');
  fill.disabled = true;
  const inject = () => chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js', 'content.js'] });
  try {
    try { await inject(); } catch (e) {
      // no access to this site yet (the toolbar click grants it only for that moment): ask for it once
      const origin = new URL(tab.url || '').origin;
      if (!/^https?:/.test(origin) || !(await chrome.permissions.request({ origins: [`${origin}/*`] }))) throw e;
      await inject();
    }
    await chrome.tabs.sendMessage(tab.id, { type: 'jc-fill' }).catch(() => {});
    $('idleText').textContent = 'Filling the form on this page…';
  } catch (e) {
    $('idleText').innerHTML = '';
    $('idleText').append(Object.assign(document.createElement('span'), { className: 'bad', textContent: 'Can\'t fill this page: ' }), e.message || 'no access');
    fill.disabled = false;
  }
}

async function refresh() {
  [tab] = await chrome.tabs.query({ active: true, windowId });
  const st = tab ? await send({ type: 'tab-state', tabId: tab.id }) : null;
  await render(st?.ok ? st.data : null);
}

(async () => {
  windowId = (await chrome.windows.getCurrent()).id;
  const c = await send({ type: 'config' });
  cfg = c.ok ? c.data : {};
  $('openApp').hidden = !cfg.server;
  // tells background.js this window has a sidebar (the page's own small bar steps aside) and gets each tab's report
  const port = chrome.runtime.connect({ name: 'jc-sidebar' });
  port.postMessage({ type: 'hello', windowId });
  port.onMessage.addListener((m) => { if (m?.type === 'state' && tab && m.tabId === tab.id) render(m.state); });
  chrome.tabs.onActivated.addListener((info) => { if (info.windowId === windowId) refresh(); });
  chrome.tabs.onUpdated.addListener((tabId, info) => { if (tab && tabId === tab.id && (info.url || info.favIconUrl || info.status === 'complete')) refresh(); });
  chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync') send({ type: 'config' }).then((r) => { if (r.ok) { cfg = r.data; refresh(); } }); });
  await refresh();
})();
