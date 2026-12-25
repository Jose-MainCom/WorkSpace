// Job Collector Autofill: talks to the person's Job Collector server with their API token (Settings → Gmail & account
// → API token). Only the service worker makes requests; pages never see the token.
//
// 🤖 Automatic applying: the Job Collector page (through bridge.js) hands over prepared jobs. One at a time, their
// company application form opens in a background tab; content.js fills it, attaches the resume and clicks Submit after
// a countdown, then reports back. A CAPTCHA pauses the run: its tab comes to the front, the person solves it (never
// the extension) and content.js goes on by itself. Forms with a question it can't answer are left open for the person.
// Never on LinkedIn, Indeed, ZipRecruiter, Glassdoor, Dice, Lensa or Jobright (fill.js AUTO_BLOCKED). Greenhouse, Lever,
// Ashby and Workable forms open directly (fill.js applyFormUrl); with the "all sites" permission (Options → Allow
// career sites) any other job page too (autoStartUrl): content.js clicks its way to the form like a person ("Apply",
// "Apply manually"…, at most MAX_HOPS pages, `auto-hop`), this worker loads the fill scripts on those pages and follows
// a new tab the page opens for the form. At most `dailyLimit` applications a day.

importScripts('fill.js'); // JCFill.applyFormUrl

const DEFAULTS = { server: '', token: '', autoFill: true, markApplied: true, learn: true, smart: true, dailyLimit: 25, countdown: 10, view: 'sidebar' };
const cfg = () => chrome.storage.sync.get(DEFAULTS);
const PAUSE_MS = 6000; // between two applications
const WATCHDOG = 'jc-run-watchdog';
const JOB_MINUTES = 4; // a form that hasn't finished by then is left for the person (each page on the way: 4 more)
const MAX_HOPS = 5; // pages a run clicks through to reach a job's form
const ALL_SITES = { origins: ['https://*/*'] }; // Options → "Allow career sites": runs on any company's page
const anySite = () => chrome.permissions.contains(ALL_SITES).catch(() => false);
const WAIT_MINUTES = 10; // how long a paused job (a CAPTCHA) waits for the person; content.js has the same number
const RETRY = 'jc-retry-applied';
const RETRY_DAYS = 7; // an "applied" Job Collector couldn't be told about is tried again every minute, this long
const MAX_SENT = 2000;

function base64(buf) {
  const bytes = new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function call(path, { method = 'GET', body, raw = false } = {}) {
  const { server, token } = await cfg();
  if (!server || !token) throw new Error('Set up the extension first: open its Options and enter your Job Collector address and API token.');
  let res;
  try {
    res = await fetch(`${server.replace(/\/+$/, '')}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new Error(`Can't reach ${server}. Is Job Collector running there?`);
  }
  if (raw && res.ok) return { b64: base64(await res.arrayBuffer()), type: res.headers.get('content-type') };
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(res.status === 401 ? 'Job Collector refused the API token: create a new one (Settings → Gmail & account) and paste it in the Options.' : data.error || `HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

// ---------------------------------------------------------------- the bridge to the Job Collector page
/** Match pattern for an origin: ports aren't part of Chrome match patterns (a host's pattern covers all its ports). */
const originPattern = (origin) => { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*`; };

// one at a time (saving the Options both changes the address and asks for it)
let bridgeChain = Promise.resolve();
function registerBridge() {
  bridgeChain = bridgeChain.catch(() => {}).then(async () => {
    const { server } = await cfg();
    await chrome.scripting.unregisterContentScripts({ ids: ['jc-bridge'] }).catch(() => {});
    if (!server || !(await chrome.permissions.contains({ origins: [originPattern(server)] }))) return;
    await chrome.scripting.registerContentScripts([{ id: 'jc-bridge', matches: [originPattern(server)], js: ['bridge.js'], runAt: 'document_start', persistAcrossSessions: true }]);
  });
  return bridgeChain;
}
chrome.runtime.onInstalled.addListener(() => { registerBridge().catch(() => {}); });
// "applied" answers still to deliver (the browser was closed meanwhile): keep trying
chrome.runtime.onStartup.addListener(async () => {
  if (Object.keys((await chrome.storage.local.get('pendingApplied')).pendingApplied || {}).length) chrome.alarms.create('jc-retry-applied', { periodInMinutes: 1 });
});
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.server) registerBridge().catch(() => {}); });

