// Tailor: read a pasted job description, fill in the job fields, add the job to the apply queue, and tailor
// the application for a queued job. Claude (mocked) when there is a key, the built-in rules otherwise.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { parseJobRules, cleanDescription } from '../src/tailor.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-tailor-'));
let server; let alice; let bob; let profileId;
const status = async (c) => { const { engine, own } = (await c.get('/api/me/tailor')).json; return { engine, own }; };
const claudeCalls = () => mockCalls.filter((c) => c.host === 'api.anthropic.com' && c.url.endsWith('/v1/messages'));

// Copied from a job page the way people paste it (Indeed-like layout).
const INDEED = `Senior .NET Developer
Cobalt Freight
Austin, TX 78701
Hybrid work
$125,000 - $150,000 a year
Full-time

Full job description
Cobalt Freight builds software that moves 2 million shipments a year.
What you'll do:
• Build services in C# and ASP.NET Core on Azure
• Work with SQL Server and a React front end
Requirements:
5+ years of experience with C# and .NET`;

// LinkedIn-like: company · place (workplace) on one line.
const LINKEDIN = `Frontend Engineer (React)
Tidewater Labs · Denver, CO (Remote) · 2 days ago · Over 100 applicants
About the job
We use React, TypeScript and GraphQL. Fully remote within the US.
Pay range: $55/hr - $65/hr`;

// Labeled fields (career-site style).
const LABELED = `Job Title: Platform Engineer
Company: Orbit Robotics
Location: Seattle, WA
Workplace type: On-site
Salary: USD 140k–170k
We run Kubernetes and Go services on AWS.`;

const PROFILE = {
  label: '.NET roles', fullName: 'Alice Example', email: 'alice.candidate@example.com', phone: '555-0100',
  location: 'Austin, TX', headline: 'Backend engineer, C# and Azure.', yearsExperience: 6,
  summary: 'Moved a billing system to Azure.', skills: 'c#, .net', knownSkills: 'azure, react, asp.net core',
  workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', days: 30,
};

before(async () => {
  installMockFetch();
  delete process.env.ANTHROPIC_API_KEY;
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0', TAILOR_PER_MIN: '100', MAX_PROFILES_PER_USER: '20',
  });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
  [alice, bob] = [client(base), client(base)];
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob']]) {
    assert.equal((await c.post('/api/auth/register', { name, email: `${name}@example.com`, password: `${name}-password-1`, agree: true })).status, 201);
  }
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) {
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' })).status, 200);
  }
  for (const [c, name] of [[alice, 'alice'], [bob, 'bob']]) {
    assert.equal((await c.post('/api/auth/login', { email: `${name}@example.com`, password: `${name}-password-1` })).status, 200);
  }
  const r = await alice.post('/api/profiles', PROFILE);
  assert.equal(r.status, 201, r.body);
  profileId = r.json.profile.id;
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('rules: Indeed-style paste', () => {
  const f = parseJobRules(INDEED, 'https://www.indeed.com/viewjob?jk=abc123');
  assert.equal(f.title, 'Senior .NET Developer');
  assert.equal(f.company, 'Cobalt Freight');
  assert.equal(f.location, 'Austin, TX');
  assert.equal(f.workType, 'hybrid');
  assert.deepEqual([f.salaryMin, f.salaryMax], [125000, 150000]);
  assert.equal(f.platform, 'indeed');
  assert.equal(f.years, 5);
  for (const s of ['C#', '.NET', 'Azure', 'React']) assert.ok(f.skills.includes(s), `${s} in ${f.skills}`);
});

test('rules: LinkedIn-style and labeled pastes', () => {
  const li = parseJobRules(LINKEDIN);
  assert.equal(li.title, 'Frontend Engineer (React)');
  assert.equal(li.company, 'Tidewater Labs');
  assert.equal(li.location, 'Denver, CO');
  assert.equal(li.workType, 'remote');
  assert.deepEqual([li.salaryMin, li.salaryMax], [55 * 2080, 65 * 2080]);

  const lb = parseJobRules(LABELED);
  assert.deepEqual([lb.title, lb.company, lb.location, lb.workType], ['Platform Engineer', 'Orbit Robotics', 'Seattle, WA', 'onsite']);
  assert.deepEqual([lb.salaryMin, lb.salaryMax], [140000, 170000]);
  assert.ok(lb.skills.includes('Kubernetes') && lb.skills.includes('AWS'));
});

test('pasted HTML becomes text with its lines kept', () => {
  const t = cleanDescription('<h2>Backend Developer</h2><p>Acme&nbsp;Corp</p><ul><li>Go</li><li>Postgres</li></ul>');
  assert.equal(t.split('\n')[0], 'Backend Developer');
  assert.match(t, /• Go/);
  assert.doesNotMatch(t, /</);
});

test('without a Claude key: read with the rules, add to the queue, tailor from the template', async () => {
  assert.deepEqual(await status(alice), { engine: 'rules', own: false });
  const before = mockCalls.filter((c) => c.host === 'api.anthropic.com').length;

  let r = await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: INDEED, url: 'https://www.indeed.com/viewjob?jk=abc123' });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.engine, 'rules');
  assert.match(r.json.note, /Claude API key/);
  assert.equal(r.json.fields.title, 'Senior .NET Developer');
  assert.ok(r.json.fit.fit > 50, `fit ${r.json.fit.fit}`);
  assert.equal((await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: 'too short' })).status, 400);

  // add it (the form sends the fields back, maybe edited)
  const fields = { ...r.json.fields, company: 'Cobalt Freight Inc.', description: INDEED, tailor: true };
  r = await alice.post(`/api/profiles/${profileId}/jobs`, fields);
  assert.equal(r.status, 201, r.body);
  const m = r.json.match;
  assert.equal(m.status, 'new');
  assert.equal(m.foundBy, 'added');
  assert.equal(m.job.company, 'Cobalt Freight Inc.');
  assert.equal(m.job.platform, 'indeed');
  assert.equal(m.description.split('\n')[0], 'Senior .NET Developer');
  assert.equal(m.tailored.engine, 'rules');
  assert.match(m.packet.coverLetter, /Cobalt Freight Inc\. hiring team/);
  assert.match(m.packet.coverLetter, /Senior \.NET Developer/);

  // the same job again
  r = await alice.post(`/api/profiles/${profileId}/jobs`, fields);
  assert.equal(r.status, 409);
  assert.equal(r.json.match.id, m.id);
  // bad input
  assert.equal((await alice.post(`/api/profiles/${profileId}/jobs`, { ...fields, url: 'javascript:alert(1)' })).status, 400);
  assert.equal((await alice.post(`/api/profiles/${profileId}/jobs`, { ...fields, title: '' })).status, 400);
  assert.equal((await alice.post(`/api/profiles/${profileId}/jobs`, { ...fields, url: 'https://x.example/2', salaryMin: 'lots' })).status, 400);

  assert.equal(mockCalls.filter((c) => c.host === 'api.anthropic.com').length, before, 'no Claude call without a key');

  // it's in the queue, and searchable
  r = await alice.get(`/api/profiles/${profileId}/matches?status=new&q=cobalt`);
  assert.equal(r.json.matches.length, 1);
  // other people can't tailor it
  assert.equal((await bob.post(`/api/matches/${m.id}/tailor`, {})).status, 404);
  assert.equal((await bob.post(`/api/profiles/${profileId}/jobs/parse`, { text: INDEED })).status, 404);
});

test('with a Claude key: Claude reads the job and writes the letter; edits and fallbacks', async () => {
  let r = await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.keys.anthropic.set, true);
  assert.deepEqual(await status(alice), { engine: 'ai', own: true });
  assert.deepEqual(await status(bob), { engine: 'rules', own: false }, 'Bob has no key');
  assert.equal((await alice.post('/api/me/keys/test', { service: 'anthropic' })).status, 200);

  r = await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: LINKEDIN, url: 'https://www.linkedin.com/jobs/view/4012345678' });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.engine, 'ai');
  assert.equal(r.json.fields.title, 'Senior .NET Developer', 'fields come from Claude (mocked answer)');
  assert.equal(r.json.fields.platform, 'linkedin');
  const call = mockCalls.filter((c) => c.host === 'api.anthropic.com' && c.url.endsWith('/v1/messages')).at(-1);
  assert.equal(call.headers['x-api-key'], 'sk-ant-api03-alicetestkey0123456789');
  const sent = JSON.parse(call.body);
  assert.equal(sent.model, 'claude-opus-5-5');
  assert.equal(sent.output_config.format.type, 'json_schema');
  assert.match(sent.messages[0].content, /<job_posting[^>]*>\nFrontend Engineer \(React\)/);

  // tailor a job the search found (only a snippet stored): paste the full description
  const r2 = await alice.post(`/api/profiles/${profileId}/jobs`, { title: 'Backend Engineer', company: 'Quill', url: 'https://boards.greenhouse.io/quill/jobs/9', workType: 'remote', description: '' });
  assert.equal(r2.status, 201, r2.body);
  const id = r2.json.match.id;
  assert.equal((await alice.post(`/api/matches/${id}/tailor`, {})).status, 400, 'no description yet');
  r = await alice.post(`/api/matches/${id}/tailor`, { description: INDEED });
  assert.equal(r.status, 200, r.body);
  const m = r.json.match;
  assert.equal(m.tailored.engine, 'ai');
  assert.match(m.packet.coverLetter, /tailored by the mock/);
  assert.deepEqual(m.tailored.missingSkills, ['SQL Server']);
  assert.equal(m.job.title, 'Backend Engineer', 'known fields stay');
  assert.equal(m.job.workType, 'hybrid', 'the description says hybrid');
  assert.deepEqual([m.job.salaryMin, m.job.salaryMax], [125000, 150000], 'missing salary filled in');
  assert.ok(m.job.fit > 0);
  const prompt = JSON.parse(mockCalls.filter((c) => c.host === 'api.anthropic.com').at(-1).body);
  assert.match(prompt.messages[0].content, /<candidate>[\s\S]*Alice Example/);
  assert.equal(prompt.output_config.effort, 'medium');

  // edit the letter by hand
  r = await alice.patch(`/api/matches/${id}`, { coverLetter: 'My own words.\n\nAlice' });
  assert.equal(r.json.match.packet.coverLetter, 'My own words.\n\nAlice');
  assert.equal((await alice.patch(`/api/matches/${id}`, { coverLetter: '  ' })).status, 400);

  // a bad key: the rules take over and say why
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-bad-key-000000000000' } });
  r = await alice.post(`/api/matches/${id}/tailor`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.match.tailored.engine, 'rules');
  assert.match(r.json.note, /refused the API key/);
  assert.equal(r.json.match.description.split('\n')[0], 'Senior .NET Developer', 'the pasted description was kept');

  // server key for everyone else
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  process.env.ANTHROPIC_API_KEY = 'sk-ant-server-key-0000000000';
  try {
    assert.deepEqual(await status(bob), { engine: 'ai', own: false });
  } finally { delete process.env.ANTHROPIC_API_KEY; }
});

