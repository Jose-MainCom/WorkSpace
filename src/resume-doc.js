// A tailored resume as files: plain text, Word (.docx) and PDF. No dependencies: the .docx is a small zip
// (stored, not compressed) with one document.xml; the PDF uses the built-in Helvetica fonts.
//
// Resume model (from tailor.js):
//   { name, headline, contact: [str], summary, skills: [{ group, items: [str] }],
//     experience: [{ title, company, location, dates, bullets: [str] }],
//     education: [{ degree, school, dates, details }], extra: [{ heading, items: [str] }] }

const BULLET = /^[•·▪◦*\-–]\s+/;

/** The resume as blocks of lines, shared by the three renderers. */
function blocks(doc) {
  const out = [];
  if (doc.summary) out.push({ heading: 'Summary', entries: [{ text: doc.summary }] });
  const skills = (doc.skills || []).filter((g) => g.items?.length);
  if (skills.length) {
    out.push({ heading: 'Skills', entries: skills.map((g) => ({ label: g.group, text: g.items.join(', ') })) });
  }
  if (doc.experience?.length) {
    out.push({
      heading: 'Experience',
      entries: doc.experience.map((e) => ({
        title: [e.title, e.company].filter(Boolean).join(' — '), sub: e.location, dates: e.dates, bullets: e.bullets || [],
      })),
    });
  }
  if (doc.education?.length) {
    out.push({
      heading: 'Education',
      entries: doc.education.map((e) => ({ title: [e.degree, e.school].filter(Boolean).join(' — '), dates: e.dates, text: e.details })),
    });
  }
  for (const x of doc.extra || []) {
    if (!x.items?.length) continue;
    const single = x.items.length === 1 && !BULLET.test(x.items[0]);
    out.push({ heading: x.heading, entries: [single ? { text: x.items[0] } : { bullets: x.items.map((i) => i.replace(BULLET, '')) }] });
  }
  return out;
}

// ---------------------------------------------------------------- text

