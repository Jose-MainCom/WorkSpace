// "Before you apply" check (⚡ Auto apply): restrictions and gaps read from a job description.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyCheck, withConfirmed } from '../src/apply-check.js';

const profile = {
  resumeText: 'Alice Example\nBackend engineer', yearsExperience: 4, location: 'Austin, TX',
  workTypes: ['remote', 'hybrid'], salaryMin: 130000,
};
const long = (s) => `${s} ${'We build freight software with a friendly team. '.repeat(8)}`;
const match = (job, description, extra = {}) => ({ job: { title: 'Engineer', url: 'https://www.linkedin.com/jobs/view/1', platform: 'linkedin', ...job }, description, ...extra });
const kinds = (c) => [...c.blockers, ...c.warnings].map((x) => x.kind).sort();

test('a clean job is ready; how to apply depends on the site', () => {
  const c = applyCheck(profile, match({ workType: 'remote' }, long('Node.js services.')));
  assert.equal(c.level, 'ready');
  assert.deepEqual(kinds(c), []);
  assert.match(c.how, /LinkedIn forbids automated applying/);
  assert.match(applyCheck(profile, match({ url: 'https://boards.greenhouse.io/x/jobs/1', platform: 'greenhouse', workType: 'remote' }, long('x'))).how, /Greenhouse/);
});

test('restrictions in the description and gaps against the profile', () => {
  const c = applyCheck(profile, match(
    { title: 'Senior Engineer', workType: 'onsite', location: 'Denver, CO', salaryMax: 110000, missingSkills: ['Kubernetes', 'Go'] },
    long(`7+ years of experience with distributed systems. Active Secret clearance required. Must be a U.S. citizen.
      We are unable to provide visa sponsorship. Bachelor's degree in Computer Science required. AWS Certified Solutions Architect preferred.
      Travel up to 25%. Fluent in Spanish. Participate in an on-call rotation.`),
    { tailored: { missingSkills: ['Kubernetes'] } },
  ));
  assert.equal(c.level, 'review');
  assert.deepEqual(kinds(c), ['certification', 'citizenship', 'clearance', 'degree', 'language', 'location', 'salary', 'shift', 'skills', 'sponsorship', 'travel', 'worktype', 'years']);
  assert.deepEqual(c.study, ['Kubernetes', 'Go']);
  assert.match(c.warnings.find((w) => w.kind === 'years').text, /7\+ years.*profile has 4/);
  assert.match(c.warnings.find((w) => w.kind === 'travel').text, /25%/);
  assert.match(c.warnings.find((w) => w.kind === 'certification').text, /AWS Certified Solutions Architect/);
});

test('blocked: no description, no resume, tailoring failed', () => {
  const c = applyCheck({ ...profile, resumeText: '' }, match({ workType: 'remote' }, 'Short snippet.', { tailorError: 'No key' }));
  assert.equal(c.level, 'blocked');
  assert.deepEqual(c.blockers.map((b) => b.kind), ['description', 'resume', 'tailor']);
});

test('sponsorship wording', () => {
  for (const text of ['We are unable to sponsor visas.', 'We will not sponsor H-1B.', 'No visa sponsorship.', 'Candidates must work without sponsorship.', 'We do not provide sponsorship.']) {
    assert.ok(kinds(applyCheck(profile, match({ workType: 'remote' }, long(text)))).includes('sponsorship'), text);
  }
});

test('no false alarms from everyday words', () => {
  const c = applyCheck(profile, match({ workType: 'hybrid', location: 'Austin, TX' },
    long('Use MS Office required daily. We sponsor hackathons. Our 360 degree reviews. Travel is optional. We support remote work.')));
  assert.deepEqual(kinds(c), []);
});

test('confirmed reasons: listed as confirmed, no longer "check first"; blockers stay', () => {
  const m = match({ workType: 'remote' }, long('We are unable to provide visa sponsorship. Travel up to 25%.'));
  assert.equal(applyCheck(profile, m).level, 'review');
  let c = applyCheck(profile, { ...m, confirmed: { sponsorship: '2026-12-18T00:00:00Z' } });
  assert.equal(c.level, 'review', 'travel left');
  c = applyCheck(profile, { ...m, confirmed: { sponsorship: 'x', travel: 'x' } });
  assert.equal(c.level, 'ready');
  assert.deepEqual(c.warnings.map((w) => [w.kind, w.confirmed]), [['sponsorship', true], ['travel', true]]);
  assert.equal(withConfirmed(c, {}).level, 'review', 'taken back');
  const blocked = { level: 'blocked', blockers: [{ kind: 'description', text: 'x' }], warnings: [{ kind: 'travel', text: 't' }] };
  assert.equal(withConfirmed(blocked, { travel: 'x', description: 'x' }).level, 'blocked');
});
