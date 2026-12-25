// ATS match: the posting's keywords found in a resume, before (uploaded) → after (tailored). Pure scoring, then saved
// on a job when it is tailored, re-scored when the resume changes, and filled in for jobs tailored earlier.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { installMockFetch } from '../dev/mock-fetch.js';
import { client } from './helpers.js';
import { atsKeywords, atsFor, atsUpdate, roleWords, scoreText } from '../src/ats-score.js';

const RESUME = 'Jane Doe\nSoftware Engineer\nSkills\nReact, JavaScript, Node.js\nExperience\nEngineer | Acme | 2019 - Present\n- Built React apps with JavaScript';
const TAILORED = 'Jane Doe\nFrontend Engineer\nSkills\nReact, TypeScript, JavaScript, Node.js, GraphQL\nExperience\n- Built accessible UIs in React and TypeScript';
const JOB = { title: 'Senior Frontend Engineer (Remote)', tags: ['TypeScript'] };
const DESC = 'We use React, TypeScript, GraphQL and AWS.\nNice to have: Kubernetes.\nYou will build accessible UIs.';

test('keywords: required skills, the role in the title, the tailoring\'s words; nice-to-haves left out', () => {
  assert.deepEqual(roleWords('Sr. Backend Developer (Remote) - Payments'), ['backend', 'engineer']);
  assert.deepEqual(roleWords('Senior Software Engineer II'), ['software', 'engineer']);
  const k = atsKeywords(JOB, DESC, { extra: ['accessible UIs', 'GraphQL', 'design systems', 'x'.repeat(60)] });
  const by = Object.fromEntries(k.map((x) => [x.label, [x.kind, x.weight]]));
  assert.deepEqual(by.TypeScript, ['skill', 2], 'a tag weighs more');
  assert.deepEqual(by['Frontend Engineer'], ['title', 2], 'the role without the level');
  assert.deepEqual(by['accessible UIs'], ['phrase', 1]);
  assert.ok(by.React && by.AWS && by['design systems']);
  assert.equal(k.filter((x) => x.label === 'GraphQL').length, 1, 'a word already found as a skill is not counted twice');
  assert.ok(!k.some((x) => /kubernetes/i.test(x.label)), 'nice to have');
  assert.ok(!k.some((x) => x.label.length > 40), 'long "words" are not keywords');
});

test('score before → after, what tailoring added, what is still missing; redone only when its inputs change', () => {
  const match = { job: JOB, description: DESC, tailored: { keywords: ['accessible UIs', 'design systems'] }, resume: { text: TAILORED } };
  const a = atsFor({ resumeText: RESUME }, match);
  assert.equal(a.before, 11); // React (1) of 2 + 2 + 1 + 1 + 1 + 1 + 1
  assert.equal(a.after, 78);
  assert.deepEqual(a.missing, ['AWS', 'design systems']);
  assert.ok(a.gained.includes('TypeScript') && a.gained.includes('Frontend Engineer') && a.gained.includes('accessible UIs'));
  assert.ok(!a.gained.includes('React'), 'already on the uploaded resume');
  // plural / Developer = Engineer, phrases need their words together
  const s = scoreText(atsKeywords({ title: 'Frontend Developer' }, '', { extra: ['design systems'] }), 'Frontend engineers\nDesign system work.');
  assert.equal(s.score, 100);
  assert.equal(scoreText(atsKeywords({ title: 'Engineer' }, '', { extra: ['design systems'] }), 'systems design engineer').missing[0], 'design systems');

  const saved = { ...match, ats: a };
  assert.equal(atsUpdate({ resumeText: RESUME }, saved), undefined, 'nothing changed: no write');
  assert.equal(atsUpdate({ resumeText: `${RESUME}\nAWS` }, saved).before, 22, 'a new resume: a new "before"');
  assert.equal(atsUpdate({ resumeText: RESUME }, { ...saved, resume: { text: `${TAILORED}\nAWS` } }).after, 89);
  assert.equal(atsFor({ resumeText: '' }, { job: JOB, description: DESC }), null, 'no resume: no score');
  assert.equal(atsUpdate({ resumeText: '' }, { job: JOB, description: DESC }), undefined);
  const only = atsFor({ resumeText: RESUME }, { job: JOB, description: DESC });
  assert.deepEqual([only.before, only.after, only.gained], [14, null, []], 'letter only: React of 2 + 2 + 1 + 1 + 1');
});