const ports = new Set();
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'jc-bridge') return;
  // only the Job Collector page set in Options (bridge.js is registered for its host; the port must match too)
  const allowed = cfg().then(({ server }) => {
    let origin = port.sender?.origin;
    try { origin ||= new URL(port.sender.url).origin; } catch { /* no url */ }
    return Boolean(server) && origin === server;
  });
  ports.add(port);
  port.onDisconnect.addListener(() => ports.delete(port));
  port.onMessage.addListener(async (m) => {
    const answer = (ok, data, error) => { try { port.postMessage({ reply: m.id, ok, data, error }); } catch { /* page gone */ } };
    if (!(await allowed)) { ports.delete(port); return answer(false, null, 'This page is not the Job Collector address set in the extension\'s Options.'); }
    try {
      if (m.cmd === 'ping') {
        const c = await cfg();
        const waiting = await pending();
        return answer(true, { version: chrome.runtime.getManifest().version, ready: Boolean(c.server && c.token), run: await view(), limit: c.dailyLimit, today: await appliedToday(), anySite: await anySite(),
          pending: Object.keys(waiting).length, pendingError: Object.values(waiting)[0]?.error || '' });
      }
      if (m.cmd === 'start') return answer(true, await startRun(m.data?.jobs));
      if (m.cmd === 'stop') return answer(true, await stopRun());
      if (m.cmd === 'focus') return answer(true, await focusCurrent());
      if (m.cmd === 'open') return answer(true, await openForPerson(String(m.data?.id || ''), m.data?.url));
      // the person marked jobs applied on the Auto apply page (saved there): the run's results follow, never sent again
      const ids = (Array.isArray(m.data?.ids) ? m.data.ids : []).filter((x) => typeof x === 'string').slice(0, 1000);
      if (m.cmd === 'applied') {
        for (const id of ids) await markedApplied(id, 'You marked it applied.', 'hand');
        return answer(true, await view());
      }
      if (m.cmd === 'unapplied') { await forgetMarked(ids); return answer(true, await view()); }
      return answer(false, null, 'Unknown command.');
    } catch (e) { return answer(false, null, e.message); }
  });
});

// ---------------------------------------------------------------- 🤖 the run
const getRun = async () => (await chrome.storage.session.get('run')).run || null;
const setRun = (run) => chrome.storage.session.set({ run });
const day = () => new Date().toISOString().slice(0, 10);
async function appliedToday() {
  const { applied } = await chrome.storage.local.get('applied');
  return applied?.day === day() ? applied.count : 0;
}
async function countApplied() {
  await chrome.storage.local.set({ applied: { day: day(), count: (await appliedToday()) + 1 } });
}

async function view(run) {
  run ??= await getRun();
  if (!run) return null;
  const c = await cfg();
  const cur = run.jobs.find((j) => j.id === run.current);
  return {
    active: run.active, total: run.jobs.length, done: run.results.length, skipped: run.skipped, limitHit: Boolean(run.limitHit),
    current: cur ? { id: cur.id, title: cur.title, company: cur.company } : null,
    ids: run.jobs.map((j) => j.id), // the page never sends these again while the run is on
    waiting: run.waiting && run.waiting.id === run.current ? { reason: run.waiting.reason, since: run.waiting.since } : null,
    results: run.results, today: await appliedToday(), limit: c.dailyLimit,
  };
}
async function broadcast(run) {
  const v = await view(run);
  for (const p of ports) { try { p.postMessage({ event: 'run', run: v }); } catch { ports.delete(p); } }
}

