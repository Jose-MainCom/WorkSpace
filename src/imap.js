// Reading Gmail over IMAP with a Google app password (2026-12-24 user request: "make Gmail connect…"; the server has
// no Google OAuth client, and Google's test mode ends access every 7 days). Read only: the mailbox is opened with
// EXAMINE and messages fetched with BODY.PEEK (nothing is marked read, moved or sent). Gmail's own search runs on
// the server (X-GM-RAW: the same query language as the Gmail search box), message ids are Gmail's (X-GM-MSGID, in
// hex like the Gmail API's). A small IMAP4rev1 client on node:tls: one command at a time, literals both ways.
import tls from 'node:tls';
import { gmailMessage } from './mime.js';

export const IMAP_HOST = 'imap.gmail.com';
const PORT = 993;
const CMD_MS = 45_000;
const MAX_BYTES = 300_000; // of each message: its text comes first, attachments (left out anyway) after

export class ImapError extends Error {
  constructor(message, { auth = false } = {}) { super(message); this.auth = auth; }
}

const quote = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

class Connection {
  constructor(sock) {
    this.sock = sock;
    this.buf = Buffer.alloc(0);
    this.n = 0;
    this.current = null; // { tag, untagged, resolve, reject, onContinue }
    this.greeting = null;
    this.closed = false;
    sock.on('data', (d) => { this.buf = Buffer.concat([this.buf, d]); this.drain(); });
    const fail = (e) => {
      this.closed = true;
      const c = this.current;
      this.current = null;
      c?.reject(e instanceof Error ? e : new ImapError(String(e)));
      this.greeting?.reject?.(e);
    };
    sock.on('error', (e) => fail(new ImapError(`Gmail (IMAP): ${e.message}`)));
    sock.on('close', () => fail(new ImapError('Gmail closed the connection.')));
  }

  /** Complete responses out of the buffer: [{ text, literal? }, …] each (a line, with any literals inside it). */
  drain() {
    for (;;) {
      const parts = [];
      let pos = 0;
      let done = false;
      for (;;) {
        const end = this.buf.indexOf('\r\n', pos);
        if (end < 0) break;
        const text = this.buf.subarray(pos, end).toString('utf8');
        const lit = text.match(/\{(\d+)\}$/);
        if (lit) {
          const n = Number(lit[1]);
          if (this.buf.length < end + 2 + n) break;
          parts.push({ text, literal: this.buf.subarray(end + 2, end + 2 + n) });
          pos = end + 2 + n;
          continue;
        }
        parts.push({ text });
        pos = end + 2;
        done = true;
        break;
      }
      if (!done) return;
      this.buf = this.buf.subarray(pos);
      this.dispatch(parts);
    }
  }

  dispatch(parts) {
    const first = parts[0].text;
    if (this.greeting) {
      const g = this.greeting;
      this.greeting = null;
      if (/^\* (OK|PREAUTH)/i.test(first)) g.resolve(); else g.reject(new ImapError(`Gmail (IMAP) refused: ${first.slice(0, 200)}`));
      return;
    }
    const c = this.current;
    if (!c) return;
    if (first.startsWith('+')) { c.onContinue?.(); return; }
    if (first.startsWith('* ')) { c.untagged.push(parts); return; }
    if (first.startsWith(`${c.tag} `)) {
      this.current = null;
      clearTimeout(c.timer);
      const m = first.slice(c.tag.length + 1).match(/^(OK|NO|BAD)\b\s*(.*)$/i);
      if (m && m[1].toUpperCase() === 'OK') c.resolve({ untagged: c.untagged, text: m[2] });
      else c.reject(new ImapError(m ? m[2] || m[1] : first, { auth: /AUTHENTICATIONFAILED|Invalid credentials|LOGIN/i.test(first) }));
    }
  }

  ready() {
    return new Promise((resolve, reject) => { this.greeting = { resolve, reject }; this.drain(); });
  }

  /** Send one command; `parts`: strings, and { literal } for text sent as a literal. Resolves { untagged, text }. */
  cmd(...parts) {
    if (this.closed) return Promise.reject(new ImapError('The Gmail connection is closed.'));
    const tag = `A${++this.n}`;
    return new Promise((resolve, reject) => {
      const c = { tag, untagged: [], resolve, reject };
      c.timer = setTimeout(() => { this.current = null; reject(new ImapError('Gmail (IMAP) did not answer in time.')); this.sock.destroy(); }, CMD_MS);
      this.current = c;
      const queue = [...parts];
      let line = `${tag} `;
      const pump = () => {
        while (queue.length) {
          const p = queue.shift();
          if (typeof p === 'object' && p?.literal != null) {
            const bytes = Buffer.from(String(p.literal), 'utf8');
            this.sock.write(`${line}{${bytes.length}}\r\n`);
            line = '';
            c.onContinue = () => { c.onContinue = null; this.sock.write(bytes); pump(); };
            return;
          }
          line += p;
        }
        this.sock.write(`${line}\r\n`);
      };
      pump();
    });
  }

