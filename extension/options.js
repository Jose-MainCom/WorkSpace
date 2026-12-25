const DEFAULTS = { server: '', token: '', autoFill: true, markApplied: true, learn: true, smart: true, dailyLimit: 25, countdown: 10, view: 'sidebar' };
const $ = (id) => document.getElementById(id);
const msg = (text, ok) => { $('msg').textContent = text; $('msg').className = ok ? 'ok' : 'bad'; };

chrome.storage.sync.get(DEFAULTS).then((c) => {
  $('server').value = c.server;
  $('token').value = c.token;
  $('autoFill').checked = c.autoFill;
  $('markApplied').checked = c.markApplied;
  $('learn').checked = c.learn;
  $('smart').checked = c.smart;
  $('dailyLimit').value = c.dailyLimit;
  $('countdown').value = c.countdown;
  const v = document.querySelector(`input[name="view"][value="${c.view === 'floating' ? 'floating' : 'sidebar'}"]`);
  v.checked = true;
});
// "Show the report": saved at once (no server address needed for it)
document.querySelectorAll('input[name="view"]').forEach((r) => r.addEventListener('change', async () => {
  await chrome.storage.sync.set({ view: r.value });
  $('viewMsg').textContent = r.value === 'floating' ? 'Saved: the box shows on the page; the sidebar is off.' : 'Saved: the report shows in the sidebar (click the light bulb); nothing on the page.';
}));

async function save() {
  let server = $('server').value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(server)) server = `http://${server}`;
  let origin;
  try { origin = new URL(server).origin; } catch { msg('Enter the address you open Job Collector at, e.g. http://localhost:3000'); return false; }
  // permission to talk to that one server (asked once; a host's pattern covers all its ports)
  const granted = await chrome.permissions.request({ origins: [`${new URL(origin).protocol}//${new URL(origin).hostname}/*`] });
  if (!granted) { msg('The extension needs permission to reach your Job Collector server.'); return false; }
  await chrome.storage.sync.set({ server: origin, token: $('token').value.trim(), autoFill: $('autoFill').checked, markApplied: $('markApplied').checked, learn: $('learn').checked, smart: $('smart').checked,
    dailyLimit: Math.min(Math.max(Math.round(Number($('dailyLimit').value) || 25), 1), 200),
    countdown: Math.min(Math.max(Math.round(Number($('countdown').value) || 10), 5), 60) });
  await chrome.runtime.sendMessage({ type: 'bridge' }); // lets the Job Collector page start 🤖 automatic applying
  $('server').value = origin;
  return true;
}

// 🤖 on any company's careers page: the "all sites" permission, asked here (it needs a click on an extension page)
const ALL_SITES = { origins: ['https://*/*'] };
async function showSites() {
  const on = await chrome.permissions.contains(ALL_SITES);
  $('sitesState').textContent = on ? '✓ allowed: jobs on company pages are applied to as well' : 'not allowed: only Greenhouse, Lever, Ashby and Workable forms';
  $('sites').textContent = on ? 'Stop on career sites' : 'Allow career sites';
}
showSites();
$('sites').addEventListener('click', async () => {
  if (await chrome.permissions.contains(ALL_SITES)) await chrome.permissions.remove(ALL_SITES);
  else await chrome.permissions.request(ALL_SITES);
  showSites();
});

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await save()) msg('Saved.', true);
});
$('test').addEventListener('click', async () => {
  if (!(await save())) return;
  const r = await chrome.runtime.sendMessage({ type: 'test' });
  msg(r.ok ? `Connected as ${r.data.user.name || r.data.user.email}.` : r.error, r.ok);
});
