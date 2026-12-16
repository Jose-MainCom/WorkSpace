// Text from an uploaded resume: PDF, DOCX or plain text. No dependencies.
// Uploads are untrusted: every decompression is size-capped and parsing never runs code.
//
// PDF: reads every object (also inside object streams), inflates Flate streams, walks the page
// tree, and decodes text-showing operators with each font's ToUnicode map (or WinAnsi for
// simple fonts). Scanned (image-only) PDFs have no text; the caller asks for a text paste then.
// DOCX: a small ZIP reader pulls word/document.xml and turns paragraphs into lines.

import { inflateSync, inflateRawSync } from 'node:zlib';

export const MAX_UPLOAD = 5 * 1024 * 1024;
const MAX_INFLATE = 20 * 1024 * 1024;
const MAX_TEXT = 60_000;

export class ResumeError extends Error {}

/** Extract text from a resume file. `name` is the original file name (for its extension). */
export function resumeText(buf, name = '') {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new ResumeError('The file is empty.');
  if (buf.length > MAX_UPLOAD) throw new ResumeError('The file is too large (max 5 MB).');
  const ext = String(name).toLowerCase().split('.').pop();
  let text;
  if (buf.subarray(0, 5).toString('latin1') === '%PDF-') text = pdfText(buf);
  else if (buf.readUInt32LE(0) === 0x04034b50) text = docxText(buf); // "PK\3\4"
  else if (['txt', 'md', 'text', ''].includes(ext) || looksLikeText(buf)) text = buf.toString('utf8');
  else if (ext === 'doc') throw new ResumeError('Old Word .doc files are not supported. Save it as .docx or PDF.');
  else throw new ResumeError('Upload a PDF, Word (.docx) or text file.');
  text = text.replace(/\r\n?/g, '\n').replace(/[^\S\n]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return text.slice(0, MAX_TEXT);
}

function looksLikeText(buf) {
  const sample = buf.subarray(0, 4096);
  let bad = 0;
  for (const b of sample) if (b < 9 || (b > 13 && b < 32)) bad++;
  return bad / sample.length < 0.01;
}

const inflate = (data) => inflateSync(data, { maxOutputLength: MAX_INFLATE, finishFlush: 2 /* Z_SYNC_FLUSH: tolerate truncated streams */ });

// ================================================================ DOCX

function unzip(buf, wanted) {
  // End of central directory: last 0x06054b50 within the final 64 KB.
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new ResumeError('This Word file looks damaged.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let n = 0; n < count && p + 46 <= buf.length; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const fname = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    if (fname === wanted) {
      const lName = buf.readUInt16LE(local + 26);
      const lExtra = buf.readUInt16LE(local + 28);
      const data = buf.subarray(local + 30 + lName + lExtra, local + 30 + lName + lExtra + compSize);
      if (method === 0) return data;
      if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_INFLATE });
      throw new ResumeError('Unsupported compression in this Word file.');
    }
    p += 46 + nameLen + extraLen + commentLen;
  }
  return null;
}

const xmlEntities = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, '&');

export function docxText(buf) {
  const xml = unzip(buf, 'word/document.xml');
  if (!xml) throw new ResumeError('This is not a Word (.docx) file.');
  return xmlEntities(xml.toString('utf8')
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:br[^>]*\/>|<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''));
}

// ================================================================ PDF objects

