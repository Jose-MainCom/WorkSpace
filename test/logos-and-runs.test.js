// 2026-12-25 fixes: company icons (listing logos + /api/logo), every job a search finds queued ("All it finds"),
// form answers through the project's Codex when Tailor has no AI, and date questions.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch, mockCalls } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { logoOf } from '../src/normalize.js';
import { cleanDomain, companyIcon } from '../src/logos.js';
import { validateProfile } from '../src/profiles.js';
import { cleanQuestions } from '../src/form-answers.js';

const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-logos-'));
let server; let alice;

const BASE = { fullName: 'Alice Example', email: 'alice.candidate@example.com', phone: '555-0100', location: 'Austin, TX', skills: 'react', workTypes: ['remote'], country: 'us' };
const CODEX = {
  CUSTOM_AI_BASE_URL: 'https://ai.example.test/v1', CUSTOM_AI_API_KEY: 'sk-codex-0123456789abcdef', CUSTOM_AI_MODEL: 'gpt-mock-sol',
  CUSTOM_AI_WIRE: 'responses', CUSTOM_AI_HEADERS: '{"x-team":"jobs"}', CUSTOM_AI_LABEL: 'Codex',
};

before(async () => {
  installMockFetch();
  delete process.env.ANTHROPIC_API_KEY;
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0',
  });
  const { createServer } = await import('../src/server.js');
  server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const admin = client(base);
  assert.equal((await admin.post('/api/auth/login', { email: 'owner@example.com', password: 'owner-password-1' })).status, 200);
  alice = client(base);
  assert.equal((await alice.post('/api/auth/register', { name: 'alice', email: 'alice@example.com', password: 'alice-password-1', agree: true })).status, 201);
  for (const u of (await admin.get('/api/admin/users?status=pending')).json.users) {
    assert.equal((await admin.patch(`/api/admin/users/${u.id}`, { status: 'approved' })).status, 200);
  }
  assert.equal((await alice.post('/api/auth/login', { email: 'alice@example.com', password: 'alice-password-1' })).status, 200);
});
after(() => {
  server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true });
  for (const k of Object.keys(CODEX)) delete process.env[k];
});

test('a listing logo is picked up from the job boards\' fields (https only)', () => {
  assert.equal(logoOf({ title: 'x', company_logo: 'https://cdn.example.com/acme.png' }), 'https://cdn.example.com/acme.png');
  assert.equal(logoOf({ companyLogoUrl: 'https://cdn.example.com/b.svg' }), 'https://cdn.example.com/b.svg');
  assert.equal(logoOf({ employer: { name: 'Birch', logo: 'https://cdn.example.com/birch.png' } }), 'https://cdn.example.com/birch.png');
  assert.equal(logoOf({ company: { logo: { url: 'https://cdn.example.com/c.png' } } }), 'https://cdn.example.com/c.png');
  assert.equal(logoOf({ company_logo: 'http://cdn.example.com/plain.png' }), '', 'not https');
  assert.equal(logoOf({ company_logo: 'javascript:alert(1)' }), '');
  assert.equal(logoOf({ description: 'https://cdn.example.com/acme.png' }), '', 'only fields named for a logo');
  assert.equal(logoOf(null), '');
});

test('company icons: a bare domain only; found ones and misses kept', async () => {
  assert.equal(cleanDomain('www.Acme.com'), 'acme.com');
  for (const bad of ['', 'localhost', 'acme', 'http://acme.com', 'acme.com/path', '127.0.0.1', 'a b.com']) assert.equal(cleanDomain(bad), '', bad);
  let calls = 0;
  const fake = async (u) => {
    calls++;
    assert.equal(u, 'https://icons.duckduckgo.com/ip3/maple.example.ico');
    return new Response(Buffer.from('GIF89a'), { headers: { 'content-type': 'image/gif' } });
  };
  const a = await companyIcon('maple.example', { fetchImpl: fake });
  assert.equal(a.type, 'image/gif');
  assert.equal(String(a.body), 'GIF89a');
  await companyIcon('maple.example', { fetchImpl: fake });
  assert.equal(calls, 1, 'kept in memory');
  const html = async () => new Response('<html>', { headers: { 'content-type': 'text/html' } });
  assert.equal(await companyIcon('oak.example', { fetchImpl: html }), null, 'not an image');
  assert.equal(await companyIcon('not a domain', { fetchImpl: () => assert.fail('never asked') }), null);
});