test('Settings → Tailor: mode, model, effort and letter options', async () => {
  const KEY = 'sk-ant-api03-alicetestkey0123456789';
  await alice.put('/api/me/keys', { anthropic: { key: KEY } });
  let r = await alice.get('/api/me/tailor');
  assert.equal(r.json.settings.mode, 'auto');
  assert.equal(r.json.model, 'claude-opus-5-5');
  assert.deepEqual(r.json.models.map((m) => m.id), ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-fable-5-2']);
  assert.equal(r.json.key.set, true);
  assert.equal(r.json.key.group, 'tailor');

  // validation
  for (const bad of [{ mode: 'magic' }, { model: 'gpt-5' }, { effort: 'max' }, { length: 'huge' }, { tone: 'angry' }]) {
    assert.equal((await alice.put('/api/me/tailor', bad)).status, 400, JSON.stringify(bad));
  }

  // Sonnet, high effort, short + confident letter with the user's own instructions
  r = await alice.put('/api/me/tailor', { model: 'claude-sonnet-5-5', effort: 'high', length: 'short', tone: 'confident', instructions: 'Mention I can start in two weeks.', autoTailor: false });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.modelLabel, 'Claude Sonnet 5.5');
  assert.equal(r.json.settings.autoTailor, false);
  assert.equal(r.json.settings.mode, 'auto', 'fields left out are kept');
  const add = await alice.post(`/api/profiles/${profileId}/jobs`, { title: 'Data Engineer', company: 'Pine', url: 'https://jobs.lever.co/pine/1', description: INDEED });
  assert.equal(add.status, 201, add.body);
  const id = add.json.match.id;
  r = await alice.post(`/api/matches/${id}/tailor`, {});
  assert.equal(r.status, 200, r.body);
  let sent = JSON.parse(claudeCalls().at(-1).body);
  assert.equal(sent.model, 'claude-sonnet-5-5');
  assert.equal(sent.output_config.effort, 'high');
  assert.equal(sent.fallbacks, 'default');
  assert.match(sent.system, /130-180 words, confident and direct in tone/);
  assert.match(sent.system, /Mention I can start in two weeks\./);
  r = await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: LINKEDIN });
  assert.equal(JSON.parse(claudeCalls().at(-1).body).output_config.effort, 'low', 'reading fields stays cheap on a preset model');

  // Haiku: no server-side fallback (not offered for it)
  await alice.put('/api/me/tailor', { model: 'claude-haiku-5-5', effort: 'auto' });
  await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: LINKEDIN });
  const haiku = claudeCalls().at(-1);
  sent = JSON.parse(haiku.body);
  assert.equal(sent.model, 'claude-haiku-5-5');
  assert.equal(sent.fallbacks, undefined);
  assert.equal(haiku.headers['anthropic-beta'], undefined);

  // a custom model ID: sent as typed, no effort (unless chosen) and no fallbacks
  r = await alice.put('/api/me/tailor', { model: 'claude-future-9' });
  assert.equal(r.json.modelLabel, 'claude-future-9');
  await alice.post(`/api/matches/${id}/tailor`, {});
  sent = JSON.parse(claudeCalls().at(-1).body);
  assert.equal(sent.model, 'claude-future-9');
  assert.equal(sent.output_config.effort, undefined);
  assert.equal(sent.fallbacks, undefined);
  assert.equal((await alice.post('/api/me/tailor/test', {})).status, 200);

  // a model that doesn't exist: the check says so; Automatic falls back to the rules, Claude only refuses
  await alice.put('/api/me/tailor', { model: 'claude-missing-1' });
  r = await alice.post('/api/me/tailor/test', {});
  assert.equal(r.status, 400);
  assert.match(r.json.error, /can't use the model "claude-missing-1"/);
  r = await alice.post(`/api/matches/${id}/tailor`, {});
  assert.equal(r.status, 200);
  assert.equal(r.json.match.tailored.engine, 'rules');
  assert.match(r.json.note, /doesn't know the model/);
  await alice.put('/api/me/tailor', { mode: 'claude' });
  r = await alice.post(`/api/matches/${id}/tailor`, {});
  assert.equal(r.status, 400);
  assert.match(r.json.error, /doesn't know the model/);

  // Built-in rules only: never calls Claude, even with a key
  await alice.put('/api/me/tailor', { mode: 'rules', model: '' });
  assert.deepEqual(await status(alice), { engine: 'rules', own: false });
  const n = claudeCalls().length;
  r = await alice.post(`/api/matches/${id}/tailor`, {});
  assert.equal(r.json.match.tailored.engine, 'rules');
  assert.equal(claudeCalls().length, n);

  // Claude only without a key: refuses and says why
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'claude' });
  assert.equal((await status(alice)).engine, 'none');
  r = await alice.post(`/api/profiles/${profileId}/jobs/parse`, { text: LINKEDIN });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /No Claude API key/);

  // the service's key, and turning it off
  process.env.ANTHROPIC_API_KEY = 'sk-ant-server-key-0000000000';
  try {
    assert.deepEqual(await status(alice), { engine: 'ai', own: false });
    await alice.put('/api/me/tailor', { serverKey: false, mode: 'auto' });
    r = await alice.get('/api/me/tailor');
    assert.equal(r.json.engine, 'rules');
    assert.match(r.json.why, /turned off the service's Claude key/);
  } finally { delete process.env.ANTHROPIC_API_KEY; }
  // Bob's settings are his own
  assert.equal((await bob.get('/api/me/tailor')).json.settings.mode, 'auto');
});

// ---------------------------------------------------------------- tailored resume and auto bid
const RESUME = `Alice Example
Austin, TX · alice.candidate@example.com · 555-0100

Summary
Backend engineer who moved a billing system to Azure.

Skills
C#, .NET, ASP.NET Core, Azure, SQL, React

Experience
Senior Software Engineer, Birch Payments (2021 – present)
• Built ASP.NET Core APIs used by 40 teams
• Moved the billing services to Azure App Service

Education
B.S. Computer Science, Texas State University, 2018`;

test('resume files: PDF, Word and text', async () => {
  const { resumePdf, resumeDocx, resumePlainText } = await import('../src/resume-doc.js');
  const doc = {
    name: 'Alice Example', headline: 'Backend engineer · C#', contact: ['Austin, TX', 'a@example.com'], summary: 'Six years of C# — “quoted” (parens) & more.',
    skills: [{ group: 'Languages', items: ['C#', '.NET'] }],
    experience: [{ title: 'Engineer', company: 'Birch', location: 'Austin, TX', dates: '2021 – present', bullets: ['A long bullet '.repeat(30)] }],
    education: [{ degree: 'B.S.', school: 'Texas State', dates: '2018', details: '' }], extra: [{ heading: 'Certifications', items: ['Azure Developer'] }],
  };
  const pdf = resumePdf(doc);
  const s = pdf.toString('latin1');
  assert.ok(s.startsWith('%PDF-1.4'));
  assert.ok(s.trimEnd().endsWith('%%EOF'));
  const xref = Number(s.match(/startxref\n(\d+)/)[1]);
  assert.equal(s.slice(xref, xref + 4), 'xref', 'startxref points at the xref table');
  for (const m of s.matchAll(/(\d{10}) 00000 n /g)) assert.match(s.slice(Number(m[1]), Number(m[1]) + 12), /^\d+ 0 obj/);
  assert.match(s, /\(Alice Example\) Tj/);
  assert.match(s, /\\\(parens\\\)/, 'parentheses escaped');
  assert.ok(s.includes('\x93quoted\x94'), 'curly quotes in WinAnsi');

  const docx = resumeDocx(doc);
  assert.equal(docx.readUInt32LE(0), 0x04034b50, 'zip');
  assert.equal(docx.readUInt32LE(docx.length - 22), 0x06054b50, 'zip end record');
  const x = docx.toString('utf8');
  assert.match(x, /word\/document\.xml/);
  assert.match(x, /<w:t xml:space="preserve">Alice Example<\/w:t>/);
  assert.match(x, /&amp; more/);

  const txt = resumePlainText(doc);
  assert.match(txt, /^ALICE EXAMPLE\n/);
  assert.match(txt, /EXPERIENCE\nBirch \| Austin, TX\nEngineer \| 2021 – present\n• A long bullet/, 'company line, then role and dates');
  assert.match(s, /\(Birch\) Tj/);
  assert.match(x, /<w:b\/><w:color w:val="111827"\/><w:sz w:val="22"\/><\/w:rPr><w:t xml:space="preserve">Birch<\/w:t>/, 'the company in bold');
  assert.match(x, /<w:b\/><w:color w:val="1F2937"\/><w:sz w:val="21"\/><\/w:rPr><w:t xml:space="preserve">Engineer<\/w:t>/, 'the role in bold');
});

