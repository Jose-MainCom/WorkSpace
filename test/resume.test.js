// Resume reading (PDF / DOCX / text), skill detection and job fit.
// Fixtures in test/fixtures are made-up resumes printed by real tools (Chrome, reportlab, LibreOffice).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync, deflateRawSync } from 'node:zlib';
import { resumeText, pdfText, ResumeError } from '../src/resume-text.js';
import { readResume, detectSkills, jobFit, candidateFrom, requiredYears } from '../src/skills.js';
import { filterJobs } from '../src/collect.js';
import { buildOptions } from '../src/options.js';
import { expandStack } from '../src/normalize.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url));

// ------------------------------------------------------------------ text extraction

test('PDF from Chrome (CID fonts + ToUnicode) reads in order', () => {
  const text = resumeText(fixture('resume-chrome.pdf'), 'resume.pdf');
  assert.match(text, /^Jordan Rivera\n/);
  assert.match(text, /Backend: Node\.js, Express, GraphQL, PostgreSQL, Redis/);
  assert.match(text, /Senior Software Engineer — Brightwave Health/);
  assert.ok(text.indexOf('Summary') < text.indexOf('Experience'));
});

test('PDF from reportlab (ASCII85 + Flate, WinAnsi fonts)', () => {
  const text = resumeText(fixture('resume-reportlab.pdf'), 'cv.pdf');
  assert.match(text, /Sam Lee/);
  assert.match(text, /Python, Django, FastAPI, PostgreSQL, Celery, AWS, Docker, Go/);
});

test('DOCX (zip) text, one line per paragraph', () => {
  const text = resumeText(fixture('resume.docx'), 'resume.docx');
  assert.match(text, /^Jordan Rivera\n/);
  assert.match(text, /\nCloud & DevOps: AWS \(Lambda, ECS\), Docker, Kubernetes, Terraform, GitHub Actions\n/);
});

/** A tiny PDF 1.5 whose page, font and CMap live in a compressed object stream. */
function objStmPdf(codes = '000100020021') {
  const cmap = `/CIDInit /ProcSet findresource begin 12 dict begin begincmap
1 begincodespacerange <0000> <FFFF> endcodespacerange
2 beginbfchar <0001> <0052> <0002> <0075> endbfchar
1 beginbfrange <0010> <0012> <0047> endbfrange
1 beginbfrange <0020> <0021> [<0020> <0073>] endbfrange
endcmap end end`;
  // codes: 0001=R 0002=u 0010..0012=G,H,I 0020=space 0021=s
  const content = `BT /F1 12 Tf 72 700 Td <${codes}> Tj 0 -14 Td [<0010> -300 <0011>] TJ ET`;
  const inner = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /X /Encoding /Identity-H /ToUnicode 6 0 R >>',
  ];
  let offsets = '';
  let body = '';
  inner.forEach((o, k) => { offsets += `${k + 1} ${body.length} `; body += `${o}\n`; });
  const stm = Buffer.from(offsets + body, 'latin1');
  const objStm = deflateSync(stm);
  const flate = (s) => deflateSync(Buffer.from(s, 'latin1'));
  const parts = [
    Buffer.from('%PDF-1.5\n'),
    Buffer.from(`5 0 obj\n<< /Length ${flate(content).length} /Filter /FlateDecode >>\nstream\n`), flate(content), Buffer.from('\nendstream\nendobj\n'),
    Buffer.from(`6 0 obj\n<< /Length ${flate(cmap).length} /Filter /FlateDecode >>\nstream\n`), flate(cmap), Buffer.from('\nendstream\nendobj\n'),
    Buffer.from(`7 0 obj\n<< /Type /ObjStm /N 4 /First ${offsets.length} /Length ${objStm.length} /Filter /FlateDecode >>\nstream\n`), objStm, Buffer.from('\nendstream\nendobj\n'),
    Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n'),
  ];
  return Buffer.concat(parts);
}

test('PDF objects inside an object stream, 2-byte codes, bfrange arrays', () => {
  // pdfText needs 20+ letters, so check through the lower-level reader with padding text added
  const pdf = objStmPdf();
  assert.throws(() => pdfText(pdf), ResumeError); // only "Rus" + "G H": too little text to be a resume
  const long = objStmPdf('000100020021'.repeat(6));
  const text = pdfText(long);
  assert.match(text, /^(Rus){6}\nG H/);
});

