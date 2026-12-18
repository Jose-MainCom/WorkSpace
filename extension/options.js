const DEFAULTS = { server: '', token: '', autoFill: true, markApplied: true, learn: true };
const $ = (id) => document.getElementById(id);
const msg = (text, ok) => { $('msg').textContent = text; $('msg').className = ok ? 'ok' : 'bad'; };

chrome.storage.sync.get(DEFAULTS).then((c) => {
  $('server').value = c.server;
  $('token').value = c.token;
  $('autoFill').checked = c.autoFill;
  $('markApplied').checked = c.markApplied;
  $('learn').checked = c.learn;
});

async function save() {
  let server = $('server').value.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(server)) server = `http://${server}`;
  let origin;
  try { origin = new URL(server).origin; } catch { msg('Enter the address you open Job Collector at, e.g. http://localhost:3000'); return false; }
  // permission to talk to that one server (asked once)
  const granted = await chrome.permissions.request({ origins: [`${origin}/*`] });
  if (!granted) { msg('The extension needs permission to reach your Job Collector server.'); return false; }
  await chrome.storage.sync.set({ server: origin, token: $('token').value.trim(), autoFill: $('autoFill').checked, markApplied: $('markApplied').checked, learn: $('learn').checked });
  $('server').value = origin;
  return true;
}

$('f').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (await save()) msg('Saved.', true);
});
$('test').addEventListener('click', async () => {
  if (!(await save())) return;
  const r = await chrome.runtime.sendMessage({ type: 'test' });
  msg(r.ok ? `Connected as ${r.data.user.name || r.data.user.email}.` : r.error, r.ok);
});
