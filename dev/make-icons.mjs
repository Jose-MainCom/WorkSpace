// Renders extension/icons/bulb.svg (lit) and bulb-off.svg (gray) to on-/off-{16,32,48,128}.png with headless Chrome.
// Dev only: node dev/make-icons.mjs  (needs google-chrome on PATH)
import { spawn } from 'node:child_process';
import { writeFileSync, readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
const dir = new URL('../extension/icons', import.meta.url).pathname;
const prof = mkdtempSync(path.join(tmpdir(), 'jc-icons-'));
const chrome = spawn('google-chrome', ['--headless=new', '--disable-gpu', '--no-first-run', '--remote-debugging-port=9341', `--user-data-dir=${prof}`, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ws;
for (let i = 0; i < 40; i++) { try { const t = await (await fetch('http://127.0.0.1:9341/json')).json(); const pg = t.find((x) => x.type === 'page'); if (pg) { ws = pg.webSocketDebuggerUrl; break; } } catch {} await sleep(250); }
const sock = new WebSocket(ws); await new Promise((r) => sock.onopen = r);
let id = 0; const pend = {};
sock.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) { pend[d.id](d); delete pend[d.id]; } };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; sock.send(JSON.stringify({ id: i, method, params })); });
try {
  for (const [name, out] of [['bulb.svg', 'on'], ['bulb-off.svg', 'off']]) {
    const svg = readFileSync(`${dir}/${name}`, 'utf8');
    for (const size of [16, 32, 48, 128]) {
      const r = await send('Runtime.evaluate', { awaitPromise: true, returnByValue: true, expression: `(async () => {
        const img = new Image(); img.src = 'data:image/svg+xml;base64,' + ${JSON.stringify(Buffer.from(svg).toString('base64'))};
        await img.decode(); const c = document.createElement('canvas'); c.width = c.height = ${size};
        const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, ${size}, ${size});
        return c.toDataURL('image/png').split(',')[1]; })()` });
      writeFileSync(`${dir}/${out}-${size}.png`, Buffer.from(r.result.result.value, 'base64'));
    }
  }
} finally { sock.close(); chrome.kill(); setTimeout(() => rmSync(prof, { recursive: true, force: true }), 500); }