test('checks: the job\'s role among the resume\'s titles, the years asked for, a resume that reads cleanly', async () => {
  const { atsChecks, resumeTitles, resumeReadability } = await import('../src/ats-score.js');
  const { resumeText } = await import('../src/resume-text.js');
  const { readFileSync } = await import('node:fs');
  const text = resumeText(readFileSync(new URL('./fixtures/resume-chrome.pdf', import.meta.url)), 'resume.pdf');
  // "Title — Company — Dates" lines count too
  assert.deepEqual(resumeTitles(text), ['Senior Software Engineer', 'Software Engineer', 'Junior Developer']);
  assert.deepEqual(resumeReadability(text), []);

  const kinds = (list) => Object.fromEntries(list.map((c) => [c.kind, c.ok]));
  let c = atsChecks({ resumeText: text }, { title: 'Senior Frontend Engineer (Remote)' }, 'You have 8+ years of experience with React.');
  assert.deepEqual(kinds(c), { title: false, years: false, readable: true });
  assert.match(c.find((x) => x.kind === 'years').text, /asks for 8\+ years; your resume shows 7/);
  c = atsChecks({ resumeText: text, yearsExperience: 9 }, { title: 'Software Developer II' }, 'You have 8+ years of experience.');
  assert.deepEqual(kinds(c), { title: true, years: true, readable: true }, 'Developer = Engineer; the profile\'s years win');
  assert.equal(atsChecks({ resumeText: text }, { title: 'Engineer' }, '').some((x) => x.kind === 'years'), false, 'no years asked: no check');
  assert.deepEqual(atsChecks({ resumeText: '' }, { title: 'Engineer' }, ''), []);

  // what applicant systems trip over
  assert.match(resumeReadability('Jane Doe\nEngineer')[0], /scanned image/);
  const body = `${'Built services in Node.js and React for many customers across the US. '.repeat(8)}`;
  const bad = resumeReadability(`Jane Doe\nE x p e r i e n c e\nS k i l l s\n${body}\uFFFD\uFFFD\uFFFD\uFFFD\uFFFD`);
  assert.equal(bad.length, 4, bad.join('\n')); // garbled, spaced letters, no headings, no email
  assert.deepEqual(resumeReadability(`Jane Doe\njane@example.com\nExperience\nEngineer | Acme | 2020 - Present\n${body}`), []);
});