/** Minimal PDF object parser over a latin1 string. */
function parseValue(s, i = 0) {
  const ws = () => { while (i < s.length) { const c = s[i]; if (c === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; } else if (' \t\r\n\f\0'.includes(c)) i++; else break; } };
  function value() {
    ws();
    const c = s[i];
    if (c === '<' && s[i + 1] === '<') {
      i += 2;
      const d = {};
      for (;;) {
        ws();
        if (s[i] === '>' && s[i + 1] === '>') { i += 2; return d; }
        if (i >= s.length) return d;
        if (s[i] !== '/') { i++; continue; }
        const key = name();
        d[key] = value();
      }
    }
    if (c === '[') {
      i++;
      const a = [];
      for (;;) {
        ws();
        if (s[i] === ']') { i++; return a; }
        if (i >= s.length) return a;
        a.push(value());
      }
    }
    if (c === '/') return { name: name() };
    if (c === '(') return { str: literal() };
    if (c === '<') {
      const end = s.indexOf('>', i);
      const hex = s.slice(i + 1, end).replace(/\s/g, '');
      i = end + 1;
      return { str: hexBytes(hex) };
    }
    const m = /^([+-]?\d*\.?\d+)(?:\s+(\d+)\s+R\b)?/.exec(s.slice(i, i + 40));
    if (m) { i += m[0].length; return m[2] !== undefined ? { ref: Number(m[1]) } : Number(m[1]); }
    const w = /^[a-zA-Z]+/.exec(s.slice(i, i + 10));
    if (w) { i += w[0].length; return w[0] === 'true' ? true : w[0] === 'false' ? false : null; }
    i++;
    return null;
  }
  function name() {
    i++; // '/'
    let n = '';
    while (i < s.length && !/[\s/<>[\]()%{}]/.test(s[i])) n += s[i++];
    return n.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
  function literal() {
    i++; // '('
    let depth = 1;
    let out = '';
    while (i < s.length) {
      const c = s[i++];
      if (c === '\\') {
        const e = s[i++];
        if (e === 'n') out += '\n'; else if (e === 'r') out += '\r'; else if (e === 't') out += '\t';
        else if (e === 'b') out += '\b'; else if (e === 'f') out += '\f';
        else if (e >= '0' && e <= '7') {
          let o = e;
          while (o.length < 3 && s[i] >= '0' && s[i] <= '7') o += s[i++];
          out += String.fromCharCode(parseInt(o, 8) & 0xff);
        } else if (e === '\r') { if (s[i] === '\n') i++; } else if (e === '\n') { /* line continuation */ } else out += e;
      } else if (c === '(') { depth++; out += c; } else if (c === ')') { if (--depth === 0) break; out += c; } else out += c;
    }
    return out;
  }
  const v = value();
  return { v, end: i };
}

const hexBytes = (hex) => {
  if (hex.length % 2) hex += '0';
  let out = '';
  for (let k = 0; k < hex.length; k += 2) out += String.fromCharCode(parseInt(hex.slice(k, k + 2), 16));
  return out;
};

/** All objects in the file: num -> { dict, stream (Buffer, decoded) }. */
function readObjects(buf) {
  const s = buf.toString('latin1');
  const objs = new Map();
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const num = Number(m[1]);
    const start = re.lastIndex;
    const { v, end } = parseValue(s, start);
    let j = end;
    while (' \t\r\n'.includes(s[j])) j++;
    let stream = null;
    if (s.startsWith('stream', j) && v && typeof v === 'object') {
      let dataStart = j + 6;
      if (s[dataStart] === '\r') dataStart++;
      if (s[dataStart] === '\n') dataStart++;
      const len = typeof v.Length === 'number' ? v.Length : -1;
      let dataEnd = len >= 0 && s.startsWith('endstream', skipWs(s, dataStart + len)) ? dataStart + len : s.indexOf('endstream', dataStart);
      if (dataEnd < 0) dataEnd = s.length;
      stream = decodeStream(v, buf.subarray(dataStart, dataEnd));
      re.lastIndex = dataEnd;
    }
    objs.set(num, { dict: v, stream });
  }
  // Objects packed inside object streams (PDF 1.5+).
  for (const o of [...objs.values()]) {
    if (o.dict?.Type?.name !== 'ObjStm' || !o.stream) continue;
    const t = o.stream.toString('latin1');
    const n = o.dict.N || 0;
    const first = o.dict.First || 0;
    const head = t.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < n; k++) {
      const num = head[2 * k];
      if (objs.has(num) && objs.get(num).dict !== undefined) continue;
      const { v } = parseValue(t, first + head[2 * k + 1]);
      objs.set(num, { dict: v, stream: null });
    }
  }
  return objs;
}

