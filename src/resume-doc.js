// A tailored resume as files: plain text, Word (.docx) and PDF. No dependencies: the .docx is a small zip
// (stored, not compressed) with one document.xml; the PDF uses the built-in Helvetica fonts.
//
// Resume model (from tailor.js):
//   { name, headline, contact: [str], summary, skills: [{ group, items: [str] }],
//     experience: [{ title, company, location, dates, bullets: [str] }],
//     education: [{ degree, school, dates, details }], extra: [{ heading, items: [str] }] }

const BULLET = /^[•·▪◦*\-–]\s+/;

const words = (x) => String(x ?? '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').split(/[^\p{L}\p{N}@]+/u).filter(Boolean);
/** The person's own name (all or part of it: "Alice Example" for Alice B. Example), not a contact detail. */
export function isOwnName(item, name) {
  const w = words(item);
  const n = new Set(words(name));
  return w.length > 0 && n.size > 0 && (w.length >= 2 || n.size === 1) && w.every((x) => n.has(x));
}
/**
 * The contact line without the name or the headline: an AI sometimes starts the list with the person's name, which
 * then shows up again under the headline. Repeats are dropped too.
 */
export function contactOf(doc) {
  const seen = new Set();
  const head = words(doc.headline).join(' ');
  return (doc.contact || []).filter((x) => {
    const k = words(x).join(' ');
    if (!k || seen.has(k) || isOwnName(x, doc.name) || (head && k === head)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * The resume as blocks, shared by the three renderers, in the usual order of a software engineer's resume:
 * Summary, Technical Skills, Experience, Projects, Education, then the other sections (Certifications, …).
 * Entry: { head: [left, right], sub: [left, right], kind: 'job' | 'school', label, text, bullets }.
 *   job:    Company (bold) ........ Location        school: School (bold) ........ Dates
 *           Role (bold) ............ Dates                  Degree (italic)
 */
function blocks(doc) {
  const out = [];
  if (doc.summary) out.push({ heading: 'Summary', entries: [{ text: doc.summary }] });
  const skills = (doc.skills || []).filter((g) => g.items?.length);
  if (skills.length) {
    out.push({ heading: 'Technical Skills', entries: skills.map((g) => ({ label: g.group, text: g.items.join(', ') })) });
  }
  if (doc.experience?.length) {
    out.push({
      heading: 'Experience',
      entries: doc.experience.map((e) => {
        const bullets = e.bullets || [];
        if (e.company && e.title) return { kind: 'job', head: [e.company, e.location ? e.location : e.dates], sub: [e.title, e.location ? e.dates : ''], bullets };
        return { kind: 'job', head: [e.title || e.company, e.dates], sub: [e.location, ''], bullets };
      }),
    });
  }
  const extra = (doc.extra || []).filter((x) => x.items?.length).map((x) => {
    const single = x.items.length === 1 && !BULLET.test(x.items[0]);
    return { heading: x.heading, entries: [single ? { text: x.items[0] } : { bullets: x.items.map((i) => i.replace(BULLET, '')) }] };
  });
  const projects = extra.filter((x) => /project/i.test(x.heading));
  out.push(...projects);
  if (doc.education?.length) {
    out.push({
      heading: 'Education',
      entries: doc.education.map((e) => ({ kind: 'school', head: [e.school || e.degree, e.dates], sub: [e.school ? e.degree : '', ''], text: e.details })),
    });
  }
  out.push(...extra.filter((x) => !projects.includes(x)));
  return out;
}

// ---------------------------------------------------------------- text

export function resumePlainText(doc) {
  const lines = [doc.name.toUpperCase()];
  if (doc.headline) lines.push(doc.headline);
  const contact = contactOf(doc);
  if (contact.length) lines.push(contact.join(' • '));
  for (const b of blocks(doc)) {
    lines.push('', b.heading.toUpperCase());
    for (const [i, e] of b.entries.entries()) {
      if (e.head && i) lines.push('');
      if (e.head) lines.push(e.head.filter(Boolean).join(' | '));
      if (e.sub?.some(Boolean)) lines.push(e.sub.filter(Boolean).join(' | '));
      if (e.label) lines.push(`${e.label}: ${e.text}`);
      else if (e.text) lines.push(e.text);
      for (const x of e.bullets || []) lines.push(`• ${x}`);
    }
  }
  return lines.join('\n').trim();
}

// ---------------------------------------------------------------- docx

const xml = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]))
  // characters XML 1.0 doesn't allow
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
// Calibri, near-black text, gray for dates and places, spaced capitals and a thin rule for the section headings.
const INK = '111827'; const SOFT = '374151'; const MUTED = '4B5563';
const run = (text, { bold = false, italic = false, size = 20, color = INK, spacing = 0 } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${bold ? '<w:b/>' : ''}${italic ? '<w:i/>' : ''}<w:color w:val="${color}"/>${spacing ? `<w:spacing w:val="${spacing}"/>` : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const MARGIN = 1008; // 0.7in
const TEXT_WIDTH = 12240 - 2 * MARGIN;

function para(runs, { after = 40, before = 0, align, indent, hang, rule = false, divider = false, tabRight = false, keepNext = false, line = 252 } = {}) {
  const ppr = [
    keepNext ? '<w:keepNext/>' : '',
    rule ? `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="${SOFT}"/></w:pBdr>` : '',
    divider ? '<w:pBdr><w:top w:val="single" w:sz="4" w:space="6" w:color="E5E7EB"/></w:pBdr>' : '',
    tabRight ? `<w:tabs><w:tab w:val="right" w:pos="${TEXT_WIDTH}"/></w:tabs>` : '',
    hang ? `<w:tabs><w:tab w:val="left" w:pos="${hang}"/></w:tabs>` : '',
    `<w:spacing w:before="${before}" w:after="${after}" w:line="${line}" w:lineRule="auto"/>`,
    indent ? `<w:ind w:left="${indent}" w:hanging="200"/>` : '',
    // a label column: the first line starts at the margin, the label's tab and every wrapped line at `hang`
    hang ? `<w:ind w:left="${hang}" w:hanging="${hang}"/>` : '',
    align ? `<w:jc w:val="${align}"/>` : '',
  ].join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${runs.join('')}</w:p>`;
}

function documentXml(doc) {
  const body = [
    para([run(doc.name, { bold: true, size: 44, spacing: 10 })], { after: 20, align: 'center', line: 240 }),
    doc.headline ? para([run(doc.headline, { size: 22, color: SOFT })], { after: 20, align: 'center' }) : '',
    contactOf(doc).length ? para([run(contactOf(doc).join('  •  '), { size: 18, color: MUTED })], { after: 60, align: 'center' }) : '',
  ];
  for (const b of blocks(doc)) {
    body.push(para([run(b.heading.toUpperCase(), { bold: true, size: 21, spacing: 24 })], { before: 200, after: 80, rule: true, keepNext: true }));
    const lw = labelColumn(b.entries);
    const hang = lw && (lw + 8) * 20; // twips; a little room for fonts wider than Calibri
    b.entries.forEach((e, i) => {
      if (e.head) {
        // company (or school) and role on their own lines, both bold; place and dates on the right; a hairline between jobs
        const [hl, hr] = e.head;
        const runs = [run(hl, { bold: true, size: 22 })];
        if (hr) runs.push('<w:r><w:tab/></w:r>', run(hr, { size: 19, color: SOFT }));
        body.push(para(runs, { before: i ? 100 : 40, after: 0, tabRight: Boolean(hr), keepNext: true, divider: i > 0 && e.kind === 'job' }));
        const [sl, sr] = e.sub || [];
        if (sl || sr) {
          const sruns = [run(sl || '', e.kind === 'job' ? { bold: true, size: 21, color: '1F2937' } : { italic: true, size: 20, color: SOFT })];
          if (sr) sruns.push('<w:r><w:tab/></w:r>', run(sr, { italic: true, size: 19, color: SOFT }));
          body.push(para(sruns, { after: 50, tabRight: Boolean(sr), keepNext: true }));
        }
      }
      // "Languages:   C#, TypeScript, …" with the lists in one column, wrapped lines under the list (as in the PDF)
      if (e.label) body.push(para([run(`${e.label}:`, { bold: true }), '<w:r><w:tab/></w:r>', run(e.text)], { after: 30, hang }));
      else if (e.text) body.push(para([run(e.text, { color: e.head ? SOFT : INK })], { after: 40 }));
      for (const x of e.bullets || []) body.push(para([run('•'), '<w:r><w:tab/></w:r>', run(x)], { after: 20, indent: 300 }));
    });
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="${MARGIN - 144}" w:right="${MARGIN}" w:bottom="${MARGIN - 144}" w:left="${MARGIN}" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

// CRC-32 and a "stored" (uncompressed) zip: enough for Word, Google Docs and job-site uploads.
const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zip(files) {
  const local = [];
  const central = [];
  let offset = 0;
  for (const [name, content] of files) {
    const data = Buffer.from(content);
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(0, 8);
    head.writeUInt16LE(0, 10); head.writeUInt16LE(0x21, 12); head.writeUInt32LE(crc, 14);
    head.writeUInt32LE(data.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(nameBuf.length, 26); head.writeUInt16LE(0, 28);
    local.push(head, nameBuf, data);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(20, 4); cen.writeUInt16LE(20, 6); cen.writeUInt16LE(0x0800, 8); cen.writeUInt16LE(0, 10);
    cen.writeUInt16LE(0, 12); cen.writeUInt16LE(0x21, 14); cen.writeUInt32LE(crc, 16); cen.writeUInt32LE(data.length, 20);
    cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(nameBuf.length, 28); cen.writeUInt32LE(offset, 42);
    central.push(cen, nameBuf);
    offset += 30 + nameBuf.length + data.length;
  }
  const cenBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cenBuf.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...local, cenBuf, end]);
}

export function resumeDocx(doc) {
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', documentXml(doc)],
  ]);
}

// ---------------------------------------------------------------- pdf

// Helvetica advance widths (1/1000 em) for ASCII 32..126; Bold is close enough at +6 %.
const W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611,
  722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556,
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
// WinAnsiEncoding bytes for the usual non-ASCII characters in resumes; anything else becomes "?".
const WIN = { '•': 0x95, '–': 0x96, '—': 0x97, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '…': 0x85, '€': 0x80, '™': 0x99 };
function winAnsi(s) {
  const out = [];
  for (const ch of String(s ?? '').normalize('NFC')) {
    const c = ch.codePointAt(0);
    if (WIN[ch]) out.push(WIN[ch]);
    else if (c >= 32 && c <= 126) out.push(c);
    else if (c >= 160 && c <= 255) out.push(c);
    else if (c === 9) out.push(32);
    else out.push(63);
  }
  return out;
}
const textWidth = (bytes, size, bold) => bytes.reduce((n, b) => n + (b >= 32 && b <= 126 ? W[b - 32] : 556), 0) * size / 1000 * (bold ? 1.06 : 1);

function wrap(text, size, bold, max) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && textWidth(winAnsi(next), size, bold) > max) { lines.push(cur); cur = w; } else cur = next;
  }
  if (cur) lines.push(cur);
  return lines;
}
/** Width in points of a block's label column ("Languages:" …): the longest bold label at 10 pt + a gap, at most 140. Word uses it too. */
function labelColumn(entries) {
  const labels = entries.filter((x) => x.label);
  if (!labels.length) return 0;
  return Math.round(Math.min(140, Math.max(...labels.map((x) => textWidth(winAnsi(`${x.label}:`), 10, true))) * 1.04 + 10));
}
const pdfStr = (bytes) => `(${bytes.map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : String.fromCharCode(b))).join('')})`;

export function resumePdf(doc) {
  const PAGE_W = 612; const PAGE_H = 792; const M = 50; const TOP = 46; const MAX = PAGE_W - 2 * M;
  const INK = '0.067 0.094 0.153'; const SOFT = '0.216 0.255 0.318'; const MUTED = '0.294 0.333 0.388';
  const pages = [[]];
  let y = PAGE_H - TOP;
  const need = (h) => { if (y - h < M) { pages.push([]); y = PAGE_H - TOP; } };
  // F1 Helvetica, F2 Helvetica-Bold, F3 Helvetica-Oblique
  const text = (s, { x = M, size = 10, font = 'F1', color = INK, align = 'left', spacing = 0 } = {}) => {
    const bytes = winAnsi(s);
    const w = textWidth(bytes, size, font === 'F2') + spacing * bytes.length;
    const px = align === 'center' ? (PAGE_W - w) / 2 : align === 'right' ? PAGE_W - M - w : x;
    pages.at(-1).push(`BT /${font} ${size} Tf ${spacing} Tc ${color} rg 1 0 0 1 ${px.toFixed(2)} ${y.toFixed(2)} Tm ${pdfStr(bytes)} Tj ET`);
    return w;
  };
  const lines = (s, { size = 10, font = 'F1', indent = 0, color, lead = 1.32, align } = {}) => {
    for (const l of wrap(s, size, font === 'F2', MAX - indent)) {
      need(size * lead);
      y -= size * lead;
      text(l, { x: M + indent, size, font, color, align });
    }
  };
  const rule = (color = SOFT, w = 0.6) => pages.at(-1).push(`${color} RG ${w} w ${M} ${y.toFixed(2)} m ${PAGE_W - M} ${y.toFixed(2)} l S`);

  // header: name, headline, contact line
  y -= 18;
  text(doc.name, { size: 21, font: 'F2', align: 'center', spacing: 0.4 });
  if (doc.headline) { y -= 15; text(doc.headline, { size: 11, color: SOFT, align: 'center' }); }
  if (contactOf(doc).length) {
    for (const l of wrap(contactOf(doc).join('  \u2022  '), 9, false, MAX)) { y -= 12.5; text(l, { size: 9, color: MUTED, align: 'center' }); }
  }

  for (const b of blocks(doc)) {
    need(46);
    y -= 21;
    text(b.heading.toUpperCase(), { size: 10.5, font: 'F2', spacing: 1.1 });
    y -= 4.5;
    rule();
    y -= 1;
    b.entries.forEach((e, i) => {
      if (e.head) {
        // company (or school) and role on their own lines, both bold; place and dates on the right; a hairline between jobs
        need(e.bullets?.length ? 58 : 36);
        if (i && e.kind === 'job') {
          y -= 9;
          rule('0.898 0.906 0.922', 0.5);
          y -= 3;
        }
        const row = ([left, right], { size, font, color, rightFont = 'F1', rightSize = 9.5, gap = 14 }) => {
          y -= gap;
          const rw = right ? textWidth(winAnsi(right), rightSize, false) + 14 : 0;
          const [first, ...rest] = wrap(left, size, font === 'F2', MAX - rw);
          text(first || '', { size, font, color });
          if (right) text(right, { size: rightSize, font: rightFont, color: SOFT, align: 'right' });
          for (const r of rest) { need(size * 1.3); y -= size * 1.3; text(r, { size, font, color }); }
        };
        row(e.head, { size: 11, font: 'F2', color: INK, gap: i ? 14 : 14.5 });
        const [sl, sr] = e.sub || [];
        if (sl || sr) row([sl || '', sr], e.kind === 'job' ? { size: 10.5, font: 'F2', color: '0.122 0.161 0.216', rightFont: 'F3', gap: 13.5 } : { size: 10, font: 'F3', color: SOFT, gap: 13 });
        if (e.text) lines(e.text, { size: 9.5, color: SOFT });
        y -= 1.5;
      } else if (e.label) {
        // "Languages:   C#, TypeScript, …": labels in bold, the lists in one column after the longest label
        const lw = labelColumn(b.entries);
        const words = wrap(e.text, 10, false, MAX - lw);
        words.forEach((l, k) => {
          need(13.5);
          y -= k ? 13 : 14;
          if (!k) text(`${e.label}:`, { size: 10, font: 'F2' });
          text(l, { x: M + lw, size: 10 });
        });
      } else if (e.text) {
        y -= 2;
        lines(e.text, { size: 10, lead: 1.38 });
      }
      for (const x of e.bullets || []) {
        y -= 1.5;
        wrap(x, 10, false, MAX - 14).forEach((l, k) => {
          need(13.2);
          y -= 13.2;
          if (!k) text('\u2022', { x: M + 3, size: 10 });
          text(l, { x: M + 14, size: 10 });
        });
      }
    });
  }

  return pdfFile(pages, `${doc.name} - Resume`, PAGE_W, PAGE_H);
}

/** Pages of content-stream operators -> a PDF file (fonts F1 Helvetica, F2 Helvetica-Bold, F3 Helvetica-Oblique). */
function pdfFile(pages, title, PAGE_W = 612, PAGE_H = 792) {
  // objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, a page + its content stream per page, Helvetica-Oblique, info
  const objs = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const fontOblique = 5 + pages.length * 2; // after the pages
  for (const [i, ops] of pages.entries()) {
    const stream = ops.join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 ${fontOblique} 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  }
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
  objs.push(`<< /Title ${pdfStr(winAnsi(title))} /Producer (job-collector) >>`);
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// ---------------------------------------------------------------- cover letter
// The tailored cover letter as a file to upload: the same header as the resume (name, contact line, a rule), then the
// letter's paragraphs as written (a blank line between paragraphs; single line breaks kept, e.g. "Best regards,\nJane").
// Letter model: { name, contact: [str], text }.

const paragraphs = (text) => String(text || '').replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((p) => p.split('\n').map((l) => l.trim()).filter(Boolean)).filter((p) => p.length);

export function letterPlainText(letter) {
  return `${paragraphs(letter.text).map((p) => p.join('\n')).join('\n\n')}\n`;
}

export function letterPdf(letter) {
  const PAGE_W = 612; const PAGE_H = 792; const M = 64; const MAX = PAGE_W - 2 * M;
  const INK = '0.067 0.094 0.153'; const MUTED = '0.294 0.333 0.388';
  const pages = [[]];
  let y = PAGE_H - 56;
  const text = (s, { x = M, size = 10.5, font = 'F1', color = INK, align = 'left', spacing = 0 } = {}) => {
    const bytes = winAnsi(s);
    const w = textWidth(bytes, size, font === 'F2') + spacing * bytes.length;
    const px = align === 'center' ? (PAGE_W - w) / 2 : x;
    pages.at(-1).push(`BT /${font} ${size} Tf ${spacing} Tc ${color} rg 1 0 0 1 ${px.toFixed(2)} ${y.toFixed(2)} Tm ${pdfStr(bytes)} Tj ET`);
  };
  y -= 14;
  text(letter.name || '', { size: 19, font: 'F2', align: 'center', spacing: 0.4 });
  if (contactOf(letter).length) {
    for (const l of wrap(contactOf(letter).join('  \u2022  '), 9, false, MAX)) { y -= 12.5; text(l, { size: 9, color: MUTED, align: 'center' }); }
  }
  y -= 10;
  pages.at(-1).push(`0.216 0.255 0.318 RG 0.6 w ${M} ${y.toFixed(2)} m ${PAGE_W - M} ${y.toFixed(2)} l S`);
  y -= 16;
  const LEAD = 15;
  for (const p of paragraphs(letter.text)) {
    for (const line of p) {
      for (const l of wrap(line, 10.5, false, MAX)) {
        if (y - LEAD < M) { pages.push([]); y = PAGE_H - 56; }
        y -= LEAD;
        text(l);
      }
    }
    y -= 9;
  }
  return pdfFile(pages, `${letter.name || ''} - Cover Letter`, PAGE_W, PAGE_H);
}

export function letterDocx(letter) {
  const body = [
    para([run(letter.name || '', { bold: true, size: 38, spacing: 10 })], { after: 20, align: 'center', line: 240 }),
    contactOf(letter).length ? para([run(contactOf(letter).join('  •  '), { size: 18, color: MUTED })], { after: 120, align: 'center', rule: true }) : '',
  ];
  for (const p of paragraphs(letter.text)) {
    body.push(para(p.flatMap((l, i) => (i ? ['<w:r><w:br/></w:r>', run(l, { size: 21 })] : [run(l, { size: 21 })])), { before: 0, after: 180, line: 276 }));
  }
  const docXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1152" w:right="1296" w:bottom="1152" w:left="1296" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  return zip([
    ['[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
    ['_rels/.rels', '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
    ['word/document.xml', docXml],
  ]);
}