test('bad uploads give a clear error, never a crash', () => {
  assert.throws(() => resumeText(Buffer.alloc(0), 'a.pdf'), /empty/);
  assert.throws(() => resumeText(Buffer.from([0, 1, 2, 3, 4, 5, 200, 201, 0, 0, 7]), 'photo.jpg'), /PDF, Word/);
  assert.throws(() => resumeText(Buffer.from('%PDF-1.4\n1 0 obj << >> endobj'), 'x.pdf'), /No text found/);
  assert.throws(() => resumeText(Buffer.from('PK\u0003\u0004garbage'), 'x.docx'), ResumeError);
  assert.throws(() => resumeText(Buffer.alloc(6 * 1024 * 1024, 32), 'big.txt'), /too large/);
  // a zip bomb inside a docx stops at the size cap
  const bomb = deflateRawSync(Buffer.alloc(64 * 1024 * 1024));
  assert.throws(() => resumeText(zip('word/document.xml', bomb, 8), 'bomb.docx'));
});

/** One-file zip, for the docx tests. */
function zip(name, data, method) {
  const n = Buffer.from(name);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8); local.writeUInt32LE(data.length, 18);
  local.writeUInt16LE(n.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(method, 10); central.writeUInt32LE(data.length, 20);
  central.writeUInt16LE(n.length, 28); central.writeUInt32LE(0, 42);
  const cdOffset = 30 + n.length + data.length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + n.length, 12); end.writeUInt32LE(cdOffset, 16);
  return Buffer.concat([local, n, data, central, n, end]);
}

test('docx paragraphs, tabs and entities', () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>Ana Lima</w:t></w:r></w:p><w:p><w:r><w:t>Skills</w:t></w:r></w:p>'
    + '<w:p><w:r><w:t>Vue &amp; Nuxt</w:t></w:r><w:r><w:tab/><w:t>Rust, C#, Go</w:t></w:r></w:p></w:body></w:document>';
  const text = resumeText(zip('word/document.xml', deflateRawSync(Buffer.from(xml)), 8), 'cv.docx');
  assert.equal(text, 'Ana Lima\nSkills\nVue & Nuxt Rust, C#, Go');
  const r = readResume(text);
  assert.deepEqual(r.skills.map((s) => s.name).sort(), ['c#', 'go', 'nuxt', 'rust', 'vue']);
});

// ------------------------------------------------------------------ skills

test('readResume: skills, years, level and contact details', () => {
  const r = readResume(resumeText(fixture('resume-chrome.pdf'), 'r.pdf'));
  for (const s of ['react', 'node', 'typescript', 'aws', 'graphql', 'postgresql', 'docker', 'kubernetes', 'next', 'github actions']) {
    assert.ok(r.skills.some((x) => x.name === s), `found ${s}`);
  }
  assert.deepEqual(r.topSkills.slice(0, 3), ['node', 'aws', 'react']); // mentioned the most
  assert.equal(r.years, 7);
  assert.equal(r.level, 'senior');
  assert.equal(r.contact.name, 'Jordan Rivera');
  assert.equal(r.contact.email, 'jordan.rivera@example.com');
  assert.equal(r.contact.phone, '(512) 555-0147');
  assert.equal(r.contact.location, 'Austin, TX');
  assert.equal(r.contact.linkedin, 'https://linkedin.com/in/jordan-rivera-dev');
  assert.equal(r.contact.github, 'https://github.com/jrivera-dev');
  assert.match(r.summary, /^Senior Full-Stack Engineer/);
});

test('detectSkills: ordinary English words are not skills', () => {
  const names = (t) => detectSkills(t).map((s) => s.name).sort();
  assert.deepEqual(names('I like to go to the gym and express myself. A swift response is key. Rest assured.'), []);
  assert.deepEqual(names('Skills\nGo, Express, Swift, REST'), ['express', 'go', 'rest', 'swift']);
  assert.deepEqual(names('Built services in Go and C#; React Native apps.'), ['c#', 'go', 'react native']);
});

test('years of experience from dates when no "N years" claim', () => {
  const text = 'Pat Doe\nExperience\nDeveloper, Acme — 2019 – Present\nIntern, Beta — 2018 – 2019\nSkills\nJava';
  const r = readResume(text);
  assert.equal(r.years, new Date().getFullYear() - 2018);
});

// ------------------------------------------------------------------ job fit

const me = candidateFrom({ stack: ['react', 'node', 'typescript'], knownSkills: ['aws', 'graphql', 'postgresql'], years: 3 });