const skipWs = (s, i) => { while (' \t\r\n'.includes(s[i])) i++; return i; };

function decodeStream(dict, data) {
  const filters = [].concat(dict.Filter || []).map((f) => f?.name);
  try {
    for (const f of filters) {
      if (f === 'FlateDecode' || f === 'Fl') data = inflate(data);
      else if (f === 'ASCII85Decode' || f === 'A85') data = ascii85(data);
      else if (f === 'ASCIIHexDecode' || f === 'AHx') data = Buffer.from(hexBytes(data.toString('latin1').replace(/[^0-9a-fA-F]/g, '')), 'latin1');
      else return null; // images (DCT, JPX, ...) carry no text
    }
    return data;
  } catch {
    return null;
  }
}

function ascii85(buf) {
  const s = buf.toString('latin1').replace(/\s/g, '').replace(/^<~/, '').replace(/~>.*$/, '');
  const out = [];
  let group = [];
  for (const ch of s) {
    if (ch === 'z' && !group.length) { out.push(0, 0, 0, 0); continue; }
    const c = ch.charCodeAt(0) - 33;
    if (c < 0 || c > 84) continue;
    group.push(c);
    if (group.length === 5) {
      let v = 0;
      for (const g of group) v = v * 85 + g;
      out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
      group = [];
    }
  }
  if (group.length) {
    const n = group.length;
    while (group.length < 5) group.push(84);
    let v = 0;
    for (const g of group) v = v * 85 + g;
    out.push(...[(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255].slice(0, n - 1));
  }
  if (out.length > MAX_INFLATE) throw new Error('too large');
  return Buffer.from(out);
}

// ================================================================ fonts

const WIN_ANSI = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8a: 'Š', 0x8b: '‹', 0x8c: 'Œ', 0x8e: 'Ž', 0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9a: 'š', 0x9b: '›', 0x9c: 'œ', 0x9e: 'ž', 0x9f: 'Ÿ' };

function utf16be(hex) {
  let out = '';
  for (let k = 0; k + 3 < hex.length; k += 4) out += String.fromCharCode(parseInt(hex.slice(k, k + 4), 16));
  return out;
}

/** Parse a ToUnicode CMap: { codeLen, map: Map(code -> string) }. */
function parseCMap(text) {
  const map = new Map();
  let codeLen = 1;
  const cs = /begincodespacerange([\s\S]*?)endcodespacerange/.exec(text);
  if (cs) {
    const h = /<([0-9a-fA-F]+)>/.exec(cs[1]);
    if (h) codeLen = Math.max(1, h[1].length / 2);
  }
  for (const block of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g)) {
      map.set(parseInt(m[1], 16), utf16be(m[2]));
      codeLen = Math.max(codeLen, m[1].length / 2);
    }
  }
  for (const block of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]+)>|\[([^\]]*)\])/g)) {
      const lo = parseInt(m[1], 16);
      const hi = Math.min(parseInt(m[2], 16), lo + 0xffff);
      codeLen = Math.max(codeLen, m[1].length / 2);
      if (m[3] !== undefined) {
        const base = m[3];
        const lastCode = parseInt(base.slice(-4), 16);
        for (let c = lo; c <= hi; c++) {
          map.set(c, utf16be(base.slice(0, -4)) + String.fromCharCode(lastCode + (c - lo)));
        }
      } else {
        const items = [...m[4].matchAll(/<([0-9a-fA-F]*)>/g)].map((x) => utf16be(x[1]));
        items.forEach((str, k) => map.set(lo + k, str));
      }
    }
  }
  return { codeLen, map };
}

