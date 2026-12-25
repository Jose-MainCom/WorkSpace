// A raw email (RFC 5322 + MIME, as IMAP's BODY[] returns it) read into the shape of a Gmail API message
// ({ id, internalDate, snippet, payload: { mimeType, headers: [{ name, value }], body: { data }, parts } }), so the
// Gmail code (gmail.js alertSite / messageBody, gmail-replies.js readReply) reads either the same way. Text parts are
// decoded (base64 / quoted-printable, the charset) and handed on as UTF-8 in base64url, like Gmail's API; other parts
// (attachments) are left out, except text/calendar (interview invitations). A message cut short (a partial fetch) is
// read as far as it goes. No dependencies.

const CRLF2 = /\r?\n\r?\n/;

/** Header lines -> [{ name, value }] (folded lines joined, encoded words decoded). */
export function parseHeaders(text) {
  const out = [];
  for (const line of String(text).replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const i = line.indexOf(':');
    if (i <= 0) continue;
    out.push({ name: line.slice(0, i).trim(), value: decodeWords(line.slice(i + 1).trim()) });
  }
  return out;
}

const decoderFor = (charset) => {
  try { return new TextDecoder(String(charset || 'utf-8').trim().toLowerCase().replace(/^(us-)?ascii$/, 'utf-8')); } catch { return new TextDecoder('utf-8'); }
};

/** "=?UTF-8?B?…?=" / "=?iso-8859-1?Q?…?=" words in a header -> text. */
export function decodeWords(value) {
  return String(value).replace(/(=\?[^?\s]+\?[BbQq]\?[^?\s]*\?=)\s+(?==\?)/g, '$1') // spaces between two encoded words go
    .replace(/=\?([^?\s]+)\?([BbQq])\?([^?\s]*)\?=/g, (all, charset, enc, data) => {
      try {
        const bytes = /b/i.test(enc) ? Buffer.from(data, 'base64')
          : Buffer.from(data.replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (m, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
        return decoderFor(charset.split('*')[0]).decode(bytes);
      } catch { return all; }
    });
}

/** quoted-printable -> bytes */
export function decodeQP(text) {
  const s = String(text).replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) { bytes.push(parseInt(s.slice(i + 1, i + 3), 16)); i += 2; } else bytes.push(s.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes);
}

/** A header's value and its parameters: 'text/html; charset="utf-8"' -> { value, params: { charset } }. */
export function headerParams(v = '') {
  const [value, ...rest] = String(v).split(';');
  const params = {};
  for (const p of rest) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    params[p.slice(0, i).trim().toLowerCase().replace(/\*$/, '')] = p.slice(i + 1).trim().replace(/^"|"$/g, '');
  }
  return { value: value.trim().toLowerCase(), params };
}

const get = (headers, name) => headers.find((h) => h.name.toLowerCase() === name)?.value || '';
const MAX_PARTS = 60;

/** One MIME part (headers + body, as latin1 text: one char per byte) -> Gmail API style part. */
function readPart(raw, depth, count) {
  const m = raw.match(CRLF2);
  const head = m ? raw.slice(0, m.index) : raw;
  const body = m ? raw.slice(m.index + m[0].length) : '';
  const headers = parseHeaders(Buffer.from(head, 'latin1').toString('utf8'));
  const type = headerParams(get(headers, 'content-type') || 'text/plain');
  const part = { mimeType: type.value || 'text/plain', headers, body: {} };
  if (++count.n > MAX_PARTS) return part;
  if (part.mimeType.startsWith('multipart/') && type.params.boundary && depth < 8) {
    const b = `--${type.params.boundary}`;
    const pieces = body.split(b).slice(1); // before the first boundary: the preamble
    part.parts = [];
    for (const piece of pieces) {
      if (piece.startsWith('--')) break; // the closing boundary
      part.parts.push(readPart(piece.replace(/^\r?\n/, ''), depth + 1, count));
    }
    return part;
  }
  if (part.mimeType.startsWith('text/') || part.mimeType === 'message/rfc822') {
    const enc = get(headers, 'content-transfer-encoding').toLowerCase();
    const bytes = enc === 'base64' ? Buffer.from(body.replace(/[^A-Za-z0-9+/=]/g, ''), 'base64')
      : enc === 'quoted-printable' ? decodeQP(body) : Buffer.from(body, 'latin1');
    const text = decoderFor(type.params.charset).decode(bytes);
    part.body = { data: Buffer.from(text, 'utf8').toString('base64url'), size: text.length };
  }
  return part;
}

const textOf = (payload) => {
  let plain = '';
  let html = '';
  const walk = (p) => {
    if (!p) return;
    const t = p.body?.data ? Buffer.from(p.body.data, 'base64url').toString('utf8') : '';
    if (p.mimeType === 'text/plain' && t && !plain) plain = t;
    else if (p.mimeType === 'text/html' && t && !html) html = t;
    (p.parts || []).forEach(walk);
  };
  walk(payload);
  return plain || html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&');
};

/**
 * A raw message (Buffer) as a Gmail API message: { id, internalDate (ms, as a string), snippet, payload }. `id`: the
 * Gmail message id (X-GM-MSGID in hex: what Gmail's API calls it too, so either way of reading sees the same ids).
 */
export function gmailMessage(raw, { id = '', date = null } = {}) {
  const payload = readPart(Buffer.isBuffer(raw) ? raw.toString('latin1') : String(raw), 0, { n: 0 });
  const when = date || Date.parse(get(payload.headers, 'date')) || Date.now();
  const snippet = textOf(payload).replace(/\s+/g, ' ').trim().slice(0, 200);
  return { id, internalDate: String(when), snippet, payload };
}