  close() {
    if (this.closed) return;
    this.cmd('LOGOUT').catch(() => {}).finally(() => this.sock.end());
    setTimeout(() => this.sock.destroy(), 2000).unref?.();
  }
}

/** Open, log in, and EXAMINE (read only) Gmail's "All Mail" (else the inbox). Returns the connection. */
export async function openGmail(email, appPassword, { host = IMAP_HOST, port = PORT, connect = tls.connect } = {}) {
  const sock = connect({ host, port, servername: host, timeout: CMD_MS });
  const c = new Connection(sock);
  sock.setTimeout?.(CMD_MS, () => sock.destroy(new Error('no answer')));
  try {
    await c.ready();
    try {
      await c.cmd('LOGIN ', quote(email), ' ', quote(String(appPassword).replace(/\s+/g, '')));
    } catch (e) {
      throw new ImapError(e.auth || /credential|password|login|auth/i.test(e.message)
        ? 'Gmail refused the sign-in: check the address and use an app password (myaccount.google.com/apppasswords, 2-Step Verification on), and that IMAP is allowed.'
        : `Gmail sign-in failed: ${e.message}`, { auth: true });
    }
    const list = await c.cmd('LIST "" "*"');
    let box = 'INBOX';
    for (const parts of list.untagged) {
      const line = parts.map((p) => p.text).join(' ');
      if (!/\\All\b/i.test(line)) continue;
      const name = line.match(/"((?:[^"\\]|\\.)*)"\s*$/)?.[1] ?? parts[0].literal?.toString('utf8');
      if (name) { box = name.replace(/\\(.)/g, '$1'); break; }
    }
    await c.cmd('EXAMINE ', quote(box));
    return c;
  } catch (e) {
    c.close();
    throw e;
  }
}

/** UIDs of the messages a Gmail search finds (oldest first). */
export async function searchUids(c, query) {
  const r = await c.cmd('UID SEARCH X-GM-RAW ', { literal: query });
  const uids = [];
  for (const parts of r.untagged) {
    const m = parts[0].text.match(/^\* SEARCH\b(.*)$/i);
    if (m) for (const n of m[1].trim().split(/\s+/)) if (/^\d+$/.test(n)) uids.push(Number(n));
  }
  return uids.sort((a, b) => a - b);
}

const hexId = (dec) => { try { return BigInt(dec).toString(16); } catch { return ''; } };

/** Gmail ids of these UIDs: Map uid -> id. */
export async function gmailIds(c, uids) {
  const out = new Map();
  for (let i = 0; i < uids.length; i += 200) {
    const r = await c.cmd(`UID FETCH ${uids.slice(i, i + 200).join(',')} (UID X-GM-MSGID)`);
    for (const parts of r.untagged) {
      const t = parts.map((p) => p.text).join(' ');
      const uid = Number(t.match(/\bUID (\d+)/i)?.[1]);
      const id = hexId(t.match(/\bX-GM-MSGID (\d+)/i)?.[1] || '');
      if (uid && id) out.set(uid, id);
    }
  }
  return out;
}

/** These messages (Gmail API shaped, see mime.js): Map uid -> message. */
export async function fetchMessages(c, uids) {
  const out = new Map();
  for (let i = 0; i < uids.length; i += 20) {
    const r = await c.cmd(`UID FETCH ${uids.slice(i, i + 20).join(',')} (UID X-GM-MSGID INTERNALDATE BODY.PEEK[]<0.${MAX_BYTES}>)`);
    for (const parts of r.untagged) {
      const t = parts.map((p) => p.text).join(' ');
      const uid = Number(t.match(/\bUID (\d+)/i)?.[1]);
      const raw = parts.find((p) => p.literal)?.literal;
      if (!uid || !raw) continue;
      const date = Date.parse(String(t.match(/INTERNALDATE "([^"]+)"/i)?.[1] || '').trim().replace(/^(\d+)-(\w+)-(\d+)/, '$1 $2 $3')) || null;
      out.set(uid, gmailMessage(raw, { id: hexId(t.match(/\bX-GM-MSGID (\d+)/i)?.[1] || '') || `uid${uid}`, date }));
    }
  }
  return out;
}