test('jobFit: share of the skills a job asks for that you have', () => {
  const a = jobFit({ title: 'React Developer', tags: ['typescript'], description: 'React, TypeScript, GraphQL and AWS.' }, me);
  assert.equal(a.fit, 100);
  assert.deepEqual(a.missingSkills, []);
  const b = jobFit({ title: 'Backend Engineer (Go)', description: 'Go, Kafka and PostgreSQL on AWS.' }, me);
  assert.ok(b.fit < 50, `go job fit ${b.fit}`);
  assert.deepEqual(b.missingSkills.slice(0, 1), ['Go']);
  assert.ok(b.matchedSkills.includes('PostgreSQL'));
});

test('jobFit: seniority above your years lowers the fit', () => {
  const job = { title: 'Staff Engineer, React', description: 'React and TypeScript. 10+ years of experience.' };
  assert.equal(requiredYears(job), 10);
  const f = jobFit(job, me);
  assert.ok(f.fit <= 60);
  assert.deepEqual(f.notes, ['asks for 10+ years']);
  const senior = candidateFrom({ stack: ['react', 'typescript'], years: 12 });
  assert.equal(jobFit(job, senior).fit, 100);
});

test('jobFit: "nice to have" skills, a choice of alternatives and board categories are not missing', () => {
  const dev = candidateFrom({ stack: ['c#', '.net', 'react'], years: 7 });
  const job = {
    title: 'Senior .NET Developer',
    tags: ['C++-Engineer', 'Backend-Developer', 'C#', 'SQL Server'],
    description: [
      'What you need:',
      '• 5+ years with C# and .NET',
      '• A front-end framework: React, Angular or Vue',
      '• Kubernetes in production',
      'Nice to have:',
      '• Terraform',
      '• Python',
      'Requirements:',
      '• Go experience',
      'Experience with Kafka is a plus.',
    ].join('\n'),
  };
  const f = jobFit(job, dev);
  assert.deepEqual(f.missingSkills.sort(), ['Kubernetes', 'SQL Server'], JSON.stringify(f)); // ("Go" never counts from descriptions: too common a word)
  // without React the choice is still open: Angular / Vue count as missing
  const noFront = jobFit(job, candidateFrom({ stack: ['c#', '.net'], years: 7 }));
  assert.ok(noFront.missingSkills.includes('Angular') || noFront.missingSkills.includes('React'), JSON.stringify(noFront));
});

test('search options: fit turns on with known skills / years / minFit', () => {
  assert.equal(buildOptions({ stack: 'react' }).fit, false);
  const o = buildOptions({ stack: 'react', known: 'aws,graphql', years: '4', minFit: '40' });
  assert.deepEqual([o.fit, o.knownSkills, o.years, o.minFit], [true, ['aws', 'graphql'], 4, 40]);
  assert.throws(() => buildOptions({ stack: 'react', years: '-1' }), /Years/);
  assert.throws(() => buildOptions({ stack: 'react', minFit: '101' }), /fit/);
});

test('filterJobs with fit: best fit first, minFit drops the rest', () => {
  const job = (id, title, description, platform = 'greenhouse') => ({
    id, title, description, company: `Co ${id}`, url: `https://example.com/${id}`, workType: 'remote', source: 'boards', platform,
  });
  const jobs = [
    job(1, 'React Developer', 'React with Rust, Kafka, Elixir, Scala.', 'indeed'),
    job(2, 'Frontend Engineer', 'React, TypeScript, GraphQL, AWS.'),
    job(3, 'Node.js Engineer', 'Node, PostgreSQL and Kafka.'),
  ];
  const opts = buildOptions({ stack: 'react,node,typescript', known: 'aws,graphql,postgresql', years: 3, country: 'any' });
  const out = filterJobs(jobs, opts);
  assert.deepEqual(out.map((j) => j.id), [2, 3, 1]);
  assert.ok(out.every((j) => typeof j.fit === 'number' && Array.isArray(j.missingSkills)));
  const strict = filterJobs(jobs, { ...opts, minFit: 70 });
  assert.deepEqual(strict.map((j) => j.id), [2, 3]);
  // without fit, the preferred platform (indeed) still wins
  assert.equal(filterJobs(jobs, buildOptions({ stack: 'react,node', country: 'any' }))[0].id, 1);
});

test('stack items from the skills catalog match their aliases', () => {
  const vs = (k) => expandStack([k])[0].regexes.map((r) => r.v);
  assert.ok(vs('REST APIs').includes('restful'));
  assert.ok(!vs('rest').includes('rest')); // "the rest of the team" is not REST
  assert.ok(vs('postgresql').includes('postgres'));
});