async function startRun(jobs) {
  const c = await cfg();
  if (!c.server || !c.token) throw new Error('Set up the extension first: its Options need your Job Collector address and API token.');
  if ((await getRun())?.active) throw new Error('Already applying: wait for it to finish, or stop it first.');
  const left = Math.max(0, Number(c.dailyLimit) - (await appliedToday()));
  if (!left) throw new Error(`Today's limit is reached (${c.dailyLimit} applications). You can change it in the extension's Options.`);
  const ids = new Set();
  const all = (Array.isArray(jobs) ? jobs : []).filter((j) => j && typeof j.id === 'string' && typeof j.url === 'string' && !ids.has(j.id) && ids.add(j.id)).slice(0, 200); // each job once
  // never a second application: jobs this browser already sent (or the person marked applied), even when Job Collector
  // didn't hear of it (it was unreachable: the "applied" is still being retried)
  const sent = await sentIds();
  const fresh = all.filter((j) => !sent[j.id]);
  const wide = await anySite(); // career sites allowed: any job page that isn't a job board
  const list = fresh.map((j) => ({ id: j.id, title: String(j.title || '').slice(0, 150), company: String(j.company || '').slice(0, 120), url: wide ? JCFill.autoStartUrl(j.url) : JCFill.applyFormUrl(j.url) }))
    .filter((j) => j.url).slice(0, left);
  if (!list.length) {
    throw new Error(fresh.length ? (wide ? 'None of these jobs has a page the extension can apply on (job boards like LinkedIn and Indeed are left to you).'
      : 'None of these jobs has a company application form the extension can submit (Greenhouse, Lever, Ashby, Workable). Allow career sites in the extension\'s Options to apply on other company pages too.')
      : 'This browser already sent all of these applications: they are being marked applied in Job Collector.');
  }
  if (fresh.length < all.length) for (const j of all) if (sent[j.id]) saveApplied(j.id); // tell Job Collector again
  const run = { active: true, jobs: list, results: [], i: -1, current: null, tabId: null, skipped: all.length - list.length,
    countdown: Math.min(Math.max(Number(c.countdown) || 10, 5), 60), startedAt: Date.now() };
  await setRun(run);
  next();
  return view(run);
}

async function stopRun() {
  const run = await getRun();
  if (!run?.active) return view(run);
  run.active = false;
  if (run.current && !run.results.some((r) => r.id === run.current)) {
    const j = run.jobs.find((x) => x.id === run.current);
    run.results.push({ id: j.id, title: j.title, company: j.company, status: 'needs', reason: 'Stopped: its tab is still open, finish it yourself.' });
  }
  run.current = null;
  run.tabId = null;
  run.waiting = null;
  await setRun(run);
  await chrome.alarms.clear(WATCHDOG);
  setBadge('');
  await broadcast(run);
  return view(run);
}