test('Tailor the resume: rules and Claude, file downloads, auto bid', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'With resume', skills: 'react, node', resumeText: RESUME, auto: { tailor: 'all', tailorMax: 2 } });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  assert.deepEqual([r0.json.profile.auto.tailor, r0.json.profile.auto.tailorMax], ['all', 2]);
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'auto', model: '', serverKey: true, resume: true });

  // rules: the job's skills first, the rest as written
  let r = await alice.post(`/api/profiles/${pid}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Freight', url: 'https://www.indeed.com/viewjob?jk=res1', description: INDEED, tailor: true });
  assert.equal(r.status, 201, r.body);
  let m = r.json.match;
  assert.equal(m.resume.engine, 'rules');
  // laid out like an engineer's resume: skills grouped, each job read from the resume, education
  const groups = Object.fromEntries(m.resume.doc.skills.map((g) => [g.group, g.items]));
  assert.equal(m.resume.doc.skills[0].group, 'Languages');
  assert.equal(groups['Cloud & DevOps']?.[0], 'Azure', JSON.stringify(groups));
  assert.ok(groups.Backend.includes('.NET'), JSON.stringify(groups));
  assert.deepEqual(m.resume.doc.experience.map((e) => [e.title, e.company, e.dates]), [['Senior Software Engineer', 'Birch Payments', '2021 – Present']]);
  assert.equal(m.resume.doc.experience[0].bullets.length, 2);
  assert.deepEqual(m.resume.doc.education, [{ degree: 'B.S. Computer Science', school: 'Texas State University', dates: '2018', details: '' }]);
  assert.ok(!m.resume.doc.extra.some((x) => x.heading === 'Experience'), 'not kept as raw text');
  assert.match(m.resume.text, /^ALICE EXAMPLE/);

  // without the resume
  r = await alice.post(`/api/matches/${m.id}/tailor`, { resume: false });
  assert.equal(r.json.match.resume.engine, 'rules', 'an earlier resume is kept');

  // Claude: letter and resume in two calls
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  const n = claudeCalls().length;
  r = await alice.post(`/api/matches/${m.id}/tailor`, { resume: true });
  assert.equal(r.status, 200, r.body);
  m = r.json.match;
  assert.equal(claudeCalls().length, n + 2);
  assert.equal(m.resume.engine, 'ai');
  assert.equal(m.resume.doc.name, 'Alice Example', 'the name comes from the profile');
  assert.equal(m.resume.doc.experience.length, 2);
  // the job asks for 1 skill the resume doesn't show (SQL Server): added to the resume's skills, said in the changes
  assert.deepEqual(m.resume.changes.slice(0, 2), ['Put Azure and ASP.NET Core first', 'Led with the Azure migration bullet']);
  assert.deepEqual(m.resume.added, ['SQL Server']);
  assert.ok(m.resume.doc.skills.some((g) => /database/i.test(g.group) && g.items.includes('SQL Server')), JSON.stringify(m.resume.doc.skills));
  assert.ok(m.resume.changes.some((c) => /Added SQL Server to the skills/.test(c)), JSON.stringify(m.resume.changes));
  // ATS: React is on the profile and the job asks for it, but the AI's resume left it out -> put back, said why
  assert.ok(m.resume.changes.some((c) => /Added React to the skills: on your profile.*ATS keywords/.test(c)), JSON.stringify(m.resume.changes));
  assert.ok(!m.resume.added.includes('React'), 'not counted as a skill they lack');
  assert.match(m.resume.text, /SQL Server/);
  const resumeCall = claudeCalls().slice(-2).map((c) => JSON.parse(c.body)).find((b) => b.output_config.format.schema.properties.experience);
  assert.match(resumeCall.system, /Never add employers/);
  assert.match(resumeCall.messages[0].content, /Birch Payments/, 'the resume text is sent');

  // downloads
  r = await alice.get(`/api/matches/${m.id}/resume.pdf`);
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'application/pdf');
  assert.match(r.headers['content-disposition'], /filename="Alice-Example-Resume-Cobalt-Freight\.pdf"/);
  assert.ok(r.body.startsWith('%PDF'));
  r = await alice.get(`/api/matches/${m.id}/resume.docx`);
  assert.match(r.headers['content-type'], /wordprocessingml/);
  // the resume uploaded to the profile gives its name to the tailored files (unsafe characters dropped)
  r = await alice.put(`/api/profiles/${pid}`, { resumeFileName: 'Alice "Example" Resume 2026.pdf' });
  assert.equal(r.status, 200, r.body);
  assert.match((await alice.get(`/api/matches/${m.id}/resume.pdf`)).headers['content-disposition'], /filename="Alice Example Resume 2026\.pdf"$/);
  assert.match((await alice.get(`/api/matches/${m.id}/resume.docx`)).headers['content-disposition'], /filename="Alice Example Resume 2026\.docx"$/);
  r = await alice.put(`/api/profiles/${pid}`, { label: 'Renamed' });
  assert.equal(r.json.profile.resumeFileName, 'Alice Example Resume 2026', 'kept when the editor leaves it out');
  r = await alice.get(`/api/matches/${m.id}/resume.txt`);
  assert.match(r.body, /Birch Payments/);
  assert.equal((await bob.get(`/api/matches/${m.id}/resume.pdf`)).status, 404);
  const plain = await alice.post(`/api/profiles/${pid}/jobs`, { title: 'QA Engineer', url: 'https://x.example/qa', description: '' });
  assert.equal((await alice.get(`/api/matches/${plain.json.match.id}/resume.pdf`)).status, 404, 'not tailored yet');
  // the cover letter as files to attach, named after the resume ("… Resume 2026" -> "… Cover Letter 2026")
  r = await alice.get(`/api/matches/${m.id}/cover-letter.pdf`);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.headers['content-type'], 'application/pdf');
  assert.match(r.headers['content-disposition'], /filename="Alice Example Cover Letter 2026\.pdf"$/);
  assert.ok(r.body.startsWith('%PDF') && r.body.includes('Cover Letter'));
  assert.match((await alice.get(`/api/matches/${m.id}/cover-letter.docx`)).headers['content-type'], /wordprocessingml/);
  const letterTxt = (await alice.get(`/api/matches/${m.id}/cover-letter.txt`)).body;
  assert.ok(letterTxt.trim().length > 50 && !/Alice Example\n.*@example\.com/.test(letterTxt.split('\n\n')[0]), 'the text file is the letter only');
  assert.equal((await bob.get(`/api/matches/${m.id}/cover-letter.pdf`)).status, 404);
  assert.equal((await alice.get(`/api/matches/${plain.json.match.id}/cover-letter.pdf`)).status, 200, 'not tailored: the profile\'s letter');

  // auto bid: "Search now" marks the best 2 new matches; the scheduler tailors them
  r = await alice.post(`/api/profiles/${pid}/run`, {});
  assert.equal(r.status, 200, r.body);
  let q = (await alice.get(`/api/profiles/${pid}/matches?status=new&limit=500`)).json.matches;
  const pending = q.filter((x) => x.tailorPending);
  assert.equal(pending.length, 2);
  assert.ok(pending.every((x) => x.tailorPending === 'all' && x.foundBy === 'manual'));
  const { tailorPendingMatches } = await import('../src/tailor.js');
  assert.equal(await tailorPendingMatches({ deadline: Date.now() + 30_000 }), 0, 'no time left: starts none');
  await tailorPendingMatches();
  q = (await alice.get(`/api/profiles/${pid}/matches?status=new&limit=500`)).json.matches;
  assert.equal(q.filter((x) => x.tailorPending).length, 0);
  const done = q.filter((x) => pending.some((p) => p.id === x.id));
  for (const x of done) assert.ok(x.resume?.engine === 'ai' || x.tailorError, `${x.job.title}: ${x.tailorError}`);
  assert.ok(done.some((x) => x.resume && x.tailored), 'at least one auto-tailored job');
  assert.equal(q.filter((x) => x.resume && !pending.some((p) => p.id === x.id) && x.foundBy === 'manual').length, 0, 'only the best 2');
});

test('other AI services: Groq, Gemini, OpenRouter (live model lists, keys, JSON from any model)', async () => {
  const chat = (host) => mockCalls.filter((c) => c.host === host && c.url.endsWith('/chat/completions'));
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'AI services', resumeText: RESUME });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  let r = await alice.put('/api/me/tailor', { mode: 'auto', provider: '', model: '', serverKey: true, resume: true });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.providers.map((p) => p.id), ['anthropic', 'gemini', 'groq', 'openrouter', 'apikeyfan', 'openai', 'xai', 'mistral', 'deepseek']);
  assert.equal(r.json.provider, 'anthropic', 'Claude by default');
  assert.equal((await alice.put('/api/me/tailor', { provider: 'skynet' })).status, 400);
  assert.equal((await alice.get('/api/me/tailor/models?provider=skynet')).status, 400);

  // Groq: no key yet -> the rules; its model list needs the key
  r = await alice.put('/api/me/tailor', { provider: 'groq' });
  assert.equal(r.json.engine, 'rules');
  assert.match(r.json.why, /No Groq API key/);
  assert.equal((await alice.get('/api/me/tailor/models?provider=groq')).status, 400);
  r = await alice.put('/api/me/keys', { groq: { key: 'gsk_alicetestkey0123456789' } });
  assert.equal(r.json.keys.groq.group, 'tailor');
  r = await alice.get('/api/me/tailor/models?provider=groq');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.models.map((m) => m.id), ['openai/gpt-oss-mock'], 'speech models left out');
  assert.equal(r.json.models[0].suggested, true);
  r = await alice.get('/api/me/tailor');
  assert.match(r.json.why, /Pick a Groq model/);
  r = await alice.put('/api/me/tailor', { model: 'openai/gpt-oss-mock' });
  assert.deepEqual([r.json.engine, r.json.who, r.json.own], ['ai', 'Groq', true]);
  r = await alice.post('/api/me/tailor/test', {});
  assert.equal(r.status, 200, r.body);
  assert.match(r.json.note, /Groq works/);

  // the answer comes after <think> in a ``` fence: still read
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LINKEDIN });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.engine, r.json.provider, r.json.fields.title], ['ai', 'groq', 'Senior .NET Developer']);
  let call = chat('api.groq.com').at(-1);
  assert.equal(call.headers.authorization, 'Bearer gsk_alicetestkey0123456789');
  let sent = JSON.parse(call.body);
  assert.deepEqual([sent.model, sent.response_format.type, sent.max_tokens], ['openai/gpt-oss-mock', 'json_object', 4096]);
  assert.match(sent.messages[0].content, /JSON schema/);
  assert.equal(sent.output_config, undefined, 'no Claude-only fields');

  // tailor letter + resume: one after the other on Groq (tight free limits)
  const add = await alice.post(`/api/profiles/${pid}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Freight', url: 'https://boards.greenhouse.io/cobalt/jobs/77', description: INDEED });
  assert.equal(add.status, 201, add.body);
  const n = chat('api.groq.com').length;
  r = await alice.post(`/api/matches/${add.json.match.id}/tailor`, { resume: true });
  assert.equal(r.status, 200, r.body);
  const m = r.json.match;
  assert.deepEqual([m.tailored.engine, m.tailored.provider, m.resume.engine, m.resume.provider], ['ai', 'groq', 'ai', 'groq']);
  assert.match(m.packet.coverLetter, /tailored by the mock/);
  const two = chat('api.groq.com').slice(n).map((c) => JSON.parse(c.body).messages[0].content);
  assert.equal(two.length, 2);
  assert.ok(/"coverLetter"/.test(two[0]) && /"experience"/.test(two[1]), 'letter first, then the resume');
  r = await alice.get('/api/me/keys');
  assert.deepEqual([r.json.keys.groq.usage.quota.remaining, r.json.keys.groq.usage.quota.period], [996, 'day'], 'requests left today, from the headers');

  // Gemini: switching service clears the model; strict json_schema; a model without response_format is asked again
  await alice.put('/api/me/keys', { gemini: { key: 'AIzaAliceTestKey0123456789' } });
  r = await alice.put('/api/me/tailor', { provider: 'gemini' });
  assert.equal(r.json.settings.model, '');
  r = await alice.get('/api/me/tailor/models');
  assert.deepEqual(r.json.models.map((m) => m.id), ['gemini-mock-flash', 'gemini-mock-pro'], '"models/" dropped, Flash first, no embeddings');
  await alice.put('/api/me/tailor', { model: 'gemini-mock-flash' });
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LABELED });
  assert.equal(r.json.provider, 'gemini');
  call = chat('generativelanguage.googleapis.com').at(-1);
  assert.match(call.url, /\/v1beta\/openai\/chat\/completions$/);
  sent = JSON.parse(call.body);
  assert.deepEqual([sent.response_format.type, sent.response_format.json_schema.strict], ['json_schema', true]);
  await alice.put('/api/me/tailor', { model: 'gemini-noformat-1' });
  const g = chat('generativelanguage.googleapis.com').length;
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LABELED });
  assert.equal(r.json.engine, 'ai', r.body);
  const retry = chat('generativelanguage.googleapis.com').slice(g).map((c) => JSON.parse(c.body));
  assert.equal(retry.length, 2);
  assert.ok(!retry[1].response_format && /JSON schema/.test(retry[1].messages[0].content), 'asked again with the schema in the prompt');

  // free limit reached: auto mode falls back to the rules, "AI only" says why ('claude' is the old name of 'ai')
  await alice.put('/api/me/tailor', { model: 'gemini-limited' });
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LABELED });
  assert.equal(r.json.engine, 'rules');
  assert.match(r.json.note, /Gemini limit reached.*in 30 s/);
  r = await alice.put('/api/me/tailor', { mode: 'claude' });
  assert.equal(r.json.settings.mode, 'ai');
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LABELED });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /limit reached/);

  // OpenRouter: its model list is public, free models first; the key check says what's left today
  r = await alice.put('/api/me/tailor', { mode: 'auto', provider: 'openrouter' });
  r = await alice.get('/api/me/tailor/models');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.models.map((m) => [m.id, m.free]), [['meta-llama/llama-mock:free', true], ['openai/gpt-mock', false], ['x-ai/grok-mock', false]]);
  await alice.put('/api/me/keys', { openrouter: { key: 'sk-or-v1-alicetestkey0123456789' } });
  r = await alice.post('/api/me/keys/test', { service: 'openrouter' });
  assert.match(r.json.note, /47 free-model requests left today/);
  await alice.put('/api/me/tailor', { model: 'meta-llama/llama-mock:free' });
  r = await alice.post('/api/me/tailor/test', {});
  assert.match(r.json.note, /available \(free\)/);
  assert.equal((await alice.put('/api/me/tailor', { model: 'nope/not-listed' })).status, 200);
  assert.equal((await alice.post('/api/me/tailor/test', {})).status, 400, 'a model OpenRouter does not list');

  // APIKey.fan: one key for many vendors' models; listed with the job-search keys too
  r = await alice.put('/api/me/keys', { apikeyfan: { key: 'sk-alice-apikeyfan-0123456789' } });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.keys.apikeyfan.group, r.json.keys.apikeyfan.listed, r.json.keys.apikeyfan.url], ['tailor', true, 'https://apikey.fan/keys']);
  r = await alice.put('/api/me/tailor', { provider: 'apikeyfan' });
  assert.match(r.json.why, /Pick a APIKey\.fan model/);
  r = await alice.get('/api/me/tailor/models');
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.models.map((m) => [m.id, m.suggested]), [['claude-sonnet-mock', true], ['gpt-mock-sol', true]], 'no embeddings; suggested first');
  r = await alice.put('/api/me/tailor', { model: 'claude-sonnet-mock' });
  assert.deepEqual([r.json.engine, r.json.who, r.json.own], ['ai', 'APIKey.fan', true]);
  assert.match((await alice.post('/api/me/tailor/test', {})).json.note, /APIKey\.fan works/);
  r = await alice.post(`/api/profiles/${pid}/jobs/parse`, { text: LABELED });
  assert.deepEqual([r.json.engine, r.json.provider], ['ai', 'apikeyfan'], r.body);
  call = chat('api.apikey.fan').at(-1);
  assert.equal(call.url, 'https://api.apikey.fan/v1/chat/completions');
  assert.equal(call.headers.authorization, 'Bearer sk-alice-apikeyfan-0123456789');
  assert.deepEqual([JSON.parse(call.body).model, JSON.parse(call.body).response_format.type], ['claude-sonnet-mock', 'json_schema']);
  await alice.put('/api/me/keys', { apikeyfan: { key: '' } });

  // back to Claude: the model goes back to Claude's default
  r = await alice.put('/api/me/tailor', { provider: 'anthropic' });
  assert.deepEqual([r.json.provider, r.json.model], ['anthropic', 'claude-opus-5-5']);
});

test('full job descriptions: kept from the listing, read from company boards, never from LinkedIn; resume instructions', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Descriptions', skills: 'react, node', resumeText: RESUME });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  const add = async (title, url) => (await alice.post(`/api/profiles/${pid}/jobs`, { title, url, company: 'X', description: '' })).json.match;

  // a board job found elsewhere (only a snippet): read from Greenhouse's API, then used by ✨ Tailor
  const gh = await add('Senior Node.js Engineer', 'https://boards.greenhouse.io/orbit/jobs/5551240?gh_src=google');
  let r = await alice.post(`/api/matches/${gh.id}/description`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.from, 'board');
  assert.match(r.json.description, /Node\.js and PostgreSQL/);
  assert.match((await alice.get(`/api/profiles/${pid}/matches?limit=50`)).json.matches.find((m) => m.id === gh.id).description, /PostgreSQL/, 'saved on the match');

  // SmartRecruiters: its list has no descriptions, so the single posting is read
  const sr = await add('React Developer', 'https://jobs.smartrecruiters.com/HelioTech/7440001-react-developer');
  r = await alice.post(`/api/matches/${sr.id}/description`, {});
  assert.equal(r.json.from, 'board', r.body);
  assert.match(r.json.description, /solar monitoring[\s\S]*React and TypeScript[\s\S]*3\+ years/);
  assert.equal((await bob.post(`/api/matches/${sr.id}/description`, {})).status, 404);

  // LinkedIn: never read; says to paste it. ✨ Tailor without a description says the same
  const li = await add('Frontend Engineer', 'https://www.linkedin.com/jobs/view/4012345999');
  const before = mockCalls.length;
  r = await alice.post(`/api/matches/${li.id}/description`, {});
  assert.equal(r.json.from, '');
  assert.match(r.json.why, /LinkedIn doesn't allow/);
  assert.ok(mockCalls.slice(before).every((c) => !c.host.includes('linkedin')), 'no request to LinkedIn');
  r = await alice.post(`/api/matches/${li.id}/tailor`, {});
  assert.equal(r.status, 400);
  assert.match(r.json.error, /LinkedIn doesn't allow/);

  // ✨ Tailor loads a board job's description by itself
  const gh2 = await add('Senior Frontend Engineer (React)', 'https://job-boards.greenhouse.io/acmecloud/jobs/9001');
  await alice.put('/api/me/tailor', { mode: 'rules' });
  r = await alice.post(`/api/matches/${gh2.id}/tailor`, {});
  assert.equal(r.status, 200, r.body);
  assert.match(r.json.match.description, /base pay range is \$150,000/);

  // resume instructions: saved (capped), sent with every resume call, never with the letter
  r = await alice.put('/api/me/tailor', { resumeInstructions: 'x'.repeat(12000) });
  assert.equal(r.json.settings.resumeInstructions.length, 10000);
  r = await alice.put('/api/me/tailor', { mode: 'auto', provider: 'anthropic', model: '', resumeInstructions: 'One page only. Put Azure first.' });
  assert.equal(r.json.settings.resumeInstructions, 'One page only. Put Azure first.');
  r = await alice.post(`/api/matches/${gh2.id}/tailor`, { resume: true });
  assert.match(r.json.note, /resume instructions need an AI service/, 'no key yet: the rules can\'t follow them');
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  const n = claudeCalls().length;
  r = await alice.post(`/api/matches/${gh2.id}/tailor`, { description: INDEED, resume: true });
  assert.equal(r.status, 200, r.body);
  const sent = claudeCalls().slice(n).map((c) => JSON.parse(c.body));
  assert.equal(sent.length, 2);
  const resumeCall = sent.find((b) => b.output_config.format.schema.properties.experience);
  const letterCall = sent.find((b) => b.output_config.format.schema.properties.coverLetter);
  assert.match(resumeCall.system, /<resume_instructions>\nOne page only\. Put Azure first\.\n<\/resume_instructions>/);
  assert.doesNotMatch(letterCall.system, /One page only/);
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { resumeInstructions: '' });

  // the queue keeps a listing's full text (the best matches of a run), not just the 400-character snippet
  const { queueJobs } = await import('../src/autopilot.js');
  const { getDb } = await import('../src/store.js');
  const long = `We build freight software. ${'Node.js services and React dashboards. '.repeat(30)}`;
  const { added } = queueJobs(getDb().profiles.get(pid), [
    { source: 'serpapi', id: 'serpapi:1', title: 'Node.js Engineer', company: 'Long Co', url: 'https://www.indeed.com/viewjob?jk=long1', description: long, tags: [] },
    { source: 'remotive', id: 'rm:1', title: 'React Engineer', company: 'Short Co', url: 'https://remotive.com/j/2', description: 'React.', tags: [] },
  ], { reason: 'manual' });
  assert.equal(added.length, 2);
  assert.ok(added[0].description.length > 1000 && added[0].job.snippet.length === 400);
  assert.equal(added[1].description, undefined, 'a snippet-only listing keeps just the snippet');
});

test('⚡ Auto apply: prepare one job at a time (description, letter, resume, check); never submits', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Auto apply', skills: 'react, node', resumeText: RESUME, yearsExperience: 3 });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'auto', provider: 'anthropic', model: '' });
  const add = async (title, url, description = '') => (await alice.post(`/api/profiles/${pid}/jobs`, { title, url, company: 'X', workType: 'remote', description })).json.match;

  // a board job: description read from the board, letter + resume, check stored on the match
  const gh = await add('Senior Frontend Engineer (React)', 'https://job-boards.greenhouse.io/acmecloud/jobs/9001');
  const before = mockCalls.length;
  let r = await alice.post(`/api/matches/${gh.id}/prepare`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.tailored, true);
  assert.ok(r.json.match.tailored && r.json.match.resume, 'letter and resume');
  assert.equal(r.json.match.status, 'new', 'nothing is marked applied');
  assert.ok(['ready', 'review', 'blocked'].includes(r.json.check.level));
  assert.match(r.json.check.how, /Greenhouse/);
  assert.deepEqual(r.json.match.check.level, r.json.check.level);
  assert.ok(mockCalls.slice(before).every((c) => c.method === 'GET' || c.host.includes('anthropic')), 'no form is ever posted to a job site');

  // prepared already: a second run only re-checks (no tailoring)
  r = await alice.post(`/api/matches/${gh.id}/prepare`, {});
  assert.equal(r.json.tailored, false);

  // restrictions from a pasted description
  const desc = `Platform Engineer\nWe need 8+ years of experience with Kubernetes. Active secret clearance required.
We are unable to provide visa sponsorship. ${'Our team builds React and Node.js services. '.repeat(5)}`;
  const k8 = await add('Platform Engineer', 'https://example.com/jobs/platform', desc);
  r = await alice.post(`/api/matches/${k8.id}/prepare`, { resume: false });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.check.level, 'review');
  const ks = r.json.check.warnings.map((w) => w.kind);
  for (const kind of ['clearance', 'sponsorship', 'years']) assert.ok(ks.includes(kind), kind);
  assert.equal(r.json.match.resume, undefined, 'resume: false');

  // Check first → confirm reasons: the same reasons on many jobs in one request; a job is ready once all are confirmed
  r = await alice.post(`/api/profiles/${pid}/confirm`, { items: [{ id: k8.id, kinds: ['sponsorship', 'clearance'] }, { id: 'nope', kinds: ['travel'] }] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.matches.length, r.json.ready, r.json.matches[0].check.level], [1, 0, 'review'], 'years still to confirm');
  assert.deepEqual(r.json.matches[0].check.warnings.filter((w) => w.confirmed).map((w) => w.kind).sort(), ['clearance', 'sponsorship']);
  r = await alice.patch(`/api/matches/${k8.id}`, { confirm: ['years'] });
  assert.equal(r.json.match.check.level, 'ready', 'all reasons confirmed: Ready to apply');
  r = await alice.post(`/api/matches/${k8.id}/prepare`, { resume: false });
  assert.equal(r.json.check.level, 'ready', 'checked again: the confirmations hold');
  r = await alice.patch(`/api/matches/${k8.id}`, { unconfirm: ['years'] });
  assert.deepEqual([r.json.match.check.level, Object.keys(r.json.match.confirmed).sort()], ['review', ['clearance', 'sponsorship']]);
  assert.equal((await bob.post(`/api/profiles/${pid}/confirm`, { items: [{ id: k8.id, kinds: ['years'] }] })).status, 404);

  // skip jobs with an alert, many in one request (one, the ticked ones, or every job with the same alert); undo puts
  // back the status they had
  r = await alice.post(`/api/profiles/${pid}/skip`, { ids: [k8.id, gh.id, k8.id, 'nope'] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.ids, [k8.id, gh.id], 'deduped; unknown ids left out');
  let mine = (await alice.get(`/api/profiles/${pid}/matches?status=skipped`)).json.matches.map((x) => x.id).sort();
  assert.deepEqual(mine, [k8.id, gh.id].sort());
  assert.deepEqual((await alice.post(`/api/profiles/${pid}/skip`, { ids: [k8.id] })).json.ids, [], 'skipped already');
  assert.equal((await bob.post(`/api/profiles/${pid}/skip`, { ids: [k8.id] })).status, 404, "not bob's profile");
  assert.equal((await alice.post(`/api/profiles/${pid}/skip`, { ids: 'x' })).status, 400);
  r = await alice.post(`/api/profiles/${pid}/skip`, { ids: [k8.id, gh.id], undo: true });
  assert.deepEqual(r.json.ids, [k8.id, gh.id]);
  const back = Object.fromEntries((await alice.get(`/api/profiles/${pid}/matches?limit=1000`)).json.matches.map((x) => [x.id, x.status]));
  assert.deepEqual([back[k8.id], back[gh.id]], ['new', 'new'], 'each back to the status it had');
  await alice.patch(`/api/matches/${gh.id}`, { status: 'new' });

  // 🤖 a job-board link (Himalayas): the same job found on the company's own Greenhouse board -> a form to submit
  const hi = (await alice.post(`/api/profiles/${pid}/jobs`, { title: 'Senior Frontend Engineer, React', company: 'Acme Cloud, Inc.', url: 'https://himalayas.app/companies/acme-cloud/jobs/senior-frontend-engineer', workType: 'remote', description: desc })).json.match;
  const calls0 = mockCalls.length;
  r = await alice.post(`/api/matches/${hi.id}/form`, {});
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.found, r.json.url, r.json.match.job.companyUrl], [true, 'https://job-boards.greenhouse.io/acmecloud/jobs/9001', 'https://job-boards.greenhouse.io/acmecloud/jobs/9001']);
  assert.ok(mockCalls.slice(calls0).every((c) => !c.host.includes('himalayas')), 'the job board page is never read');
  // a company with no board we know: remembered, not looked up again for a week
  const nobody = (await alice.post(`/api/profiles/${pid}/jobs`, { title: 'C# Engineer', company: 'Zzyzx Unknown Labs', url: 'https://himalayas.app/companies/zzyzx/jobs/c-engineer', workType: 'remote' })).json.match;
  r = await alice.post(`/api/matches/${nobody.id}/form`, {});
  assert.deepEqual([r.json.found, r.json.match.formLookup.found], [false, false]);
  const calls1 = mockCalls.length;
  r = await alice.post(`/api/matches/${nobody.id}/form`, {});
  assert.deepEqual([r.json.found, r.json.cached, mockCalls.length], [false, true, calls1]);
  assert.equal((await bob.post(`/api/matches/${hi.id}/form`, {})).status, 404);

  // LinkedIn with only a snippet: needs you (paste the description)
  const li = await add('React Developer', 'https://www.linkedin.com/jobs/view/4099', '');
  r = await alice.post(`/api/matches/${li.id}/prepare`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.check.level, 'blocked');
  assert.equal(r.json.check.blockers[0].kind, 'description');
  assert.match(r.json.check.how, /LinkedIn/);
  assert.equal((await bob.post(`/api/matches/${li.id}/prepare`, {})).status, 404);
});

test('✍ Greenhouse form questions: answered before applying, the rest asked once and remembered', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Form questions', skills: 'react, node', resumeText: RESUME, yearsExperience: 6,
    answers: { workAuthorization: 'US citizen', needsSponsorship: 'No' } });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  await alice.put('/api/me/tailor', { mode: 'rules' });
  const desc = `Senior Frontend Engineer\n${'We build React and TypeScript apps with a Node.js API. '.repeat(8)}`;
  const add = async (url) => (await alice.post(`/api/profiles/${pid}/jobs`, { title: 'Senior Frontend Engineer (React)', company: 'Acme Cloud', url, workType: 'remote', description: desc })).json.match;
  const job = await add('https://job-boards.greenhouse.io/acmecloud/jobs/9001');
  const calls0 = mockCalls.length;
  let r = await alice.post(`/api/matches/${job.id}/prepare`, {});
  assert.equal(r.status, 200, r.body);
  assert.ok(mockCalls.slice(calls0).some((c) => c.url === 'https://boards-api.greenhouse.io/v1/boards/acmecloud/jobs/9001?questions=true'), 'the form\'s questions: public API');
  const gaps = r.json.match.formGaps;
  // filled by the rules: names, files, worked here before (No), employer (resume), export rule (US citizen), work
  // authorization, sponsorship, location; left: the office hub (nobody knows it) and the privacy box (not allowed)
  assert.deepEqual(gaps.map((g) => [g.label, g.why]), [['Personal Information Policy', 'consent'], ['Which of our office hubs would you report to?', 'open']]);
  const w = r.json.check.warnings.find((x) => x.kind === 'questions');
  assert.ok(w && /office hubs/.test(w.text) && /privacy-notice box/.test(w.text), w?.text);
  assert.equal(r.json.check.level, 'review');
  assert.equal(r.json.match.formQuestions.list.length, 16);

  // ✍ answered once: a saved answer; the job is checked again
  r = await alice.post(`/api/matches/${job.id}/answers`, { answers: [{ label: 'Which of our office hubs would you report to?', value: 'Austin hub', kind: 'select' }, { label: 'Made up question', value: 'x' }] });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.saved, 1, 'only the form\'s open questions are saved');
  const mine = r.json.matches.find((x) => x.id === job.id);
  assert.deepEqual(mine.formGaps.map((g) => g.why), ['consent']);
  const prof = (await alice.get('/api/profiles')).json.profiles.find((p) => p.id === pid);
  assert.ok(prof.learnedAnswers.some((a) => a.value === 'Austin hub' && a.q === 'which of our office hubs would you report to'));
  assert.equal((await alice.post(`/api/matches/${job.id}/answers`, { answers: [] })).status, 400);
  assert.equal((await bob.post(`/api/matches/${job.id}/answers`, { answers: [{ label: 'x', value: 'y' }] })).status, 404);

  // the privacy box: ticked for the person only when the profile allows it
  r = await alice.put(`/api/profiles/${pid}`, { ...prof, answers: { ...prof.answers, acknowledgePolicies: 'Yes' } });
  assert.equal(r.status, 200, r.body);
  const calls1 = mockCalls.length;
  r = await alice.post(`/api/matches/${job.id}/prepare`, {});
  assert.deepEqual(r.json.match.formGaps, []);
  assert.equal(r.json.check.warnings.find((x) => x.kind === 'questions'), undefined);
  assert.ok(!mockCalls.slice(calls1).some((c) => c.host === 'boards-api.greenhouse.io' && c.url.includes('questions')), 'questions read once a week');

  // the autofill data: the new answers, and the answers worked out for this form
  const { token } = (await alice.post('/api/me/token', {})).json;
  const a = (await alice.get(`/api/me/autofill?url=${encodeURIComponent('https://job-boards.greenhouse.io/acmecloud/jobs/9001')}&match=${job.id}`, { headers: { Authorization: `Bearer ${token}` }, cookies: false })).json;
  assert.equal(a.match.id, job.id);
  assert.deepEqual([a.fields.formerEmployee, a.fields.usPerson, a.fields.exportAffected, a.fields.country, a.fields.acknowledgePolicies, a.fields.heardFrom],
    ['no', 'yes', 'no', 'United States', 'yes', 'Company website']);
  assert.ok(a.learned.some((x) => x.q === 'which of our office hubs would you report to' && x.value === 'Austin hub'));
  await alice.put('/api/me/tailor', { mode: 'auto' });
});

test('▶ Apply one by one: a LinkedIn job is prepared from a pasted description', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Guided', skills: 'react, node', resumeText: RESUME });
  const pid = r0.json.profile.id;
  await alice.put('/api/me/tailor', { mode: 'rules' });
  const li = (await alice.post(`/api/profiles/${pid}/jobs`, { title: 'React Developer', url: 'https://www.linkedin.com/jobs/view/4123', company: 'Lumen', workType: 'remote', description: '' })).json.match;
  let r = await alice.post(`/api/matches/${li.id}/prepare`, {});
  assert.equal(r.json.check.level, 'blocked');
  assert.deepEqual(r.json.check.blockers.map((b) => b.kind), ['description'], 'no extra "tailoring failed" for a missing description');
  assert.equal(r.json.match.tailorError, null);

  const pasted = `React Developer at Lumen\nRemote (US). ${'We build React and TypeScript apps with a Node.js API. '.repeat(8)}\nWe are unable to sponsor visas.`;
  r = await alice.post(`/api/matches/${li.id}/prepare`, { description: pasted });
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.tailored, true);
  assert.match(r.json.match.description, /unable to sponsor/);
  assert.ok(r.json.match.packet.coverLetter && r.json.match.resume, 'letter and resume');
  assert.equal(r.json.check.level, 'review');
  assert.ok(r.json.check.warnings.some((w) => w.kind === 'sponsorship'), 'unable to sponsor visas');
  assert.equal(r.json.match.status, 'new', 'still yours to apply');
});

test('⚡ Autofill extension: finds the queued job for an application page (API token), with what to fill', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Autofill', skills: 'react, node', resumeText: RESUME,
    links: { linkedin: 'https://linkedin.com/in/alice-example' }, answers: { workAuthorization: 'Yes, US citizen', needsSponsorship: 'No', salaryExpectation: '$140,000' } });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  await alice.put('/api/me/tailor', { mode: 'rules' });
  const add = async (title, url) => (await alice.post(`/api/profiles/${pid}/jobs`, { title, url, company: 'Acme', workType: 'remote', description: INDEED })).json.match;
  const gh = await add('Platform Engineer', 'https://boards.greenhouse.io/acme/jobs/4411223');
  const lv = await add('Backend Engineer', 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666');
  await alice.post(`/api/matches/${gh.id}/prepare`, {});

  // the extension uses an API token (Bearer), never the cookie
  const token = (await alice.post('/api/me/token', {})).json.token;
  const bearer = { headers: { Authorization: `Bearer ${token}` }, cookies: false };
  const look = (u) => alice.get(`/api/me/autofill?url=${encodeURIComponent(u)}`, bearer);

  let r = await look('https://job-boards.greenhouse.io/acme/jobs/4411223?gh_src=abc#app');
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.match.id, gh.id);
  assert.equal(r.json.guess, false);
  assert.equal(r.json.match.hasResume, true);
  assert.match(r.json.match.resumeFile, /^Alice-Example-Resume-Acme\.pdf$/);
  const f = r.json.fields;
  assert.deepEqual([f.firstName, f.lastName, f.email, f.city], ['Alice', 'Example', 'alice.candidate@example.com', 'Austin']);
  assert.deepEqual([f.workAuthorization, f.sponsorship, f.salary], ['yes', 'no', '$140,000']);
  assert.match(f.coverLetter, /Alice Example/);
  assert.equal((await alice.get(`/api/matches/${gh.id}/resume.pdf`, bearer)).headers['content-type'], 'application/pdf', 'the resume downloads with the token');

  // Lever's form is at /apply; Greenhouse embedded on a company site carries the job id as ?token=
  assert.equal((await look('https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666/apply')).json.match.id, lv.id);
  assert.equal((await look('https://boards.greenhouse.io/embed/job_app?for=acme&token=4411223')).json.match.id, gh.id);

  // a different site, nothing opened from the queue: filled from the profile (its resume, saved answers), not a job
  let pg = await alice.get(`/api/me/autofill?url=${encodeURIComponent('https://jobs.lever.co/tidewater/9f9f/apply')}&title=${encodeURIComponent('Tidewater Payments - Node.js Backend Developer')}`, bearer);
  assert.equal(pg.status, 200, pg.body);
  assert.match(pg.json.match.id, /^profile:/);
  assert.deepEqual([pg.json.match.title, pg.json.match.company, pg.json.match.hasLetter], ['Node.js Backend Developer', 'Tidewater Payments', false]);
  assert.ok(pg.json.page.profileId && pg.json.fields.email, JSON.stringify(pg.json.fields));
  // its answers are remembered on that profile, and the questions answered from it
  const pageId = pg.json.match.id;
  r = await alice.post('/api/me/autofill/learn', { matchId: pageId, url: 'https://jobs.lever.co/tidewater/9f9f/apply', company: 'Tidewater Payments', answers: [{ label: 'Why Tidewater Payments?', kind: 'text', value: 'Payments at scale.' }] }, bearer);
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.learned.some((a) => a.q === 'why {company}'), JSON.stringify(r.json.learned));
  r = await alice.post('/api/me/autofill/answer', { matchId: pageId, url: 'https://jobs.lever.co/tidewater/9f9f/apply', questions: [{ id: 'q1', label: 'Tell us about yourself', kind: 'textarea', required: true }] }, bearer);
  assert.equal(r.status, 200, r.body);
  assert.equal((await bob.post('/api/me/autofill/learn', { matchId: pageId, answers: [] })).status, 404, "not bob's profile");
  // with a resume: the profile's own resume as a file
  const withResume = (await alice.post('/api/profiles', { ...PROFILE, label: 'Page resume', resumeText: RESUME })).json.profile;
  assert.equal((await alice.get(`/api/profiles/${withResume.id}/resume.pdf`, bearer)).status, 200);
  pg = await alice.get(`/api/me/autofill?url=${encodeURIComponent('https://careers.acme.example/apply/xyz')}&profile=${withResume.id}`, bearer);
  assert.deepEqual([pg.json.page.profileId, pg.json.match.hasResume, pg.json.match.company], [withResume.id, true, 'Acme']);
  // a 🤖 run asks for its own job: no stand-in
  assert.equal((await alice.get(`/api/me/autofill?url=${encodeURIComponent('https://careers.acme.example/apply/xyz')}&match=nope`, bearer)).status, 404);
  await alice.patch(`/api/matches/${lv.id}`, { opened: true });
  r = await look('https://careers.acme.example/apply/xyz');
  assert.deepEqual([r.json.match.id, r.json.guess], [lv.id, true]);

  // the same posting queued for two candidates: a 🤖 run asks for its own copy by id; otherwise the one still to apply to
  const r1 = await alice.post('/api/profiles', { ...PROFILE, label: 'Autofill 2', fullName: 'Bob Example', email: 'bob.candidate@example.com', skills: 'react, node' });
  const twin = (await alice.post(`/api/profiles/${r1.json.profile.id}/jobs`, { title: 'Platform Engineer', url: 'https://boards.greenhouse.io/acme/jobs/4411223', company: 'Acme', workType: 'remote', description: INDEED })).json.match;
  const ghUrl = encodeURIComponent('https://boards.greenhouse.io/acme/jobs/4411223');
  assert.equal((await alice.get(`/api/me/autofill?url=${ghUrl}&match=${twin.id}`, bearer)).json.match.id, twin.id);
  assert.equal((await alice.get(`/api/me/autofill?url=${ghUrl}&match=${gh.id}`, bearer)).json.match.id, gh.id);
  await alice.patch(`/api/matches/${gh.id}`, { status: 'applied' });
  assert.equal((await alice.get(`/api/me/autofill?url=${ghUrl}`, bearer)).json.match.id, twin.id, 'not the copy already applied');
  await alice.patch(`/api/matches/${gh.id}`, { status: 'new' });

  // marking applied with the token works; other users' jobs are never found
  assert.equal((await alice.patch(`/api/matches/${gh.id}`, { status: 'applied' }, bearer)).json.match.status, 'applied');
  const other = await bob.get(`/api/me/autofill?url=${encodeURIComponent('https://boards.greenhouse.io/acme/jobs/4411223')}`);
  assert.ok(other.status === 404 || (other.json.page && other.json.match.id !== gh.id), 'bob never gets alice\'s job');
  assert.equal((await alice.get('/api/me/autofill?url=x', { headers: { Authorization: 'Bearer jc_wrongwrongwrongwrongwrong' }, cookies: false })).status, 401);
});

test('⚡ Autofill extension: remembers the answers the person typed and sends them back for the same question', async () => {
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'Learned answers', skills: 'react, node' });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  const add = async (title, url, company) => (await alice.post(`/api/profiles/${pid}/jobs`, { title, url, company, workType: 'remote', description: INDEED })).json.match;
  const one = await add('Platform Engineer', 'https://boards.greenhouse.io/acme/jobs/5511001', 'Acme');
  const two = await add('Backend Engineer', 'https://boards.greenhouse.io/birch/jobs/5511002', 'Birch');
  const token = (await alice.post('/api/me/token', {})).json.token;
  const bearer = { headers: { Authorization: `Bearer ${token}` }, cookies: false };
  const learn = (id, answers) => alice.post('/api/me/autofill/learn', { matchId: id, answers }, bearer);

  let r = await learn(one.id, [
    { label: 'Are you comfortable working EST hours? *', kind: 'radio', value: 'Yes' },
    { label: 'Why do you want to work at Acme?', kind: 'text', value: 'Acme ships weekly and I like that.' },
    { label: 'How did you hear about us?', kind: 'select', value: 'Job board' },
    { label: 'Gender', kind: 'select', value: 'Female' }, // personal: never kept
    { label: 'Passport number', kind: 'text', value: 'X1234567' }, // never kept
    { label: 'Empty', kind: 'text', value: '   ' },
  ]);
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.saved, 3);
  assert.deepEqual(r.json.learned.map((a) => a.q).sort(),
    ['are you comfortable working est hours', 'how did you hear about us', 'why do you want to work at {company}']);

  // another job's form gets them (the extension matches by `q`; the company's name is {company})
  r = await alice.get(`/api/me/autofill?url=${encodeURIComponent('https://boards.greenhouse.io/birch/jobs/5511002')}`, bearer);
  assert.equal(r.json.match.id, two.id);
  const why = r.json.learned.find((a) => a.q === 'why do you want to work at {company}');
  assert.equal(why.company, 'Acme', 'the extension skips it on Birch: the answer names Acme');

  // a newer answer replaces the old one
  r = await learn(two.id, [{ label: 'How did you hear about us?', kind: 'select', value: 'LinkedIn' }]);
  assert.equal(r.json.learned.find((a) => a.q === 'how did you hear about us').value, 'LinkedIn');
  assert.equal(r.json.total, 3);

  // the profile editor: saving without the list keeps it; an edited list replaces it
  const p = (await alice.get(`/api/profiles/${pid}`)).json.profile;
  assert.equal(p.learnedAnswers.length, 3);
  const { learnedAnswers, ...rest } = p;
  assert.equal((await alice.put(`/api/profiles/${pid}`, { ...rest, label: 'Learned answers 2' })).json.profile.learnedAnswers.length, 3);
  const edited = learnedAnswers.filter((a) => a.q !== 'how did you hear about us').map((a) => (a.q.startsWith('are you') ? { ...a, value: 'No' } : a));
  const saved = (await alice.put(`/api/profiles/${pid}`, { ...rest, learnedAnswers: edited })).json.profile.learnedAnswers;
  assert.deepEqual(saved.map((a) => [a.q, a.value]).sort(), [['are you comfortable working est hours', 'No'], ['why do you want to work at {company}', 'Acme ships weekly and I like that.']]);

  // other users' jobs: not found
  assert.equal((await bob.post('/api/me/autofill/learn', { matchId: one.id, answers: [{ label: 'x y', value: 'z' }] })).status, 404);
  assert.equal((await learn(one.id, 'nope')).status, 400);
});

test('Full descriptions for LinkedIn / Indeed jobs: same job on the company board, or Google for Jobs with a key', async () => {
  const r0 = await bob.post('/api/profiles', { ...PROFILE, label: 'Descriptions', skills: 'react, node' });
  assert.equal(r0.status, 201, r0.body);
  const pid = r0.json.profile.id;
  await bob.put('/api/me/tailor', { mode: 'rules' });
  const add = async (title, url, company, more = {}) => (await bob.post(`/api/profiles/${pid}/jobs`, { title, url, company, workType: 'remote', description: '', ...more })).json.match;
  const load = async (m) => (await bob.post(`/api/matches/${m.id}/description`, {})).json;

  // 1. free: the same title on the company's own board ("Sr." = Senior, "- Remote" and "Inc." don't count)
  const li = await add('Sr. Frontend Engineer (React) - Remote', 'https://www.linkedin.com/jobs/view/4555001', 'Acme Cloud, Inc.');
  let r = await load(li);
  assert.equal(r.from, 'company', r.why);
  assert.match(r.description, /base pay range/);
  assert.equal(r.match.job.companyUrl, 'https://job-boards.greenhouse.io/acmecloud/jobs/9001');
  // a different job at the same company isn't taken for it
  const other = await add('Backend Engineer', 'https://www.linkedin.com/jobs/view/4555002', 'Acme Cloud');
  r = await load(other);
  assert.equal(r.from, '');
  assert.match(r.why, /LinkedIn doesn't allow.*SerpApi key on the server/s, 'no key: says how to get descriptions');
  // the autofill extension finds the LinkedIn job on the company's form
  const token = (await bob.post('/api/me/token', {})).json.token;
  const look = await bob.get(`/api/me/autofill?url=${encodeURIComponent('https://job-boards.greenhouse.io/acmecloud/jobs/9001/apply')}`, { headers: { Authorization: `Bearer ${token}` }, cookies: false });
  assert.equal(look.json.match.id, li.id);

  // 2. Google for Jobs with the customer's own SerpApi key: "title company" search, same company and title only
  assert.equal((await bob.put('/api/me/keys', { serpapi: { key: 'bob-serpapi-key-0123456789' } })).status, 200);
  const before = mockCalls.filter((c) => c.host === 'serpapi.com').length;
  const indeed = await add('Platform Engineer', 'https://www.indeed.com/viewjob?jk=of2', 'Orbit Freight', { location: 'Denver, CO' });
  r = (await bob.post(`/api/matches/${indeed.id}/prepare`, {})).json;
  assert.match(r.match.description, /Orbit Freight is hiring a Platform Engineer/);
  assert.equal(r.match.descFrom, 'Google for Jobs (SerpApi)');
  assert.equal(r.match.job.companyUrl, 'https://boards.greenhouse.io/orbitfreight/jobs/6600123', 'the company\'s own link');
  assert.equal(r.tailored, true);
  assert.ok(r.check.warnings.some((w) => w.kind === 'sponsorship'), 'requirements checked from the found description');
  const searches = mockCalls.filter((c) => c.host === 'serpapi.com').slice(before);
  assert.equal(searches.length, 1, 'one request');
  assert.equal(new URL(searches[0].url).searchParams.get('q'), 'Platform Engineer Orbit Freight');

  // nothing found: remembered, not looked up (paid) again for a week
  const gone = await add('Quantum Gardener', 'https://www.ziprecruiter.com/c/Orbit-Freight/Job/QG?jid=9', 'Orbit Freight');
  r = await load(gone);
  assert.match(r.why, /isn't on the company's own job board or on Google for Jobs/);
  const n = mockCalls.filter((c) => c.host === 'serpapi.com').length;
  r = await load(gone);
  assert.match(r.why, /looked up \d{4}-\d\d-\d\d/);
  assert.equal(mockCalls.filter((c) => c.host === 'serpapi.com').length, n, 'no second paid lookup');
});

test('Missing skills: 1-3 added to the tailored resume (the person\'s setting), 4 or more = a skill-gap alert', async () => {
  const { applyCheck } = await import('../src/apply-check.js');
  const profile = { resumeText: 'x', yearsExperience: 5 };
  const desc = 'x'.repeat(400);
  const gap = applyCheck(profile, { description: desc, job: { missingSkills: ['Go', 'Rust'] }, tailored: { engine: 'ai', missingSkills: ['Kafka', 'go', 'Terraform'] } });
  assert.equal(gap.level, 'blocked');
  assert.match(gap.blockers[0].text, /Skill gap: the job asks for 4 skills your resume doesn't show \(Kafka, go, Terraform, Rust\)/);
  const added = applyCheck(profile, { description: desc, job: { missingSkills: ['Kafka', 'Go'] }, resume: { added: ['Kafka', 'Go'] } });
  assert.equal(added.level, 'ready', 'a note only: still ready (🤖 automatic applying sends it too)');
  assert.match(added.warnings.find((w) => w.kind === 'skills').text, /Added to your tailored resume: Kafka, Go/);
  assert.equal(applyCheck({ ...profile, yearsExperience: 2 }, { description: `${desc} 8+ years of experience`, job: { missingSkills: ['Kafka'] }, resume: { added: ['Kafka'] } }).level, 'review', 'a real restriction: check first');
  // the lists were made when the job was found: skills the profile shows now (its skills, other skills, resume) aren't missing
  const now = applyCheck({ ...profile, skills: ['go'], knownSkills: ['Kafka'], resumeText: 'Built Terraform modules.' },
    { description: desc, job: { missingSkills: ['Go', 'Rust'] }, tailored: { engine: 'ai', missingSkills: ['Kafka', 'go', 'Terraform'] } });
  assert.deepEqual([now.level, now.study], ['ready', ['Rust']]);
  // an AI's list of domain words ("scheduling", "accounting") isn't a skill gap on a job that fits
  const words = { description: desc, job: { fit: 85, missingSkills: [] }, tailored: { engine: 'ai', missingSkills: ['Scheduling', 'Dispatch', 'Accounting', 'Optimization'] } };
  assert.equal(applyCheck(profile, words).level, 'ready');
  assert.equal(applyCheck(profile, { ...words, job: { fit: 30, missingSkills: [] } }).level, 'blocked', 'on a job that fits badly it is');
  // the built-in rules' list was the job's own (kept up to date): only the job's counts
  assert.deepEqual(applyCheck(profile, { description: desc, job: { missingSkills: ['Rust'] }, tailored: { engine: 'rules', missingSkills: ['Rust', 'Azure', 'Kafka', 'Go'] } }).study, ['Rust']);

  // turned off in Settings → Tailor: nothing added
  const r0 = await alice.post('/api/profiles', { ...PROFILE, label: 'No added skills', skills: 'react, node', knownSkills: 'C#, .NET, ASP.NET Core, Azure', resumeText: RESUME });
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'rules', resume: true, addMissingSkills: true });
  const on = (await alice.post(`/api/profiles/${r0.json.profile.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Freight', url: 'https://www.indeed.com/viewjob?jk=res8', description: INDEED, tailor: true })).json.match;
  assert.deepEqual(on.resume.added, ['SQL Server'], `added with the setting on (missing: ${on.job.missingSkills})`);
  await alice.put('/api/me/tailor', { mode: 'rules', resume: true, addMissingSkills: false });
  assert.equal((await alice.get('/api/me/tailor')).json.settings.addMissingSkills, false);
  const m = (await alice.post(`/api/profiles/${r0.json.profile.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Rail', url: 'https://www.indeed.com/viewjob?jk=res9', description: INDEED, tailor: true })).json.match;
  assert.ok(m.resume && !m.resume.added, 'nothing added');
  await alice.put('/api/me/tailor', { addMissingSkills: true });
  assert.equal((await alice.get('/api/me/tailor')).json.settings.maxAddedSkills, 3, 'the old box on = 3');

  // how many: a number in Settings → Tailor (0-10); more missing than that (and 4+) = a skill gap
  const { skillGapAt, tailorSettings } = await import('../src/tailor.js');
  assert.deepEqual([skillGapAt(0), skillGapAt(3), skillGapAt(5), skillGapAt(10)], [4, 4, 6, 11]);
  assert.equal(tailorSettings({ tailor: { addMissingSkills: false } }).maxAddedSkills, 0, 'saved before the number: off stays off');
  assert.equal((await alice.put('/api/me/tailor', { maxAddedSkills: 11 })).status, 400);
  assert.equal((await alice.put('/api/me/tailor', { maxAddedSkills: 1.5 })).status, 400);
  let r = await alice.put('/api/me/tailor', { maxAddedSkills: 5 });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.settings.maxAddedSkills, r.json.settings.addMissingSkills], [5, true]);
  const many = `${INDEED}\nAlso required: Kubernetes, Terraform, Kafka and GraphQL.`;
  const five = (await alice.post(`/api/profiles/${r0.json.profile.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Air', url: 'https://www.indeed.com/viewjob?jk=res10', description: many, tailor: true })).json.match;
  const missing = five.job.missingSkills;
  assert.ok(missing.length >= 4 && missing.length <= 5, `missing: ${missing}`);
  assert.deepEqual([five.resume.addLimit, five.resume.added.length], [5, missing.length], 'all added: within the limit');
  assert.notEqual(applyCheck(profile, { ...five, description: many }).blockers.some((b) => b.kind === 'skillgap'), true, 'no skill gap');
  // the same job with "up to 3" (not "almost all"): a skill gap, nothing added
  await alice.put('/api/me/tailor', { maxAddedSkills: 3, addMost: false });
  const three = (await alice.post(`/api/profiles/${r0.json.profile.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Sea', url: 'https://www.indeed.com/viewjob?jk=res11', description: many, tailor: true })).json.match;
  assert.ok(!three.resume.added, 'nothing added');
  assert.ok(applyCheck(profile, { ...three, description: many }).blockers.some((b) => b.kind === 'skillgap'));
  // "almost all" (the default, 2026-12-24): all but the 2 least asked-for go in, at least 3; no skill gap
  r = await alice.put('/api/me/tailor', { maxAddedSkills: 3, addMost: true });
  assert.equal(r.json.settings.addMost, true);
  const most = (await alice.post(`/api/profiles/${r0.json.profile.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Bay', url: 'https://www.indeed.com/viewjob?jk=res12', description: many, tailor: true })).json.match;
  assert.equal(most.resume.addMost, true);
  assert.ok(most.resume.added.length >= Math.max(3, missing.length - 2), `added ${most.resume.added} of ${missing}`);
  assert.ok(!applyCheck(profile, { ...most, description: many }).blockers.some((b) => b.kind === 'skillgap'), 'no skill gap');
  const { skillsToAdd } = await import('../src/tailor.js');
  const ten = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'];
  // plain names all count as important: all go in ("almost all" leaves out only minor ones)
  assert.deepEqual([skillsToAdd(ten, 3, true).length, skillsToAdd(ten.slice(0, 4), 3, true).length, skillsToAdd(ten.slice(0, 2), 3, true).length, skillsToAdd(ten, 0, true).length, skillsToAdd(ten, 3, false).length],
    [10, 4, 2, 0, 0]);
  // weighed (rankedMissing): at most the 2 least important MINOR ones stay out, never an important one
  const w = (label, n) => ({ label, w: n });
  assert.deepEqual(skillsToAdd([w('Go', 6), w('Kafka', 1), w('AWS', 4), w('Redis', 0.25), w('Rust', 1), w('SQL', 2)], 3, true), ['Go', 'AWS', 'SQL', 'Kafka']);
  assert.deepEqual(skillsToAdd([w('Go', 6), w('AWS', 4), w('SQL', 2), w('Docker', 3)], 3, true), ['Go', 'AWS', 'Docker', 'SQL'], 'all important: all added');
  assert.deepEqual(skillsToAdd([w('Go', 6), w('AWS', 4), w('SQL', 2), w('Redis', 1)], 3, true), ['Go', 'AWS', 'SQL'], 'one minor: left out');
  const { skillTerms, skillImportance } = await import('../src/skills.js');
  assert.deepEqual(skillTerms('OAuth, OpenID Connect, or JWT'), ['OAuth', 'JWT']);
  for (const junk of ['10+ years of experience', 'Owning product security, including authentication, access control', 'Monitoring tools', 'Incident management', 'Hiring and leading technical teams']) assert.deepEqual(skillTerms(junk), [], junk);
  assert.deepEqual(skillTerms('Microsoft Fabric'), ['Microsoft Fabric']);
  const imp = skillImportance({ title: 'Senior .NET Engineer' }, 'Requirements\n- 5+ years of C#\n- Kubernetes\nNice to have\n- Terraform\nWe sometimes use Redis.');
  assert.ok(imp.get('.net') >= 6 && imp.get('c#') >= 2 && imp.get('kubernetes') >= 2, JSON.stringify([...imp]));
  assert.ok(imp.get('terraform') < 1.5, 'nice to have = minor');
  r = await alice.put('/api/me/tailor', { maxAddedSkills: 0 });
  assert.deepEqual([r.json.settings.maxAddedSkills, r.json.settings.addMissingSkills], [0, false]);
  await alice.put('/api/me/tailor', { maxAddedSkills: 3 });
});

test('⚡ Auto apply re-check: prepared jobs follow a new number of added skills (free, no AI)', async () => {
  const { getDb } = await import('../src/store.js');
  const pr = (await alice.post('/api/profiles', { ...PROFILE, label: 'Re-check', skills: 'react, node', knownSkills: 'C#, .NET, ASP.NET Core, Azure', resumeText: RESUME })).json.profile;
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'rules', resume: true, maxAddedSkills: 3, addMost: false });
  const many = `${INDEED}\nAlso required: Kubernetes, Terraform, Kafka and GraphQL.`;
  const add = async (company, jk, description) => {
    const m = (await alice.post(`/api/profiles/${pr.id}/jobs`, { title: 'Senior .NET Developer', company, url: `https://www.indeed.com/viewjob?jk=${jk}`, description, tailor: true })).json.match;
    const r = await alice.post(`/api/matches/${m.id}/prepare`, {});
    assert.equal(r.status, 200, r.body);
    return m.id;
  };
  const gapId = await add('Teal Freight', 'rc1', many);
  const oneId = await add('Teal Rail', 'rc2', INDEED);
  const get = (id) => getDb().matches.get(id);
  assert.ok(get(gapId).check.blockers.some((b) => b.kind === 'skillgap'), 'a skill gap with 3');
  assert.deepEqual(get(oneId).resume.added, ['SQL Server']);
  const calls = mockCalls.length;

  // more skills allowed: saving the setting re-checks the prepared jobs by itself
  let r = await alice.put('/api/me/tailor', { maxAddedSkills: 5 });
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.rechecked.jobs >= 2 && r.json.rechecked.changed >= 1, JSON.stringify(r.json.rechecked));
  const gap = get(gapId);
  assert.equal(gap.resume.addLimit, 5);
  assert.equal(gap.resume.added.length, gap.job.missingSkills.length, 'all added now');
  assert.ok(!gap.check.blockers.some((b) => b.kind === 'skillgap'), 'no skill gap any more');
  assert.match(gap.resume.text, /Kubernetes/);
  assert.equal(gap.resume.changes.filter((c) => /^Added /.test(c)).length, 1, 'one "Added" line');

  // turned off: the added skills come out of the resume again
  r = await alice.put('/api/me/tailor', { maxAddedSkills: 0 });
  const one = get(oneId);
  assert.ok(!one.resume.added && !/SQL Server/.test(one.resume.text), 'taken out');
  assert.ok(!one.resume.changes.some((c) => /^Added /.test(c)));
  assert.ok(get(gapId).check.blockers.some((b) => b.kind === 'skillgap'), 'a skill gap again');
  // the same number again: nothing re-checked
  assert.equal((await alice.put('/api/me/tailor', { maxAddedSkills: 0 })).json.rechecked, undefined);

  // ↻ Re-check in the Auto apply panel: the same, on request
  // (the number changed without saving through the API, so only the button re-checks)
  const users = getDb().users;
  users.update(pr.userId, { tailor: { ...users.get(pr.userId).tailor, maxAddedSkills: 3 } });
  r = await alice.post(`/api/profiles/${pr.id}/recheck`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.matches.length, 2);
  assert.ok(r.json.changed >= 1);
  assert.deepEqual(get(oneId).resume.added, ['SQL Server'], 'added again');
  assert.equal(r.json.levels.ready + r.json.levels.review + r.json.levels.blocked, 2);
  assert.equal((await alice.post(`/api/profiles/${pr.id}/recheck`, {})).json.changed, 0, 'nothing new');
  assert.equal(mockCalls.length, calls, 'no requests to any service');
  await alice.put('/api/me/tailor', { maxAddedSkills: 3 });
});

test('smarter tailored resume: own title and skill groups kept; an AI\'s dropped jobs, bullets, skills and title put back', async () => {
  const { resumeRules, repairResume } = await import('../src/tailor.js');
  const text = `Dana Rivers
Senior Data Engineer
dana@example.com

Profile
Senior Data Engineer with 7 years of experience. Builds dashboards in React. Runs streaming pipelines with Python and Kafka on AWS.
Experience
Senior Data Engineer (Remote), Juniper Labs
•Build streaming pipelines with Python and Kafka for 40 product teams.
03/2022 – present
Denver, CO
•Own the warehouse models in dbt and Snowflake.
•Moved batch jobs to Airflow on AWS, saving 12 hours a week.
Data Engineer, Pine Analytics
•Wrote Spark jobs for billing reports.
06/2019 – 02/2022
Boulder, CO
•Built the first data quality checks.
Skills
Languages
Python, SQL, Scala
Data
Kafka, Spark, dbt, Snowflake, Airflow
Cloud
AWS, Docker`;
  const profile = { fullName: 'Dana Rivers', headline: 'Senior Data Engineer with 7 years of experience building data platforms.', skills: ['python', 'kafka'], resumeText: text };
  const doc = resumeRules(profile, { title: 'Staff Engineer', description: 'Python, AWS and Kafka' }, { matchedSkills: ['Python', 'AWS', 'Kafka'] });
  assert.equal(doc.headline, 'Senior Data Engineer | Python · AWS · Kafka', 'the title line under the name, not the sentence headline');
  assert.deepEqual(doc.skills.map((g) => g.group), ['Languages', 'Data', 'Cloud'], 'the resume\'s own groups');
  assert.deepEqual(doc.skills[1].items.slice(0, 1), ['Kafka'], 'the job\'s skills first');
  assert.match(doc.summary, /^Senior Data Engineer with 7 years of experience\. Runs streaming pipelines/, 'the sentence naming the job\'s skills moved up');
  assert.deepEqual(doc.experience.map((e) => [e.dates, e.location, e.bullets.length]), [['03/2022 – Present', 'Denver, CO (Remote)', 3], ['06/2019 – 02/2022', 'Boulder, CO', 2]]);

  // an AI's resume that lost things (small free models do)
  const ai = {
    headline: 'Staff Engineer | Python · AWS', summary: 'x', contact: [],
    skills: [{ group: 'Data', items: ['Kafka'] }],
    experience: [{ title: 'Senior Data Engineer', company: 'Juniper Labs', location: '', dates: '', bullets: ['Built streaming pipelines with Python and Kafka for 40 product teams.'] }],
    education: [], extra: [], changes: ['Rewrote the bullets'],
  };
  const fixed = repairResume(ai, doc, profile);
  assert.equal(fixed.headline, 'Senior Data Engineer | Python · AWS', 'never the posting\'s title');
  assert.deepEqual(fixed.experience.map((e) => [e.company, e.dates, e.location, e.bullets.length]), [['Juniper Labs', '03/2022 – Present', 'Denver, CO (Remote)', 3], ['Pine Analytics', '06/2019 – 02/2022', 'Boulder, CO', 2]]);
  assert.deepEqual(fixed.skills.map((g) => g.group), ['Languages', 'Data', 'Cloud']);
  assert.equal(fixed.changes[0], 'Rewrote the bullets');
  assert.ok(fixed.changes.some((c) => /Put back Data Engineer at Pine Analytics/.test(c)) && fixed.changes.some((c) => /kept your own title/.test(c)), JSON.stringify(fixed.changes));
  // a good AI resume is left alone
  const good = { ...structuredClone(doc), headline: 'Senior Data Engineer | Kafka · AWS', changes: [] };
  assert.deepEqual(repairResume(good, doc, profile).changes, []);
});

test('a resume made by older built-in rules is made again in the current layout', async () => {
  const { refreshedRulesResume, RULES_RESUME_VERSION } = await import('../src/tailor.js');
  const profile = { fullName: 'Alice Example', skills: ['c#'], knownSkills: ['Azure'], resumeText: RESUME };
  const old = { engine: 'rules', doc: { skills: [], experience: [], education: [], extra: [{ heading: 'Experience', items: ['…'] }] }, added: ['SQL Server'] };
  const fresh = refreshedRulesResume({ resume: old, job: { title: 'Senior .NET Developer', company: 'Cobalt', description: 'C#, Azure, SQL Server' } }, profile);
  assert.equal(fresh.v, RULES_RESUME_VERSION);
  assert.deepEqual(fresh.doc.experience.map((e) => e.company), ['Birch Payments']);
  assert.deepEqual(fresh.added, ['SQL Server'], 'the same skills added');
  assert.equal(refreshedRulesResume({ resume: fresh, job: {} }, profile), null, 'current: kept');
  // an AI's resume made before the checks: what it dropped is put back once, then it is kept
  const ai = refreshedRulesResume({ resume: { ...old, engine: 'ai', changes: [] }, job: { title: 'Senior .NET Developer' } }, profile);
  assert.deepEqual([ai.engine, ai.checked, ai.doc.experience.map((e) => e.company)], ['ai', true, ['Birch Payments']]);
  assert.ok(ai.doc.skills.flat().length && ai.text.includes('SQL Server'), 'skills and the added one back');
  assert.equal(refreshedRulesResume({ resume: ai, job: {} }, profile), null, 'checked AI resumes: kept');
});

test('profile basic answers and self-identification are validated and reach the extension', async () => {
  const { validateProfile, cleanEeo } = await import('../src/profiles.js');
  const { autofillData } = await import('../src/apply-lookup.js');
  assert.deepEqual(cleanEeo({ gender: 'Female', race: 'martian', veteran: 'not', disability: '', extra: 'x' }), { gender: 'female', veteran: 'not' });
  const p = validateProfile({
    label: 'EEO', fullName: 'Dana Rivers', email: 'dana@example.com', skills: 'react',
    answers: { preferredName: 'Dee', pronouns: 'she/her', address: '1 Main St', postalCode: '80202', over18: 'Yes' },
    eeo: { gender: 'female', hispanic: 'no', disability: 'decline' },
  });
  assert.equal(p.answers.over18, 'Yes');
  assert.deepEqual(p.eeo, { gender: 'female', hispanic: 'no', disability: 'decline' });
  assert.equal(validateProfile({ label: 'x', fullName: 'x', email: 'x@example.com', skills: 'react', answers: { over18: 'maybe' } }).answers.over18, '');
  const d = autofillData({ ...p, location: 'Denver, CO' }, { job: { title: 'Dev', company: 'Acme' } });
  assert.equal(d.fields.preferredName, 'Dee');
  assert.equal(d.fields.postalCode, '80202');
  assert.equal(d.fields.over18, 'yes');
  assert.deepEqual(d.fields.eeo, { gender: 'female', hispanic: 'no', disability: 'decline' });
});

test('company forms through Google for Jobs (paid, asked for): the company\'s own form among the apply links', async () => {
  const r0 = await bob.post('/api/profiles', { ...PROFILE, label: 'Forms via Google', skills: 'react, node' });
  const pid = r0.json.profile.id;
  // bob's own SerpApi key is saved by the test above
  const add = async (title, url, company) => (await bob.post(`/api/profiles/${pid}/jobs`, { title, url, company, workType: 'remote', description: 'Platform work. '.repeat(40) })).json.match;
  const job = await add('Platform Engineer', 'https://www.ziprecruiter.com/c/Orbit-Freight/Job/PE?jid=7', 'Orbit Freight');
  const calls = () => mockCalls.filter((c) => c.host === 'serpapi.com').length;
  const n0 = calls();
  let r = (await bob.post(`/api/matches/${job.id}/form`, {})).json;
  assert.equal(r.found, false, 'not on a company board we know');
  assert.equal(calls(), n0, 'the free lookup never spends credits');
  r = (await bob.post(`/api/matches/${job.id}/form`, { paid: true })).json;
  assert.equal(r.found, true);
  assert.equal(r.via, 'SerpApi');
  assert.equal(r.match.job.companyUrl, 'https://boards.greenhouse.io/orbitfreight/jobs/6600123');
  assert.equal(calls(), n0 + 1, 'one request');
  // a job Google for Jobs doesn't list under the same company and title: remembered, not asked again
  const gone = await add('Quantum Gardener II', 'https://www.ziprecruiter.com/c/Orbit-Freight/Job/QG2?jid=8', 'Orbit Freight');
  r = (await bob.post(`/api/matches/${gone.id}/form`, { paid: true })).json;
  assert.equal(r.found, false);
  assert.ok(r.match.formLookup.paidAt);
  const n1 = calls();
  r = (await bob.post(`/api/matches/${gone.id}/form`, { paid: true })).json;
  assert.equal(r.cached, true);
  assert.equal(calls(), n1, 'no second paid lookup in a week');
});

test('resume tailoring mode: built-in style, my prompt only, my prompt + missing skills', async () => {
  const { resumeSystem, addedSkillLimit, repairResume } = await import('../src/tailor.js');
  // the settings
  assert.equal((await alice.put('/api/me/tailor', { resumeMode: 'bogus' })).status, 400);
  let r = await alice.put('/api/me/tailor', { resumeMode: 'prompt', resumeInstructions: '' });
  assert.equal(r.status, 400);
  assert.match(r.json.error, /Write your resume prompt first/);
  assert.equal((await alice.get('/api/me/tailor')).json.settings.resumeMode, 'builtin', 'the default; nothing saved');
  const PROMPT = 'One page. Three bullets per job. Lead with backend work.';
  r = await alice.put('/api/me/tailor', { mode: 'rules', resume: true, resumeMode: 'prompt', resumeInstructions: PROMPT, maxAddedSkills: 3 });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual([r.json.settings.resumeMode, r.json.settings.maxAddedSkills], ['prompt', 3], 'the number is kept for later');

  // how many skills each mode adds, and the system prompt of the resume call
  assert.deepEqual(['builtin', 'prompt', 'prompt+skills'].map((m) => addedSkillLimit({ resumeMode: m, maxAddedSkills: 5 })), [5, 0, 5]);
  assert.equal(addedSkillLimit({ resumeMode: 'prompt+skills', maxAddedSkills: 0 }), 3, '"+ skills" always adds some');
  assert.equal(addedSkillLimit({ resumeMode: 'builtin', maxAddedSkills: 0 }), 0);
  const own = resumeSystem({ resumeMode: 'prompt', resumeInstructions: PROMPT });
  assert.match(own, new RegExp(`<resume_prompt>\\n${PROMPT}\\n</resume_prompt>$`));
  assert.doesNotMatch(own, /Style \(senior software engineer\)/, 'the prompt replaces the built-in style guide');
  assert.match(own, /Never add employers, job titles, dates/, 'the facts rules stay');
  const builtin = resumeSystem({ resumeMode: 'builtin', resumeInstructions: PROMPT });
  assert.match(builtin, /Style \(senior software engineer\)[\s\S]*<resume_instructions>/);

  // "My prompt only": nothing added; "+ missing skills": added (built-in rules here: no AI key)
  const p = (await alice.post('/api/profiles', { ...PROFILE, label: 'Resume modes', skills: 'react, node', knownSkills: 'C#, .NET, ASP.NET Core, Azure', resumeText: RESUME })).json.profile;
  const job = async (jk) => (await alice.post(`/api/profiles/${p.id}/jobs`, { title: 'Senior .NET Developer', company: `Cobalt ${jk}`, url: `https://www.indeed.com/viewjob?jk=${jk}`, description: INDEED, tailor: true })).json;
  let j = await job('mode1');
  assert.ok(j.match.resume && !j.match.resume.added, 'nothing added');
  assert.equal(j.match.resume.addLimit, 0);
  r = await alice.put('/api/me/tailor', { resumeMode: 'prompt+skills' });
  assert.equal(r.status, 200, r.body);
  j = await job('mode2');
  assert.deepEqual(j.match.resume.added, ['SQL Server']);

  // with an AI: the prompt goes in, and the resume isn't padded back out against it
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  await alice.put('/api/me/tailor', { mode: 'auto', provider: 'anthropic', model: '', resumeMode: 'prompt' });
  const n = claudeCalls().length;
  r = await alice.post(`/api/matches/${j.match.id}/tailor`, { resume: true });
  assert.equal(r.status, 200, r.body);
  const resumeCall = claudeCalls().slice(n).map((c) => JSON.parse(c.body)).find((b) => b.output_config.format.schema.properties.experience);
  assert.match(resumeCall.system, /<resume_prompt>/);
  assert.doesNotMatch(resumeCall.system, /<resume_instructions>/);
  assert.equal(r.json.match.resume.style, 'prompt');
  assert.ok(!r.json.match.resume.added, 'no skills in "My prompt only"');
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'rules', resumeMode: 'builtin', resumeInstructions: '' });

  // loose repair: a job the prompt left out stays out; missing dates are still filled in
  const base = { experience: [
    { title: 'Engineer', company: 'Acme', dates: '2021 – Present', location: 'Austin, TX', bullets: ['Built React dashboards for sales teams', 'Ran the on-call rotation'] },
    { title: 'Intern', company: 'Beta', dates: '2015', location: 'Remote', bullets: ['Wrote tests'] },
  ], skills: [], education: [] };
  const ai = { experience: [{ title: 'Engineer', company: 'Acme', dates: '', location: '', bullets: ['Built React dashboards'] }], skills: [], education: [], changes: [] };
  const loose = repairResume(structuredClone(ai), base, {}, { loose: true });
  assert.deepEqual([loose.experience.length, loose.experience[0].dates, loose.experience[0].bullets.length], [1, '2021 – Present', 1]);
  const strict = repairResume(structuredClone(ai), base, {});
  assert.deepEqual([strict.experience.length, strict.experience[0].bullets.length], [2, 2], 'the built-in style puts them back');
});

test('custom AI service (administrator\'s OpenAI-compatible endpoint): the default for everyone, Responses or chat format', async () => {
  const { customAi } = await import('../src/ai-providers.js');
  // only a plain https base URL (http only on localhost), plain extra headers, never Authorization
  assert.match(customAi({}).error, /CUSTOM_AI_BASE_URL is not set/);
  assert.match(customAi({ CUSTOM_AI_BASE_URL: 'http://ai.example.test/v1' }).error, /https/);
  assert.equal(customAi({ CUSTOM_AI_BASE_URL: 'http://localhost:8080/v1/' }).base, 'http://localhost:8080/v1');
  assert.match(customAi({ CUSTOM_AI_BASE_URL: 'https://u:p@ai.example.test/v1' }).error, /plain base URL/);
  assert.match(customAi({ CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_HEADERS: '{"Authorization":"x"}' }).error, /can't be sent/);
  assert.match(customAi({ CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_HEADERS: '[1]' }).error, /JSON object/);
  assert.match(customAi({ CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_WIRE: 'grpc' }).error, /chat or responses/);

  const ENV = {
    TAILOR_PROVIDER: 'custom', CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_API_KEY: 'team-key-0123456789',
    CUSTOM_AI_MODEL: 'gpt-mock-sol', CUSTOM_AI_WIRE: 'responses', CUSTOM_AI_EFFORT: 'high', CUSTOM_AI_HEADERS: '{"x-team":"jobs"}', CUSTOM_AI_LABEL: 'Team AI',
  };
  Object.assign(process.env, ENV);
  const before = (await bob.get('/api/me/tailor')).json.settings;
  try {
    assert.equal((await bob.put('/api/me/tailor', { mode: 'auto', provider: '', model: '', serverKey: true })).status, 200);
    let r = await bob.get('/api/me/tailor');
    assert.deepEqual([r.json.provider, r.json.engine, r.json.who, r.json.model, r.json.serverOnly], ['custom', 'ai', 'Team AI', 'gpt-mock-sol', true]);
    assert.ok(r.json.providers.find((p) => p.id === 'custom' && p.serverOnly && p.server));
    assert.ok(!('custom' in (await bob.get('/api/me/keys')).json.keys), 'no customer key for it');
    r = await bob.post('/api/me/tailor/test', {});
    assert.equal(r.status, 200, r.body);
    assert.match(r.json.note, /Team AI works: the service's key is accepted and gpt-mock-sol is available/);

    // a job tailored through /responses: the extra header, the key, reasoning effort, a JSON schema
    const p = (await bob.post('/api/profiles', { ...PROFILE, label: 'Custom AI', resumeText: RESUME })).json.profile;
    let n = mockCalls.length;
    r = await bob.post(`/api/profiles/${p.id}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Freight', url: 'https://www.indeed.com/viewjob?jk=cust1', description: INDEED, tailor: true });
    assert.equal(r.status, 201, r.body);
    assert.deepEqual([r.json.match.tailored.engine, r.json.match.tailored.provider, r.json.match.tailored.who], ['ai', 'custom', 'Team AI']);
    assert.match(r.json.match.packet.coverLetter, /tailored by the mock/);
    const calls = mockCalls.slice(n).filter((c) => c.host === 'ai.example.test');
    assert.ok(calls.length >= 1 && calls.every((c) => c.url === 'https://ai.example.test/v1/responses'), calls.map((c) => c.url).join());
    const body = JSON.parse(calls[0].body);
    assert.deepEqual([body.model, body.reasoning.effort, body.text.format.type], ['gpt-mock-sol', 'high', 'json_schema']);
    assert.deepEqual([calls[0].headers['x-team'], calls[0].headers.authorization], ['jobs', 'Bearer team-key-0123456789']);

    // the chat format
    process.env.CUSTOM_AI_WIRE = 'chat';
    n = mockCalls.length;
    r = await bob.post(`/api/matches/${r.json.match.id}/tailor`, {});
    assert.equal(r.status, 200, r.body);
    const chat = mockCalls.slice(n).find((c) => c.host === 'ai.example.test');
    assert.equal(chat.url, 'https://ai.example.test/v1/chat/completions');
    assert.equal(JSON.parse(chat.body).reasoning_effort, 'high');

    // a broken setting: Tailor says why and falls back to the built-in rules (mode auto)
    process.env.CUSTOM_AI_BASE_URL = 'http://ai.example.test/v1';
    r = await bob.get('/api/me/tailor');
    assert.equal(r.json.engine, 'rules');
    assert.match(r.json.why, /Team AI: CUSTOM_AI_BASE_URL must start with https/);
  } finally {
    for (const k of Object.keys(ENV)) delete process.env[k];
    await bob.put('/api/me/tailor', { mode: before.mode, provider: before.provider, model: before.model, serverKey: before.serverKey });
  }
  // not set up: not offered
  assert.ok(!(await bob.get('/api/me/tailor')).json.providers.some((p) => p.id === 'custom'));
});

test('an AI resume that fails: the built-in rules make it, and the resume says why (not "set up an AI service")', async () => {
  const p = (await alice.post('/api/profiles', { ...PROFILE, label: 'AI miss', skills: 'c#, .net', resumeText: RESUME })).json.profile;
  const add = async (jk) => (await alice.post(`/api/profiles/${p.id}/jobs`, { title: 'Senior .NET Developer', company: `Cobalt ${jk}`, url: `https://www.indeed.com/viewjob?jk=${jk}`, description: INDEED })).json.match;
  await alice.put('/api/me/tailor', { mode: 'rules', resume: true, resumeMode: 'builtin', resumeInstructions: '' });
  let r = await alice.post(`/api/matches/${(await add('miss0')).id}/tailor`, { resume: true });
  assert.equal(r.status, 200, r.body);
  assert.ok(r.json.match.resume.changes.includes('Every word is from your resume (Tailor mode: built-in rules).'));
  assert.ok(!r.json.match.resume.aiError);

  // Claude answers the letter but the resume call times out
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  await alice.put('/api/me/tailor', { mode: 'auto', provider: 'anthropic', model: '' });
  const mocked = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (String(url).includes('api.anthropic.com/v1/messages') && /"experience"/.test(String(init?.body))) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
    return mocked(url, init);
  };
  try {
    r = await alice.post(`/api/matches/${(await add('miss1')).id}/tailor`, { resume: true });
  } finally { globalThis.fetch = mocked; }
  assert.equal(r.status, 200, r.body);
  const { resume, tailored } = r.json.match;
  assert.equal(tailored.engine, 'ai', 'the letter is still the AI\'s');
  assert.equal(resume.engine, 'rules');
  assert.equal(resume.aiError.who, 'Claude');
  assert.match(resume.aiError.message, /took too long/);
  assert.match(resume.changes[0], /^Claude took too long to answer, so the built-in rules made this resume instead .*Tailor again/);
  assert.ok(!resume.changes.some((c) => /Set up an AI service/.test(c)));
  assert.match(r.json.note, /Resume: Claude took too long to answer\. The built-in rules tailored it instead\./);

  // tailored again with the AI answering: a normal AI resume, the warning gone
  r = await alice.post(`/api/matches/${r.json.match.id}/tailor`, { resume: true });
  assert.equal(r.json.match.resume.engine, 'ai');
  assert.ok(!r.json.match.resume.aiError);
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'rules' });
});

test('Word resume: wrapped skill lists line up under their group (hanging indent, like the PDF)', async () => {
  const { resumeDocx } = await import('../src/resume-doc.js');
  const doc = { name: 'A', contact: [], skills: [{ group: 'Languages', items: ['C#', 'TypeScript'] }, { group: 'Cloud & DevOps', items: ['AWS', 'Docker'] }], experience: [], education: [], extra: [] };
  const x = resumeDocx(doc).toString('utf8');
  const hang = x.match(/<w:tabs><w:tab w:val="left" w:pos="(\d+)"\/><\/w:tabs>.*?<w:ind w:left="(\d+)" w:hanging="(\d+)"\/>/);
  assert.ok(hang, 'a tab stop and hanging indent on the skill lines');
  assert.ok(hang[1] === hang[2] && hang[2] === hang[3] && Number(hang[1]) > 1500, 'the list column, the same for every group');
  assert.match(x, /Cloud &amp; DevOps:<\/w:t><\/w:r><w:r><w:tab\/><\/w:r>/);
});

test('the contact line never repeats the name or the headline (an AI sometimes starts it with the name)', async () => {
  const { contactOf, isOwnName, resumePlainText, resumeDocx, resumePdf } = await import('../src/resume-doc.js');
  assert.ok(isOwnName('Alice Example', 'Alice B. Example'));
  assert.ok(isOwnName('ALICE  EXAMPLE', 'Alice Example'));
  assert.ok(!isOwnName('Alice', 'Alice Example'), 'one word of a longer name stays (could be anything)');
  assert.ok(!isOwnName('linkedin.com/in/alice-example', 'Alice Example'));
  assert.ok(!isOwnName('alice.example@gmail.com', 'Alice Example'));
  const doc = { name: 'Alice Example', headline: 'Backend Engineer', contact: ['Alice Example', 'Backend Engineer', 'alice@example.com', 'Austin, TX', 'alice@example.com'], experience: [], education: [], skills: [], extra: [] };
  assert.deepEqual(contactOf(doc), ['alice@example.com', 'Austin, TX']);
  assert.match(resumePlainText(doc), /^ALICE EXAMPLE\nBackend Engineer\nalice@example\.com • Austin, TX$/);
  assert.equal((resumeDocx(doc).toString('utf8').match(/>Alice Example</g) || []).length, 1, 'the name once in Word');
  assert.equal((resumePdf(doc).toString('latin1').match(/\(Alice Example\) Tj/g) || []).length, 1, 'and once in the PDF');
});
