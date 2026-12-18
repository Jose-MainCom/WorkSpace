// Job Collector Autofill: talks to the person's Job Collector server with their API token (Settings → Gmail & account
// → API token). Only the service worker makes requests; pages never see the token.

const DEFAULTS = { server: '', token: '', autoFill: true, markApplied: true, learn: true };
const cfg = () => chrome.storage.sync.get(DEFAULTS);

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

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  (async () => {
    switch (msg?.type) {
      case 'config': { const c = await cfg(); return { ready: Boolean(c.server && c.token), autoFill: c.autoFill, markApplied: c.markApplied, learn: c.learn }; }
      case 'test': return call('/api/me');
      case 'lookup': return call(`/api/me/autofill?url=${encodeURIComponent(msg.url)}`);
      case 'resume': return call(`/api/matches/${encodeURIComponent(msg.id)}/resume.pdf`, { raw: true });
      case 'learn': return call('/api/me/autofill/learn', { method: 'POST', body: { matchId: msg.id, answers: msg.answers } });
      case 'applied': return call(`/api/matches/${encodeURIComponent(msg.id)}`, { method: 'PATCH', body: { status: 'applied' } });
      default: throw new Error('Unknown request.');
    }
  })().then((data) => reply({ ok: true, data }), (e) => reply({ ok: false, error: e.message, status: e.status }));
  return true; // answer asynchronously
});