// ---------------------------------------------------------------- ⏸ waiting for the person (a CAPTCHA)
const setBadge = (text) => {
  chrome.action.setBadgeText({ text }).catch(() => {});
  if (text) chrome.action.setBadgeBackgroundColor({ color: '#d97706' }).catch(() => {});
};
/** Brings the run's current tab (and its window) to the front. */
async function focusCurrent() {
  const run = await getRun();
  if (!run?.active || run.tabId == null) throw new Error('No job is open right now.');
  const tab = await chrome.tabs.update(run.tabId, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  return view(run);
}
/**
 * "▶ Open & fill" on a job the run left for the person: its tab comes to the front (opened again at the page where it
 * stopped, else the job's page, when it was closed) and that page is filled for this job, step by step; the person
 * finishes and sends it. Never submits by itself.
 */
async function openForPerson(id, fallbackUrl = '') {
  if (!id) throw new Error('Which job?');
  const run = await getRun();
  const result = run?.results.find((r) => r.id === id);
  const job = run?.jobs.find((j) => j.id === id);
  let tab = result?.tabId != null ? await chrome.tabs.get(result.tabId).catch(() => null) : null;
  if (tab) {
    tab = await chrome.tabs.update(tab.id, { active: true });
  } else {
    const url = [result?.url, job?.url, String(fallbackUrl || '')].find((u) => /^https:\/\//.test(u || ''));
    if (!url) throw new Error('This job has no page to open.');
    let host = '';
    try { host = new URL(url).hostname; } catch { throw new Error('This job has no page to open.'); }
    if (JCFill.AUTO_BLOCKED?.test?.(host)) throw new Error('This job is on a job board the extension never fills: open it and apply there yourself.');
    tab = await chrome.tabs.create({ url, active: true });
    await new Promise((resolve) => {
      const done = () => { chrome.tabs.onUpdated.removeListener(on); clearTimeout(cap); resolve(); };
      const on = (tabId, info) => { if (tabId === tab.id && info.status === 'complete') done(); };
      const cap = setTimeout(done, 30000);
      chrome.tabs.onUpdated.addListener(on);
    });
    if (result) { result.tabId = tab.id; await setRun(run); }
  }
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  // the fill scripts (a page that has them already ignores the second load), then "fill this page for that job"
  await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js', 'content.js'] }).catch(() => {});
  for (let i = 0; i < 3; i++) {
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'jc-fill', matchId: id }).catch(() => null);
    if (r?.ok) return view(run);
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error('The page is open, but the extension can\'t fill it (allow career sites in its Options, or click the light bulb there).');
}
/** content.js found a CAPTCHA: the run waits (longer watchdog), the tab comes to the front, the badge says "!". */
async function waitFor(id, reason, tabId) {
  const run = await getRun();
  if (!run?.active || run.current !== id || (tabId != null && tabId !== run.tabId)) return;
  run.waiting = { id, reason: String(reason || '').slice(0, 200), since: Date.now() };
  await setRun(run);
  await chrome.alarms.create(WATCHDOG, { delayInMinutes: WAIT_MINUTES + 1 });
  setBadge('!');
  await focusCurrent().catch(() => {});
  await broadcast(run);
}
/** The person solved it: back to the normal time limit. */
async function resumed(id) {
  const run = await getRun();
  if (!run?.active || run.current !== id || !run.waiting) return;
  run.waiting = null;
  await setRun(run);
  await chrome.alarms.create(WATCHDOG, { delayInMinutes: JOB_MINUTES });
  setBadge('');
  await broadcast(run);
}

async function next() {
  const run = await getRun();
  if (!run?.active) return;
  const c = await cfg();
  run.i += 1;
  if (run.i >= run.jobs.length || (await appliedToday()) >= Number(c.dailyLimit)) {
    run.active = false;
    run.current = null;
    run.tabId = null;
    run.limitHit = run.i < run.jobs.length;
    run.waiting = null;
    await setRun(run);
    await chrome.alarms.clear(WATCHDOG);
    await broadcast(run);
    return;
  }
  const job = run.jobs[run.i];
  const tab = await chrome.tabs.create({ url: job.url, active: false });
  run.current = job.id;
  run.tabId = tab.id;
  run.hops = 0;
  run.hopAt = 0;
  await setRun(run);
  await chrome.alarms.create(WATCHDOG, { delayInMinutes: JOB_MINUTES });
  await broadcast(run);
}

// ---------------------------------------------------------------- "applied", told to Job Collector for sure
// A sent application must end up "applied" in Job Collector, or the job comes back to New (and Auto apply).
// The request is tried at once; if Job Collector can't be reached (or answers with an error) it is kept in
// `pendingApplied` and tried again every minute for RETRY_DAYS. `from` makes a late or repeated one harmless: it never
// takes a job back from Interview, Offer… Jobs sent from this browser are remembered (`sentIds`), so a run never
// submits them again, whatever the server says meanwhile.
const sentIds = async () => (await chrome.storage.local.get('sentIds')).sentIds || {};
const sentAt = (v) => (typeof v === 'number' ? v : v?.at || 0);
/** how: 'sent' (submitted in this browser, or confirmed by the site) or 'hand' (marked applied on the Auto apply page). */
async function rememberSent(id, how = 'sent') {
  const sent = await sentIds();
  if (sent[id]?.how === 'sent' && how === 'hand') return;
  sent[id] = { at: Date.now(), how };
  const keep = Object.entries(sent).sort((a, b) => sentAt(b[1]) - sentAt(a[1])).slice(0, MAX_SENT);
  await chrome.storage.local.set({ sentIds: Object.fromEntries(keep) });
}
/** Undo of "mark applied" on the page: forgotten, unless this browser really sent it. */
async function forgetMarked(ids) {
  const sent = await sentIds();
  for (const id of ids) if (sent[id]?.how === 'hand') delete sent[id];
  await chrome.storage.local.set({ sentIds: sent });
}
const pending = async () => (await chrome.storage.local.get('pendingApplied')).pendingApplied || {};
const setPending = (p) => chrome.storage.local.set({ pendingApplied: p });
/** Tells Job Collector the job was applied to; true = done, false = kept for a retry. */
async function saveApplied(id) {
  await rememberSent(id);
  try {
    await call(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'applied', from: ['new', 'skipped'] } });
    const p = await pending();
    if (p[id]) { delete p[id]; await setPending(p); }
    return true;
  } catch (e) {
    if (e.status === 404) return true; // the job was removed from Job Collector: nothing to mark
    const p = await pending();
    p[id] ||= { since: Date.now() };
    p[id].error = e.message;
    await setPending(p);
    await chrome.alarms.create(RETRY, { periodInMinutes: 1 });
    return false;
  }
}
async function retryApplied() {
  const p = await pending();
  for (const [id, it] of Object.entries(p)) {
    if (Date.now() - it.since > RETRY_DAYS * 86400_000) { delete p[id]; continue; }
    try {
      await call(`/api/matches/${encodeURIComponent(id)}`, { method: 'PATCH', body: { status: 'applied', from: ['new', 'skipped'] } });
      delete p[id];
      await chrome.storage.local.set({ appliedEvent: { id, at: Date.now() } }); // open Job Collector pages update
    } catch (e) {
      if (e.status === 404) delete p[id];
      else { it.error = e.message; break; } // still unreachable: the next minute
    }
  }
  await setPending(p);
  if (!Object.keys(p).length) await chrome.alarms.clear(RETRY);
}