// ---------------------------------------------------------------- through the API
const realFetch = globalThis.fetch;
const tmp = mkdtempSync(path.join(tmpdir(), 'jc-ats-'));
let server; let alice; let bob;
before(async () => {
  installMockFetch();
  Object.assign(process.env, {
    DATA_DIR: tmp, SITES_DB: path.join(tmp, 'sites.json'),
    SITES_SEED: new URL('../dev/sites.demo.json', import.meta.url).pathname,
    ADMIN_EMAIL: 'owner@example.com', ADMIN_PASSWORD: 'owner-password-1',
    DISCOVER: '0', RATE_LIMIT_PER_MIN: '1000', AUTOPILOT: '0',
  });
  delete process.env.ANTHROPIC_API_KEY;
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
});
after(() => { server.close(); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

test('tailoring saves the ATS match; a new resume re-scores it; the fill-in route is the owner\'s and free', async () => {
  const PROFILE = { label: 'ATS', fullName: 'Jane Doe', email: 'jane.candidate@example.com', phone: '555-010-0000', skills: 'react, node',
    workTypes: ['remote', 'hybrid', 'onsite'], country: 'us', resumeText: RESUME };
  const p = (await alice.post('/api/profiles', PROFILE)).json.profile;
  const csv = 'title,company,url,location,workType\nSenior Frontend Engineer,Acme,https://boards.greenhouse.io/acme/jobs/2001,Remote,remote\n';
  assert.equal((await alice.post(`/api/profiles/${p.id}/import`, { text: csv })).json.added, 1);
  const [job] = (await alice.get(`/api/profiles/${p.id}/matches?limit=5`)).json.matches;
  // queued: scored at once; here only the title is known (a link), so the fit isn't that one keyword's score
  assert.ok(job.ats && job.ats.after === null, JSON.stringify(job.ats));
  const { atsFit } = await import('../src/ats-score.js');
  assert.equal(atsFit(job.ats), null, JSON.stringify(job.ats.kw));
  assert.equal(atsFit({ ...job.ats, kw: ['2t:frontend engineer|Frontend Engineer'] }), null);
  assert.equal(atsFit({ ...job.ats, kw: ['2t:frontend engineer|Frontend Engineer', '1s:react'], before: 50 }), 50);

  const desc = `${DESC}\n${'Ship a fast, accessible web app with React and TypeScript for millions of people. '.repeat(6)}`;
  const r = await alice.post(`/api/matches/${job.id}/tailor`, { description: desc, resume: true });
  assert.equal(r.status, 200, r.body);
  const a = r.json.match.ats;
  assert.ok(a && a.before != null && a.after != null, JSON.stringify(a));
  assert.ok(a.after >= a.before, `${a.before} → ${a.after}`);
  // "almost all" (the default): the posting's missing skills go into the tailored resume, the least asked-for left out
  assert.ok(a.gained.includes('AWS') && !a.missing.includes('AWS'), JSON.stringify(a));
  assert.ok(a.missing.includes('Kubernetes'), JSON.stringify(a.missing));
  assert.ok(a.skills.miss.includes('Kubernetes') && a.skills.have.includes('React') && a.skills.have.includes('AWS') && !a.skills.have.some((x) => /Engineer/.test(x)), JSON.stringify(a.skills));
  assert.equal(r.json.match.job.fit, a.after, 'fit = the tailored resume\'s ATS match');
  assert.ok(a.checks.some((x) => x.kind === 'readable'), JSON.stringify(a.checks));
  const up = await alice.post('/api/resume/parse', { text: `${RESUME}\n${'Shipped React and Node.js features. '.repeat(12)}` });
  assert.equal(up.status, 200, up.body);
  assert.ok(up.json.readability.some((x) => /email/.test(x)), 'no email in that text');

  // nothing out of date: the fill-in route writes nothing; other people: 404
  assert.deepEqual((await alice.post(`/api/profiles/${p.id}/ats`, {})).json.matches, []);
  assert.equal((await bob.post(`/api/profiles/${p.id}/ats`, {})).status, 404);

  // the profile's resume now shows AWS: the "before" goes up when the profile is saved
  const put = await alice.put(`/api/profiles/${p.id}`, { ...PROFILE, resumeText: `${RESUME}\nAWS, GraphQL` });
  assert.equal(put.status, 200, put.body);
  const [again] = (await alice.get(`/api/profiles/${p.id}/matches?limit=5`)).json.matches;
  assert.ok(again.ats.before > a.before, `${a.before} → ${again.ats.before}`);

  // a job tailored before the score existed: filled in once by the route (the page asks for it), then left alone
  const { getDb } = await import('../src/store.js');
  getDb().matches.update(job.id, { ats: null });
  const fill = (await alice.post(`/api/profiles/${p.id}/ats`, { ids: [job.id] })).json.matches;
  assert.deepEqual(fill.map((x) => [x.id, x.ats.before]), [[job.id, again.ats.before]]);
  assert.deepEqual((await alice.post(`/api/profiles/${p.id}/ats`, { ids: [job.id] })).json.matches, []);

  // ⚡ re-check hands the scores back with the checks
  const rc = (await alice.post(`/api/profiles/${p.id}/recheck`, {})).json;
  assert.ok(rc.matches.every((x) => 'ats' in x));
});

test('a higher ATS match, truthfully: skills they have and a title they can back', async () => {
  const { atsBoost, backedRole } = await import('../src/tailor.js');
  const { scoreText, atsKeywords } = await import('../src/ats-score.js');
  const resumeText = `Sam Rivers\nSenior Software Engineer\nsam@example.com\n\nExperience\nSenior Software Engineer | Birch Payments | 2020 – Present\n• Built React and TypeScript screens\n\nSkills\nReact, TypeScript, Node.js, PostgreSQL, Docker`;
  const profile = { skills: ['react', 'typescript', 'node', 'postgres', 'docker', 'graphql'], resumeText };
  const job = { title: 'Frontend Engineer (Remote)', description: 'You will build with React, TypeScript and GraphQL. Experience with Kubernetes.' };

  // the title: the noun (Engineer) is theirs, Frontend is backed by React; their level, not the posting's
  assert.equal(backedRole(profile, job), 'Senior Frontend Engineer');
  assert.equal(backedRole(profile, { title: 'Data Scientist' }), '', 'never a role they have not had');
  assert.equal(backedRole(profile, { title: 'iOS Engineer' }), '', 'iOS is not among their skills');
  assert.equal(backedRole({ ...profile, resumeText: '' }, job), '', 'no resume titles: nothing to back it');

  const resume = { engine: 'ai', changes: ['Put React first'], doc: {
    name: 'Sam Rivers', headline: 'Senior Software Engineer', contact: [], summary: 'Engineer.',
    skills: [{ group: 'Frontend', items: ['React', 'TypeScript'] }],
    experience: [{ title: 'Senior Software Engineer', company: 'Birch Payments', dates: '2020 – Present', location: '', bullets: ['Built React and TypeScript screens'] }],
    education: [], extra: [],
  } };
  const out = atsBoost(resume, profile, job);
  assert.deepEqual(out.boosted.skills, ['GraphQL'], 'on the profile and asked for; Kubernetes is not theirs');
  assert.ok(out.doc.skills.flat().some((g) => g.items.includes('GraphQL')));
  assert.ok(!out.text.includes('Kubernetes'));
  assert.equal(out.doc.headline, 'Senior Frontend Engineer | Senior Software Engineer');
  assert.equal(out.changes[0], 'Put React first');
  assert.ok(out.changes.some((c) => /Added GraphQL .*ATS keywords/.test(c)) && out.changes.some((c) => /^Headline/.test(c)), JSON.stringify(out.changes));
  assert.equal(resume.doc.skills[0].items.length, 2, 'the input is left alone');
  // the score goes up
  const kws = atsKeywords(job, job.description, { have: new Set(profile.skills) });
  const { resumePlainText } = await import('../src/resume-doc.js');
  const pct = (t) => scoreText(kws, t).score;
  assert.ok(pct(out.text) > pct(resumePlainText(resume.doc)), `${pct(resumePlainText(resume.doc))} → ${pct(out.text)}`);
  // the title check: a warning for the uploaded resume, fine once the tailored headline says it
  const { atsChecks } = await import('../src/ats-score.js');
  assert.equal(atsChecks(profile, job, '').find((c) => c.kind === 'title').ok, false);
  assert.match(atsChecks(profile, job, '', out.text).find((c) => c.kind === 'title' && c.ok).text, /tailored resume's headline says "Frontend Engineer"/);
  // one note on the headline: the rules' own "Headline: …" line gives way
  assert.equal(atsBoost({ ...resume, changes: ['Headline: your title with React'] }, profile, job).changes.filter((c) => /^Headline/.test(c)).length, 1);
  // nothing to add: the same object back
  assert.equal(atsBoost(out, profile, job), out);
});