export function resumePlainText(doc) {
  const lines = [doc.name.toUpperCase()];
  if (doc.headline) lines.push(doc.headline);
  if (doc.contact?.length) lines.push(doc.contact.join(' | '));
  for (const b of blocks(doc)) {
    lines.push('', b.heading.toUpperCase());
    for (const e of b.entries) {
      if (e.title) lines.push(`${e.title}${e.dates ? ` (${e.dates})` : ''}`);
      if (e.sub) lines.push(e.sub);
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
const run = (text, { bold = false, size = 21, color } = {}) => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>${bold ? '<w:b/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${size}"/></w:rPr><w:t xml:space="preserve">${xml(text)}</w:t></w:r>`;
const TEXT_WIDTH = 10080; // 8.5in - 2 x 0.75in, in twips

function para(runs, { after = 60, before = 0, align, indent, rule = false, tabRight = false } = {}) {
  const ppr = [
    `<w:spacing w:before="${before}" w:after="${after}"/>`,
    align ? `<w:jc w:val="${align}"/>` : '',
    indent ? `<w:ind w:left="${indent}" w:hanging="220"/>` : '',
    rule ? '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="4338CA"/></w:pBdr>' : '',
    tabRight ? `<w:tabs><w:tab w:val="right" w:pos="${TEXT_WIDTH}"/></w:tabs>` : '',
  ].join('');
  return `<w:p><w:pPr>${ppr}</w:pPr>${runs.join('')}</w:p>`;
}

function documentXml(doc) {
  const body = [
    para([run(doc.name, { bold: true, size: 36 })], { after: 40, align: 'center' }),
    doc.headline ? para([run(doc.headline, { size: 23, color: '334155' })], { after: 40, align: 'center' }) : '',
    doc.contact?.length ? para([run(doc.contact.join('  |  '), { size: 19, color: '475569' })], { after: 120, align: 'center' }) : '',
  ];
  for (const b of blocks(doc)) {
    body.push(para([run(b.heading.toUpperCase(), { bold: true, size: 22, color: '312E81' })], { before: 160, after: 80, rule: true }));
    for (const e of b.entries) {
      if (e.title) {
        const runs = [run(e.title, { bold: true })];
        if (e.dates) runs.push('<w:r><w:tab/></w:r>', run(e.dates, { color: '475569' }));
        body.push(para(runs, { before: 80, after: e.sub ? 0 : 40, tabRight: Boolean(e.dates) }));
      }
      if (e.sub) body.push(para([run(e.sub, { size: 19, color: '475569' })], { after: 40 }));
      if (e.label) body.push(para([run(`${e.label}: `, { bold: true }), run(e.text)], { after: 40 }));
      else if (e.text) body.push(para([run(e.text)], { after: 60 }));
      for (const x of e.bullets || []) body.push(para([run('•\t'), run(x)], { after: 30, indent: 360 }));
    }
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body.join('')}<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080" w:header="720" w:footer="720" w:gutter="0"/></w:sectPr></w:body></w:document>`;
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
const pdfStr = (bytes) => `(${bytes.map((b) => (b === 40 || b === 41 || b === 92 ? `\\${String.fromCharCode(b)}` : String.fromCharCode(b))).join('')})`;

export function resumePdf(doc) {
  const PAGE_W = 612; const PAGE_H = 792; const M = 54; const MAX = PAGE_W - 2 * M;
  const pages = [[]];
  let y = PAGE_H - M;
  const need = (h) => { if (y - h < M) { pages.push([]); y = PAGE_H - M; } };
  const text = (s, { x = M, size = 10, bold = false, color = '0 0 0', align = 'left' } = {}) => {
    const bytes = winAnsi(s);
    const w = textWidth(bytes, size, bold);
    const px = align === 'center' ? (PAGE_W - w) / 2 : align === 'right' ? PAGE_W - M - w : x;
    pages.at(-1).push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${color} rg 1 0 0 1 ${px.toFixed(2)} ${y.toFixed(2)} Tm ${pdfStr(bytes)} Tj ET`);
  };
  const lines = (s, { size = 10, bold = false, indent = 0, color, gap = 1.35, align } = {}) => {
    for (const l of wrap(s, size, bold, MAX - indent)) {
      need(size * gap);
      y -= size * gap;
      text(l, { x: M + indent, size, bold, color, align });
    }
  };

  lines(doc.name, { size: 20, bold: true, align: 'center', gap: 1.2 });
  if (doc.headline) { y -= 2; lines(doc.headline, { size: 11.5, color: '0.2 0.25 0.33', align: 'center' }); }
  if (doc.contact?.length) lines(doc.contact.join('  |  '), { size: 9, color: '0.28 0.33 0.41', align: 'center' });
  for (const b of blocks(doc)) {
    need(40);
    y -= 20;
    text(b.heading.toUpperCase(), { size: 10.5, bold: true, color: '0.19 0.18 0.51' });
    y -= 4;
    pages.at(-1).push(`0.26 0.22 0.79 RG 0.8 w ${M} ${y.toFixed(2)} m ${PAGE_W - M} ${y.toFixed(2)} l S`);
    y -= 2;
    for (const e of b.entries) {
      if (e.title) {
        need(30);
        y -= 15;
        const dateW = e.dates ? textWidth(winAnsi(e.dates), 9.5, false) + 12 : 0;
        const [first, ...rest] = wrap(e.title, 10.5, true, MAX - dateW);
        text(first || '', { size: 10.5, bold: true });
        if (e.dates) text(e.dates, { size: 9.5, color: '0.28 0.33 0.41', align: 'right' });
        for (const r of rest) { need(14); y -= 14; text(r, { size: 10.5, bold: true }); }
      }
      if (e.sub) lines(e.sub, { size: 9.5, color: '0.28 0.33 0.41' });
      if (e.label) lines(`${e.label}: ${e.text}`, { size: 10 });
      else if (e.text) lines(e.text, { size: 10 });
      for (const x of e.bullets || []) {
        const wrapped = wrap(x, 10, false, MAX - 14);
        wrapped.forEach((l, i) => {
          need(13.5);
          y -= 13.5;
          if (i === 0) text('•', { x: M + 2, size: 10 });
          text(l, { x: M + 14, size: 10 });
        });
      }
    }
  }

  // objects: 1 catalog, 2 pages, 3 Helvetica, 4 Helvetica-Bold, then a page + its content stream per page
  const objs = [];
  const kids = pages.map((_, i) => `${5 + i * 2} 0 R`).join(' ');
  objs.push('<< /Type /Catalog /Pages 2 0 R >>');
  objs.push(`<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`);
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  objs.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  for (const [i, ops] of pages.entries()) {
    const stream = ops.join('\n');
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_W} ${PAGE_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`);
    objs.push(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`);
  }
  objs.push(`<< /Title ${pdfStr(winAnsi(`${doc.name} - Resume`))} /Producer (job-collector) >>`);
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  objs.forEach((o, i) => { offsets.push(Buffer.byteLength(out, 'latin1')); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R /Info ${objs.length} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