/**
 * The person marked a job applied (a form's panel, the site's confirmation after their own Submit, or Job Collector's
 * Auto apply page): the Job Collector page hears of it through bridge.js, which watches `appliedEvent` in storage
 * (the service worker may have restarted since the page connected, so its ports are gone). A run's "needs you" result
 * for the job becomes "applied"; the run's current job is finished as applied.
 */
async function markedApplied(id, reason = 'You marked it applied.', how = 'sent') {
  await rememberSent(id, how);
  await chrome.storage.local.set({ appliedEvent: { id, at: Date.now() } });
  const run = await getRun();
  if (run?.active && run.current === id && !run.results.some((r) => r.id === id)) {
    await finishJob(id, 'applied', reason, null, { saved: true });
    return;
  }
  const res = run?.results.find((r) => r.id === id);
  if (res && res.status !== 'applied') {
    res.status = 'applied';
    res.reason = reason;
    await setRun(run);
    await broadcast(run);
  }
}

/**
 * A job's outcome (content.js, the watchdog or a closed tab): applied | needs | error. Each job counts once, except
 * that a later "applied" (the site confirmed after the time was up, or the person finished it in its tab) replaces
 * "needs you" / "error".
 */
async function finishJob(id, status, reason = '', tabId = null, { saved = false, url = '' } = {}) {
  const run = await getRun();
  const job = run?.jobs.find((j) => j.id === id);
  if (!job) return false; // not this run's job (true = handled)
  const before = run.results.find((r) => r.id === id);
  if (before) {
    if (status !== 'applied' || before.status === 'applied') return true;
    before.status = 'applied';
    before.reason = String(reason || 'The site confirmed it after all.').slice(0, 300);
    await countApplied();
    if (!saved) await saveApplied(id);
    await chrome.storage.local.set({ appliedEvent: { id, at: Date.now() } });
    if (tabId != null && tabId !== run.tabId) chrome.tabs.remove(tabId).catch(() => {});
    await setRun(run);
    await broadcast(run);
    return true;
  }
  // where it stopped (its tab and page): "▶ Open & fill" on the dashboard goes back there
  const at = tabId ?? (run.current === id ? run.tabId : null);
  run.results.push({ id, title: job.title, company: job.company, status, reason: String(reason).slice(0, 300),
    tabId: at, url: /^https:\/\//.test(String(url || '')) ? String(url).slice(0, 2000) : '' });
  if (status === 'applied') {
    await countApplied();
    if (!saved) await saveApplied(id);
    await chrome.storage.local.set({ appliedEvent: { id, at: Date.now() } });
    if (tabId != null) chrome.tabs.remove(tabId).catch(() => {});
  } else if (status === 'skipped' && tabId != null) chrome.tabs.remove(tabId).catch(() => {}); // nothing to do there
  const wasCurrent = run.current === id;
  if (wasCurrent) { run.current = null; run.tabId = null; }
  if (run.waiting?.id === id) { run.waiting = null; setBadge(''); }
  await setRun(run);
  await broadcast(run);
  if (wasCurrent && run.active) {
    await chrome.alarms.clear(WATCHDOG);
    setTimeout(next, PAUSE_MS);
  }
  return true;
}

chrome.alarms.onAlarm.addListener(async (a) => {
  if (a.name === RETRY) { await retryApplied(); return; }
  if (a.name !== WATCHDOG) return;
  const run = await getRun();
  if (!run?.active || !run.current) return;
  await finishJob(run.current, 'needs', run.waiting
    ? `The CAPTCHA wasn't solved within ${WAIT_MINUTES} minutes: its tab is still open, finish it there.`
    : `The form didn't finish within ${JOB_MINUTES} minutes: its tab is still open.`);
});
chrome.tabs.onRemoved.addListener(async (tabId) => {
  const run = await getRun();
  if (run?.active && run.current && run.tabId === tabId) await finishJob(run.current, 'needs', 'Its tab was closed before it finished.');
});

// ---------------------------------------------------------------- 🤖 on the way to the form
/** content.js is about to click / follow an Apply button: counted (MAX_HOPS a job), fresh time for the next page. */
async function hop(id, tabId) {
  const run = await getRun();
  if (!run?.active || run.current !== id || tabId !== run.tabId) return { go: false, why: 'This job isn\'t the run\'s current one any more.' };
  run.hops = (run.hops || 0) + 1;
  if (run.hops > MAX_HOPS) return { go: false, why: `Still no application form after ${MAX_HOPS} pages: finish this one here.` };
  run.hopAt = Date.now();
  await setRun(run);
  await chrome.alarms.create(WATCHDOG, { delayInMinutes: JOB_MINUTES });
  return { go: true };
}
// an Apply button that opens the form in a new tab: the run goes on there (the job's first tab is closed)
chrome.tabs.onCreated.addListener(async (tab) => {
  const run = await getRun();
  if (!run?.active || run.tabId == null || tab.openerTabId !== run.tabId || Date.now() - (run.hopAt || 0) > 20000) return;
  const old = run.tabId;
  run.tabId = tab.id;
  await setRun(run);
  chrome.tabs.remove(old).catch(() => {});
});
// each page of the run's tab: a job board -> left for the person; a company page without the manifest's scripts ->
// the fill scripts are loaded (with the "all sites" permission; a page that has them already ignores the second load)
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (info.status !== 'complete') return;
  const run = await getRun();
  if (!run?.active || !run.current || tabId !== run.tabId || !tab.url) return;
  let host = '';
  try { host = new URL(tab.url).hostname; } catch { return; }
  if (JCFill.AUTO_BLOCKED.test(host)) {
    await finishJob(run.current, 'needs', `The way to the form went to ${host}: apply there yourself (Job Collector doesn't apply on job boards).`, tabId);
    return;
  }
  if (!/^https:/.test(tab.url) || !(await anySite())) return;
  await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['fill.js', 'content.js'] }).catch(() => {});
});

