// Answers for application-form questions the extension's rules don't know (src/form-answers.js): saved answers also
// for reworded questions, "experience by skill" from the resume, and the AI service (mocked) for the rest.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { similarity, skillNotesRules, cleanQuestions } from '../src/form-answers.js';
import { normQuestion } from '../src/apply-lookup.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-answers-'));
let server; let alice; let bob; let pid; let matchId;
const claudeCalls = () => mockCalls.filter((c) => c.host === 'api.anthropic.com' && c.url.endsWith('/v1/messages'));

const RESUME = `Alice Example
Austin, TX · alice.candidate@example.com · 555-0100

Skills
C#, .NET, ASP.NET Core, Azure, SQL, React

Experience
Senior Software Engineer, Birch Payments (2021 – present)
• Built ASP.NET Core APIs in C# used by 40 teams
• Moved the billing services to Azure App Service
Software Engineer, Maple Systems (2018 – 2021)
• Wrote C# services for order processing
• Built React dashboards for the operations team

Education
B.S. Computer Science, Texas State University, 2018`;

const PROFILE = {
  label: '.NET roles', fullName: 'Alice Example', email: 'alice.candidate@example.com', phone: '555-0100',
  location: 'Austin, TX', yearsExperience: 7, skills: 'c#, .net', knownSkills: 'azure, react, asp.net core',
  workTypes: ['remote', 'hybrid'], country: 'us', days: 30, resumeText: RESUME,
  answers: { workAuthorization: 'Yes', needsSponsorship: 'No' },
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
  await alice.put('/api/me/tailor', { mode: 'auto', model: '', serverKey: true });
  const r = await alice.post('/api/profiles', PROFILE);
  assert.equal(r.status, 201, r.body);
  pid = r.json.profile.id;
  const m = await alice.post(`/api/profiles/${pid}/jobs`, { title: 'Senior .NET Developer', company: 'Cobalt Freight', url: 'https://boards.greenhouse.io/cobalt/jobs/5512345', description: 'Build C# services on Azure. '.repeat(20) });
  assert.equal(m.status, 201, m.body);
  matchId = m.json.match.id;
  // what the person typed on an earlier form (the extension remembered it)
  const l = await alice.post('/api/me/autofill/learn', { matchId, answers: [
    { label: 'Are you willing to relocate?', kind: 'radio', value: 'No' },
    { label: 'How did you hear about us?', kind: 'text', value: 'LinkedIn' },
  ] });
  assert.equal(l.status, 200, l.body);
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('questions that mean the same thing, worded differently', () => {
  const s = (a, b) => similarity(normQuestion(a), normQuestion(b));
  assert.ok(s('Are you willing to relocate?', 'Would you be open to relocating for this position?') >= 0.75);
  assert.ok(s('Are you legally authorized to work in the United States?', 'Are you eligible to work in the US?') >= 0.75);
  assert.ok(s('Will you now or in the future require visa sponsorship?', 'Do you need sponsorship to work here?') >= 0.75);
  assert.ok(s('What are your salary expectations?', 'Desired compensation') >= 0.75);
  // different questions stay apart
  assert.ok(s('Are you authorized to work in the US?', 'Will you need sponsorship to work in the US?') < 0.75);
  assert.equal(s('Years of experience with React', 'Years of experience with Java'), 0, 'different technologies');
  assert.ok(s('Why do you want to work here?', 'What is your greatest weakness?') < 0.3);
});

test('experience by skill from the resume (no AI)', () => {
  const notes = skillNotesRules({ resumeText: RESUME, skills: ['c#'], knownSkills: ['azure', 'react'] });
  const cs = notes.find((n) => n.skill === 'C#');
  assert.ok(cs, JSON.stringify(notes));
  assert.match(cs.text, /Birch Payments \(2021 – present\)/i);
  assert.match(cs.text, /Maple Systems/);
  assert.match(cs.text, /Wrote C# services for order processing/);
  assert.ok(cs.years >= 8, `C# from 2018 to now: ${cs.years}`);
  assert.equal(notes.find((n) => n.skill === 'Azure').years > 0, true);
  // personal questions and consents never go to the AI
  assert.deepEqual(cleanQuestions([
    { id: 'a', label: 'What is your gender?', kind: 'select', options: ['Male', 'Female'] },
    { id: 'b', label: 'I agree to the privacy policy', kind: 'checkbox', options: ['Yes'] },
    { id: 'c', label: 'Pick one', kind: 'select', options: [] },
    { id: 'd', label: 'Describe a project', kind: 'textarea' },
  ]).map((q) => q.id), ['d']);
});

const QUESTIONS = [
  { id: 'q1', label: 'Would you be open to relocating for this position?', kind: 'radio', options: ['Yes', 'No'], required: true },
  { id: 'q2', label: 'Describe your experience with C#', kind: 'textarea', required: true },
  { id: 'q3', label: 'Have you worked with Azure?', kind: 'select', options: ['Yes', 'No'] },
  { id: 'q4', label: 'What is your gender?', kind: 'select', options: ['Male', 'Female', 'Decline'] },
  { id: 'q5', label: 'Tell us about a time you improved a slow system', kind: 'textarea', required: true },
  { id: 'q6', label: 'Where did you find this job?', kind: 'text' },
];

test('without an AI service: saved answers (also reworded) and the resume', async () => {
  const n = claudeCalls().length;
  const r = await alice.post('/api/me/autofill/answer', { matchId, questions: QUESTIONS });
  assert.equal(r.status, 200, r.body);
  const a = Object.fromEntries(r.json.answers.map((x) => [x.id, x]));
  assert.deepEqual([a.q1.value, a.q1.source], ['No', 'saved'], 'reworded relocation question');
  assert.equal(a.q1.from, 'Are you willing to relocate?');
  assert.equal(a.q2.source, 'resume');
  assert.match(a.q2.value, /C#/);
  assert.deepEqual([a.q3.value, a.q3.source], ['Yes', 'resume']);
  assert.deepEqual([a.q6.value, a.q6.source], ['LinkedIn', 'saved']);
  assert.ok(!a.q4, 'personal questions are never answered');
  assert.ok(!a.q5, 'nothing to answer it with');
  assert.equal(r.json.engine, 'rules');
  assert.match(r.json.why, /key/i);
  assert.equal(claudeCalls().length, n);
  // someone else's job: no
  assert.equal((await bob.post('/api/me/autofill/answer', { matchId, questions: QUESTIONS })).status, 404);
});

test('with an AI service: the rest written as the candidate; kept for the next fill', async () => {
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  const n = claudeCalls().length;
  const qs = [...QUESTIONS,
    { id: 'q7', label: 'Which of these have you used?', kind: 'checkbox', options: ['Kubernetes', 'Terraform'] },
    { id: 'q8', label: 'Please list two references', kind: 'textarea' }];
  let r = await alice.post('/api/me/autofill/answer', { matchId, questions: qs });
  assert.equal(r.status, 200, r.body);
  assert.equal(claudeCalls().length, n + 1, 'one AI call for the questions left');
  let a = Object.fromEntries(r.json.answers.map((x) => [x.id, x]));
  assert.equal(a.q1.source, 'saved', 'saved answers still come first');
  assert.equal(a.q5.source, 'ai');
  assert.match(a.q5.value, /improved a slow system/);
  assert.deepEqual(a.q7.values, ['Kubernetes']);
  assert.ok(!a.q8, 'an empty AI answer stays empty');
  assert.ok(!a.q4);
  assert.equal(r.json.engine, 'ai');
  // what the AI was given: the questions, earlier answers, the resume, the job (no personal question)
  const body = JSON.parse(claudeCalls().at(-1).body);
  assert.match(body.messages[0].content, /<earlier_answers>[\s\S]*willing to relocate/);
  assert.match(body.messages[0].content, /Birch Payments/);
  assert.match(body.messages[0].content, /Cobalt Freight/);
  assert.doesNotMatch(body.messages[0].content, /gender/);
  assert.match(body.system, /Never answer questions about gender/);

  // the same form again: no new AI call
  r = await alice.post('/api/me/autofill/answer', { matchId, questions: qs });
  assert.equal(claudeCalls().length, n + 1);
  a = Object.fromEntries(r.json.answers.map((x) => [x.id, x]));
  assert.equal(a.q5.source, 'ai');
  assert.match(a.q5.value, /improved a slow system/);
});

test('profile: experience by skill written from the resume, edited and saved', async () => {
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  let r = await alice.post(`/api/profiles/${pid}/skill-notes`, {});
  assert.equal(r.status, 200, r.body);
  assert.equal(r.json.engine, 'rules');
  assert.ok(r.json.notes.some((x) => x.skill === 'C#'));

  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  r = await alice.post(`/api/profiles/${pid}/skill-notes`, {});
  assert.equal(r.json.engine, 'ai');
  assert.deepEqual(r.json.notes, [{ skill: 'C#', years: 6, text: 'I have written C# services for six years at Birch Payments and Maple Systems. (mock)' }]);

  r = await alice.put(`/api/profiles/${pid}`, { skillNotes: [...r.json.notes, { skill: '', text: 'no skill' }, { skill: 'Go', years: 'x', text: ' Some Go. ' }] });
  assert.equal(r.status, 200, r.body);
  assert.deepEqual(r.json.profile.skillNotes.map((x) => [x.skill, x.years, x.text]), [['C#', 6, r.json.profile.skillNotes[0].text], ['Go', null, 'Some Go.']]);
  assert.equal((await bob.post(`/api/profiles/${pid}/skill-notes`, {})).status, 404);
});

test('open questions about you: the cover letter written for this job; the AI also gets it, the tailored resume and the hint', async () => {
  const { letterBody, ABOUT_YOU } = await import('../src/form-answers.js');
  const { getDb } = await import('../src/store.js');
  const LETTER = 'Dear Hiring Team,\n\nI build C# services on Azure and want to bring that to Cobalt Freight.\n\nAt Birch Payments I moved the billing services to Azure App Service.\n\nSincerely,\nAlice Example';
  assert.equal(letterBody(LETTER), 'I build C# services on Azure and want to bring that to Cobalt Freight.\n\nAt Birch Payments I moved the billing services to Azure App Service.');
  assert.equal(letterBody(LETTER, 80), 'I build C# services on Azure and want to bring that to Cobalt Freight.', 'whole paragraphs that fit');
  for (const q of ['What should we know about you?', 'Tell us about yourself', 'Why are you interested in this role?', 'Why do you want to work at Acme?']) assert.match(q, ABOUT_YOU, q);
  assert.doesNotMatch('Describe your experience with C#', ABOUT_YOU);

  // no AI service: answered from the letter (greeting and sign-off left out); an optional "anything else" stays empty
  await alice.put('/api/me/keys', { anthropic: { key: '' } });
  await alice.put('/api/me/tailor', { mode: 'auto', serverKey: false });
  assert.equal((await alice.patch(`/api/matches/${matchId}`, { coverLetter: LETTER })).status, 200);
  const about = { id: 'a1', label: 'What should we know about you?', kind: 'textarea', required: true };
  let r = await alice.post('/api/me/autofill/answer', { matchId, questions: [about, { id: 'a2', label: "Anything else you'd like to share?", kind: 'textarea' }] });
  assert.equal(r.status, 200, r.body);
  let a = Object.fromEntries(r.json.answers.map((x) => [x.id, x]));
  assert.equal(a.a1.source, 'letter');
  assert.match(a.a1.value, /^I build C# services/);
  assert.doesNotMatch(a.a1.value, /Dear|Sincerely/);
  assert.ok(!a.a2, 'optional: left empty');

  // with an AI service: a question it couldn't answer under the old rules is asked again, with the form's hint;
  // it sees the cover letter written for this job
  await alice.put('/api/me/keys', { anthropic: { key: 'sk-ant-api03-alicetestkey0123456789' } });
  const llm = { id: 'p1', label: 'What’s your most complex project with LLM?', hint: 'Please provide context (scale of data, technical complexities, fine-tuning, ...) In case you have very few LLM experiment, please present a product engineering/AI project.', kind: 'textarea', required: true };
  const m = getDb().matches.get(matchId);
  getDb().matches.update(matchId, { formAnswers: { ...m.formAnswers, [normQuestion(llm.label, 'Cobalt Freight')]: { value: '', values: [], source: 'none' } } });
  const n = claudeCalls().length;
  r = await alice.post('/api/me/autofill/answer', { matchId, questions: [llm, about] });
  assert.equal(claudeCalls().length, n + 1, 'asked again');
  a = Object.fromEntries(r.json.answers.map((x) => [x.id, x]));
  assert.equal(a.p1.source, 'ai');
  assert.equal(a.a1.source, 'letter', 'kept from before');
  const body = JSON.parse(claudeCalls().at(-1).body);
  assert.match(body.messages[0].content, /<cover_letter>[\s\S]*bring that to Cobalt Freight/);
  assert.match(body.messages[0].content, /"hint":"Please provide context/);
  assert.match(body.system, /most complex[\s\S]*Never claim experience with X/);
  assert.match(body.system, /What should we know about you\?/);
});