test('GET /api/logo: the icon, or 404; members only', async () => {
  const n = mockCalls.length;
  let r = await alice.get('/api/logo?d=acme.icon.test');
  assert.equal(r.status, 200);
  assert.equal(r.headers['content-type'], 'image/png');
  assert.equal(r.headers['x-content-type-options'], 'nosniff');
  assert.match(r.headers['content-security-policy'], /sandbox/);
  assert.ok(mockCalls.slice(n).some((c) => c.host === 'icons.duckduckgo.com' && c.url.endsWith('/ip3/acme.icon.test.ico')), 'only the domain is sent');
  r = await alice.get('/api/logo?d=nothing.example');
  assert.equal(r.status, 404);
  r = await alice.get('/api/logo?d=http%3A%2F%2Fevil');
  assert.equal(r.status, 404);
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await client(base).get('/api/logo?d=acme.icon.test')).status, 401);
});

test('"All it finds": maxPerRun 0 is the default; numbers still allowed', () => {
  assert.equal(validateProfile({ ...BASE, label: 'x' }).auto.maxPerRun, 0);
  assert.equal(validateProfile({ ...BASE, label: 'x', auto: { maxPerRun: 'all' } }).auto.maxPerRun, 0);
  assert.equal(validateProfile({ ...BASE, label: 'x', auto: { maxPerRun: '50' } }).auto.maxPerRun, 50);
});

test('every job a search finds is queued; a job found again later brings its logo', async () => {
  const p = (await alice.post('/api/profiles', { ...BASE, label: 'React' })).json.profile;
  const { queueJobs } = await import('../src/autopilot.js');
  const { getDb } = await import('../src/store.js');
  const jobs = Array.from({ length: 40 }, (_, i) => ({ title: `React Engineer ${i}`, company: `Co${i}`, url: `https://boards.greenhouse.io/co${i}/jobs/${1000 + i}`, workType: 'remote' }));
  const added = queueJobs(getDb().profiles.get(p.id), jobs, { reason: 'manual' });
  assert.equal(added.added.length, 40, 'no limit by default');
  const again = queueJobs(getDb().profiles.get(p.id), [{ ...jobs[3], logo: 'https://cdn.example.com/co3.png' }, { ...jobs[4], logo: 'http://cdn.example.com/no.png' }], { reason: 'manual' });
  assert.equal(again.added.length, 0, 'not queued twice');
  const byUrl = (u) => getDb().matches.filter((m) => m.profileId === p.id && m.job.url === u)[0];
  assert.equal(byUrl(jobs[3].url).job.logo, 'https://cdn.example.com/co3.png');
  assert.equal(byUrl(jobs[4].url).job.logo, undefined, 'https only');
});

test('date questions: the format the AI should answer in', () => {
  const qs = cleanQuestions([
    { id: 'd1', label: 'Earliest start date', kind: 'date', options: ['date'] },
    { id: 'd2', label: 'Graduation month', kind: 'date', options: ['month'] },
  ]);
  assert.deepEqual(qs.map((q) => [q.kind, q.format, q.options.length]), [['date', 'YYYY-MM-DD', 0], ['date', 'YYYY-MM', 0]]);
});

test('form answers: the project\'s Codex when Tailor has no AI of its own; FORM_AI_CODEX=off turns it off', async () => {
  const { answerPlan, answerQuestions } = await import('../src/form-answers.js');
  const { getDb } = await import('../src/store.js');
  const user = getDb().users.filter((u) => u.email === 'alice@example.com')[0];
  assert.notEqual(answerPlan(user).engine, 'ai', 'no AI anywhere');
  Object.assign(process.env, CODEX);
  try {
    const plan = answerPlan(user);
    assert.equal(plan.engine, 'ai');
    assert.equal(plan.provider, 'custom');
    assert.equal(plan.fallback, true);
    const profile = { fullName: 'Alice Example', resumeText: 'Alice Example\nSkills\nReact, TypeScript\nExperience\nSoftware Engineer, Birch (2020 – present)\n• Built React apps' };
    const match = { id: 'm1', job: { title: 'React Engineer', company: 'Acme' } };
    const n = mockCalls.length;
    const r = await answerQuestions(user, profile, match, [{ id: 'q1', label: 'Describe a hard bug you fixed', kind: 'textarea', required: true }]);
    assert.equal(r.engine, 'ai', r.why);
    assert.equal(r.answers[0].source, 'ai');
    assert.ok(mockCalls.slice(n).some((c) => c.host === 'ai.example.test' && c.url.endsWith('/v1/responses')));
    process.env.FORM_AI_CODEX = 'off';
    assert.notEqual(answerPlan(user).engine, 'ai');
  } finally {
    delete process.env.FORM_AI_CODEX;
    for (const k of Object.keys(CODEX)) delete process.env[k];
  }
});