// ---------------------------------------------------------------- the sidebar (side panel) and the smart icon
// Clicking the toolbar icon opens Job Collector as a sidebar next to the page. content.js sends what it did on a page
// ('panel': its report + a short status); it is kept per tab (session storage: the worker may sleep), shown in the
// sidebar when that tab is the one in front, and summed up on the icon: a gray bulb on pages it doesn't fill, the
// lit bulb on application forms, with a badge (fields left for you, ✓ all filled / applied, ! needs you).
// Options → "Show the report": 'sidebar' (the toolbar icon opens the side panel; nothing on the page) or 'floating' (the
// box on the page; the side panel is turned off, and the toolbar icon shows the box / fills the page). Only one of them.
const viewOf = (c) => (c.view === 'floating' ? 'floating' : 'sidebar');
async function applyView() {
  const side = viewOf(await cfg()) === 'sidebar';
  await chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: side }).catch(() => {});
  await chrome.sidePanel?.setOptions?.({ enabled: side }).catch(() => {}); // turning it off also closes an open one
}
applyView();
chrome.storage.onChanged.addListener((ch, area) => { if (area === 'sync' && ch.view) applyView(); });
// floating: the toolbar icon (no side panel then) shows the page's box, or fills a page it isn't on yet
chrome.action.onClicked.addListener(async (tab) => {
  if (viewOf(await cfg()) !== 'floating' || !tab?.id) return;
  const shown = await chrome.tabs.sendMessage(tab.id, { type: 'jc-show' }).catch(() => null);
  if (shown?.ok) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['fill.js', 'content.js'] });
    await chrome.tabs.sendMessage(tab.id, { type: 'jc-fill' }).catch(() => {});
  } catch { await paintTab(tab.id, { kind: 'error', text: 'can\'t fill this page (a browser or store page?)' }); }
});
const sidebars = new Map(); // windowId -> port of the sidebar open in that window
const tabKey = (tabId) => `tab:${tabId}`;
const tabState = async (tabId) => (await chrome.storage.session.get(tabKey(tabId)))[tabKey(tabId)] || null;
const ICON = (on) => Object.fromEntries([16, 32, 48, 128].map((n) => [n, `icons/${on ? 'on' : 'off'}-${n}.png`]));
const BADGE = { todo: '#d97706', done: '#16a34a', needs: '#dc2626', busy: '#4f46e5' };
/** The icon, badge and tooltip of one tab, from what content.js last said about it. */
async function paintTab(tabId, st) {
  const k = st?.kind || '';
  const lit = Boolean(k) && k !== 'blocked';
  const [text, color, title] = (() => {
    if (k === 'filled') {
      return st.todo > 0 ? [String(Math.min(st.todo, 99)), BADGE.todo, `Job Collector: ${st.filled} filled · ${st.todo} required left for you`]
        : ['✓', BADGE.done, `Job Collector: ${st.filled} filled · nothing required left. Check it, then Submit`];
    }
    if (k === 'applied') return ['✓', BADGE.done, 'Job Collector: applied ✓'];
    if (k === 'working') return ['…', BADGE.busy, 'Job Collector: filling this form…'];
    if (k === 'needs' || k === 'error') return ['!', BADGE.needs, `Job Collector: ${st.text || 'needs you'}`];
    if (k === 'blocked') return ['', BADGE.todo, 'Job Collector: this site forbids automated tools, so it isn\'t filled'];
    if (k === 'ready' || k === 'noform') return ['', BADGE.busy, `Job Collector: ${st.text || 'application site'}`];
    return ['', BADGE.busy, 'Job Collector Autofill'];
  })();
  await chrome.action.setIcon({ tabId, path: ICON(lit) }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text }).catch(() => {});
  if (text) await chrome.action.setBadgeBackgroundColor({ tabId, color }).catch(() => {});
  await chrome.action.setTitle({ tabId, title }).catch(() => {});
}
async function toSidebar(windowId, msg) {
  const port = sidebars.get(windowId);
  if (port) try { port.postMessage(msg); } catch { sidebars.delete(windowId); }
}
/** content.js's report for its tab: kept, painted on the icon, shown in the sidebar. Returns whether a sidebar is open. */
async function tabPanel(msg, sender) {
  const tab = sender.tab;
  if (!tab?.id) return { sidebar: false };
  // a frame with no form (only lighting the icon) never replaces the report of the frame that has the form
  const old = await tabState(tab.id);
  if (!msg.html && old?.html && old.frameId !== (sender.frameId || 0) && old.url === tab.url) return { sidebar: sidebars.has(tab.windowId), view: viewOf(await cfg()) };
  const st = {
    html: String(msg.html || '').slice(0, 60000), status: msg.status || {}, frameId: sender.frameId || 0,
    url: tab.url || '', at: Date.now(),
  };
  await chrome.storage.session.set({ [tabKey(tab.id)]: st });
  await paintTab(tab.id, st.status);
  await toSidebar(tab.windowId, { type: 'state', tabId: tab.id, state: st });
  const view = viewOf(await cfg());
  return { sidebar: view === 'sidebar' && sidebars.has(tab.windowId), view };
}
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'jc-sidebar') return;
  let windowId = null;
  const tell = async (open) => { // content.js keeps its in-page box only while no sidebar shows its report
    const tabs = await chrome.tabs.query({ windowId }).catch(() => []);
    for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'jc-sidebar', open }).catch(() => {});
  };
  port.onMessage.addListener((m) => {
    if (m?.type === 'hello' && Number.isInteger(m.windowId)) { windowId = m.windowId; sidebars.set(windowId, port); tell(true); }
  });
  port.onDisconnect.addListener(() => { if (windowId != null && sidebars.get(windowId) === port) { sidebars.delete(windowId); tell(false); } });
});
// a new page in a tab: its old report is gone
chrome.tabs.onUpdated.addListener(async (tabId, info, tab) => {
  if (!info.url) return;
  const st = await tabState(tabId);
  if (st && st.url !== info.url) {
    await chrome.storage.session.remove(tabKey(tabId));
    await paintTab(tabId, null);
    await toSidebar(tab.windowId, { type: 'state', tabId, state: null });
  }
});
chrome.tabs.onRemoved.addListener((tabId) => { chrome.storage.session.remove(tabKey(tabId)).catch(() => {}); });