function makeFont(objs, fontDict) {
  const get = (v) => (v && v.ref !== undefined ? objs.get(v.ref)?.dict : v);
  const tu = fontDict?.ToUnicode;
  const cmapObj = tu?.ref !== undefined ? objs.get(tu.ref) : null;
  if (cmapObj?.stream) {
    const cmap = parseCMap(cmapObj.stream.toString('latin1'));
    return (bytes) => {
      let out = '';
      for (let k = 0; k + cmap.codeLen <= bytes.length; k += cmap.codeLen) {
        let code = 0;
        for (let b = 0; b < cmap.codeLen; b++) code = code * 256 + bytes.charCodeAt(k + b);
        out += cmap.map.get(code) ?? '';
      }
      return out;
    };
  }
  const subtype = get(fontDict)?.Subtype?.name;
  if (subtype === 'Type0') return () => ''; // CID font without a map: no way to read it
  return (bytes) => {
    let out = '';
    for (let k = 0; k < bytes.length; k++) {
      const c = bytes.charCodeAt(k);
      out += WIN_ANSI[c] ?? (c >= 32 || c === 9 ? String.fromCharCode(c) : '');
    }
    return out;
  };
}

// ================================================================ content streams

/** Tokenize a content stream into operands + operators and collect text with rough layout. */
function runContent(content, fonts, objs, xobjects, out, depth = 0) {
  const s = content;
  let i = 0;
  const stack = [];
  let font = () => '';
  let lineY = null;
  let lastX = null;
  let tm = [1, 0, 0, 1, 0, 0];
  let lm = [1, 0, 0, 1, 0, 0];
  let leading = 0;

  const emit = (text) => { if (text) out.push(text); };
  const moveTo = (x, y) => {
    if (lineY === null || Math.abs(y - lineY) > 2) {
      if (lineY !== null) out.push('\n');
    } else if (lastX !== null && Math.abs(x - lastX) > 0.5) {
      const prev = out[out.length - 1] || '';
      if (!/\s$/.test(prev)) out.push(' ');
    }
    lineY = y;
    lastX = x;
  };
  const showString = (str) => emit(font(str));

  while (i < s.length) {
    if (out.length > 300_000) return; // plenty for any resume
    const c = s[i];
    if (' \t\r\n\f\0'.includes(c)) { i++; continue; }
    if (c === '%') { while (i < s.length && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
    if (c === '(' || c === '<' || c === '[' || c === '/' || c === '-' || c === '+' || c === '.' || (c >= '0' && c <= '9')) {
      if (c === '<' && s[i + 1] === '<') { // inline dict (e.g. BDC properties)
        const r = parseValue(s, i); stack.push(r.v); i = r.end; continue;
      }
      const r = parseValue(s, i);
      stack.push(r.v);
      i = r.end;
      continue;
    }
    if (c === ']' || c === '>' || c === '{' || c === '}') { i++; continue; }
    let op = '';
    while (i < s.length && /[A-Za-z'"*0-9]/.test(s[i]) && op.length < 4) op += s[i++];
    if (!op) { i++; continue; }

    if (op === 'BI') { // inline image: skip to EI
      const e = s.indexOf('EI', i);
      i = e < 0 ? s.length : e + 2;
      stack.length = 0;
      continue;
    }
    const num = (k) => (typeof stack[stack.length - k] === 'number' ? stack[stack.length - k] : 0);
    switch (op) {
      case 'BT': tm = [1, 0, 0, 1, 0, 0]; lm = [1, 0, 0, 1, 0, 0]; break;
      case 'Tf': {
        const n = stack[stack.length - 2]?.name;
        font = fonts.get(n) || (() => '');
        break;
      }
      case 'TL': leading = num(1); break;
      case 'Td': case 'TD': {
        const tx = num(2); const ty = num(1);
        if (op === 'TD') leading = -ty;
        lm = [lm[0], lm[1], lm[2], lm[3], lm[4] + tx * lm[0] + ty * lm[2], lm[5] + tx * lm[1] + ty * lm[3]];
        tm = [...lm];
        moveTo(tm[4], tm[5]);
        break;
      }
      case 'Tm': {
        lm = [num(6), num(5), num(4), num(3), num(2), num(1)];
        tm = [...lm];
        moveTo(tm[4], tm[5]);
        break;
      }
      case 'T*': lm = [lm[0], lm[1], lm[2], lm[3], lm[4] - leading * lm[2], lm[5] - leading * lm[3]]; tm = [...lm]; moveTo(tm[4], tm[5]); break;
      case 'Tj': { const v = stack[stack.length - 1]; if (v?.str !== undefined) showString(v.str); lastX = null; break; }
      case "'": case '"': {
        lm = [lm[0], lm[1], lm[2], lm[3], lm[4] - leading * lm[2], lm[5] - leading * lm[3]]; tm = [...lm]; moveTo(tm[4], tm[5]);
        const v = stack[stack.length - 1]; if (v?.str !== undefined) showString(v.str); lastX = null; break;
      }
      case 'TJ': {
        const arr = stack[stack.length - 1];
        if (Array.isArray(arr)) {
          for (const part of arr) {
            if (part?.str !== undefined) showString(part.str);
            else if (typeof part === 'number' && part < -180) { // a big gap = a space between words
              const prev = out[out.length - 1] || '';
              if (!/\s$/.test(prev)) out.push(' ');
            }
          }
        }
        lastX = null;
        break;
      }
      case 'ET': break;
      case 'Do': {
        const name = stack[stack.length - 1]?.name;
        const xo = xobjects.get(name);
        out.forms = (out.forms || 0) + 1;
        if (xo && depth < 3 && out.forms <= 300) {
          out.push('\n');
          runForm(xo, objs, out, depth + 1);
          lineY = null;
        }
        break;
      }
      default: break;
    }
    stack.length = 0;
  }
}

function resourcesOf(objs, res) {
  const get = (v) => (v && v.ref !== undefined ? objs.get(v.ref)?.dict : v);
  const r = get(res) || {};
  const fonts = new Map();
  const fdict = get(r.Font) || {};
  for (const [name, ref] of Object.entries(fdict)) fonts.set(name, makeFont(objs, get(ref)));
  const xobjects = new Map();
  for (const [name, ref] of Object.entries(get(r.XObject) || {})) {
    const o = ref?.ref !== undefined ? objs.get(ref.ref) : null;
    if (o?.dict?.Subtype?.name === 'Form' && o.stream) xobjects.set(name, o);
  }
  return { fonts, xobjects };
}

function runForm(xo, objs, out, depth) {
  const { fonts, xobjects } = resourcesOf(objs, xo.dict.Resources);
  runContent(xo.stream.toString('latin1'), fonts, objs, xobjects, out, depth);
}

export function pdfText(buf) {
  const objs = readObjects(buf);
  const get = (v) => (v && v.ref !== undefined ? objs.get(v.ref)?.dict : v);

  // Pages in reading order: walk the page tree from the catalog; fall back to every /Page object.
  const pages = [];
  const seen = new Set();
  const walk = (ref, inherited) => {
    if (!ref || ref.ref === undefined || seen.has(ref.ref) || pages.length > 200) return;
    seen.add(ref.ref);
    const node = get(ref);
    if (!node) return;
    const res = node.Resources || inherited;
    if (node.Type?.name === 'Pages' || Array.isArray(node.Kids)) for (const kid of node.Kids || []) walk(kid, res);
    else pages.push({ node, res });
  };
  const catalog = [...objs.values()].find((o) => o.dict?.Type?.name === 'Catalog');
  if (catalog) walk(catalog.dict.Pages, null);
  if (!pages.length) {
    for (const o of objs.values()) if (o.dict?.Type?.name === 'Page') pages.push({ node: o.dict, res: o.dict.Resources });
  }

  const out = [];
  for (const { node, res } of pages) {
    const { fonts, xobjects } = resourcesOf(objs, res);
    const parts = [].concat(node.Contents || []).map((c) => (c?.ref !== undefined ? objs.get(c.ref)?.stream : null)).filter(Boolean);
    runContent(Buffer.concat(parts.map((p) => Buffer.concat([p, Buffer.from('\n')]))).toString('latin1'), fonts, objs, xobjects, out);
    out.push('\n\n');
    if (out.length > 300_000) break;
  }
  const text = out.join('');
  if (text.replace(/\s/g, '').length < 20) {
    throw new ResumeError('No text found in this PDF (it may be a scanned image). Paste the resume text instead.');
  }
  return text;
}