// the page a request is about, for pages that aren't in the queue (the server reads the job and company from them)
const pageOf = (msg) => ({ url: String(msg.url || '').slice(0, 2000), title: String(msg.title || '').slice(0, 200), company: String(msg.company || '').slice(0, 100) });

// ---------------------------------------------------------------- messages from content.js, the sidebar and Options
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  (async () => {
    switch (msg?.type) {
      case 'config': {
        const c = await cfg();
        const run = await getRun();
        const auto = run?.active && run.current && sender.tab?.id === run.tabId ? { matchId: run.current, countdown: run.countdown } : null;
        return { server: c.server || '', ready: Boolean(c.server && c.token), autoFill: c.autoFill, markApplied: c.markApplied, learn: c.learn, smart: c.smart, view: viewOf(c), auto };
      }
      case 'test': return call('/api/me');
      case 'bridge': await registerBridge(); return { ok: true };
      case 'lookup': return call(`/api/me/autofill?url=${encodeURIComponent(msg.url)}${msg.match ? `&match=${encodeURIComponent(msg.match)}` : ''}${msg.title ? `&title=${encodeURIComponent(String(msg.title).slice(0, 200))}` : ''}`);
      // a page that isn't in the queue ("profile:<id>"): the profile's own resume
      case 'resume': return call(String(msg.id).startsWith('profile:')
        ? `/api/profiles/${encodeURIComponent(String(msg.id).slice(8))}/resume.pdf`
        : `/api/matches/${encodeURIComponent(msg.id)}/resume.pdf`, { raw: true });
      case 'letter': return call(`/api/matches/${encodeURIComponent(msg.id)}/cover-letter.pdf`, { raw: true });
      case 'answer': return call('/api/me/autofill/answer', { method: 'POST', body: { matchId: msg.id, questions: msg.questions, ...pageOf(msg) } });
      case 'learn': return call('/api/me/autofill/learn', { method: 'POST', body: { matchId: msg.id, answers: msg.answers, ...pageOf(msg) } });
      // the person's ✓ Mark applied, or the site's confirmation after their own Submit
      case 'applied': {
        const id = String(msg.id || '');
        if (!id || id.startsWith('profile:')) throw new Error('This page isn\'t a job in your queue.');
        const ok = await saveApplied(id);
        await markedApplied(id, msg.confirmed ? 'You sent it yourself: the site confirmed it.' : 'You marked it applied.');
        return { queued: !ok };
      }
      case 'auto-wait': await waitFor(msg.id, msg.reason, sender.tab?.id); return { ok: true };
      case 'auto-hop': return hop(String(msg.id || ''), sender.tab?.id);
      case 'auto-resume': await resumed(msg.id); return { ok: true };
      case 'panel': return tabPanel(msg, sender);
      case 'tab-state': return tabState(Number(msg.tabId));
      // a button in the sidebar: done by content.js in the frame that holds the form
      case 'tab-act': {
        const st = await tabState(Number(msg.tabId));
        return chrome.tabs.sendMessage(Number(msg.tabId), { type: 'jc-act', act: String(msg.act || '') }, { frameId: st?.frameId || 0 });
      }
      case 'auto-result': return { handled: await finishJob(msg.id, ['applied', 'needs', 'error', 'skipped'].includes(msg.status) ? msg.status : 'error', msg.reason, sender.tab?.id, { url: msg.url }) };
      default: throw new Error('Unknown request.');
    }
  })().then((data) => reply({ ok: true, data }), (e) => reply({ ok: false, error: e.message, status: e.status }));
  return true; // answer asynchronously
});
