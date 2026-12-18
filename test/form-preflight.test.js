// Before applying: a Greenhouse form's questions from its public API, and who answers each one (src/form-preflight.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { greenhouseApiUrl, greenhouseQuestions, coverage, answerGaps } from '../src/form-preflight.js';
import { usPerson, degreeLevel, disciplineOf, autofillData } from '../src/apply-lookup.js';

test('the questions API address from a Greenhouse form URL', () => {
  assert.equal(greenhouseApiUrl('https://job-boards.greenhouse.io/purestorage/jobs/8496198'), 'https://boards-api.greenhouse.io/v1/boards/purestorage/jobs/8496198?questions=true');
  assert.equal(greenhouseApiUrl('https://boards.greenhouse.io/orbit/jobs/5551234?gh_src=google'), 'https://boards-api.greenhouse.io/v1/boards/orbit/jobs/5551234?questions=true');
  assert.equal(greenhouseApiUrl('https://boards.greenhouse.io/embed/job_app?for=acme&token=4411223'), 'https://boards-api.greenhouse.io/v1/boards/acme/jobs/4411223?questions=true');
  for (const u of ['https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666', 'http://boards.greenhouse.io/acme/jobs/1', 'https://evil.example/acme/jobs/1', 'nope', '']) assert.equal(greenhouseApiUrl(u), '', u);
});

const DATA = { fields: { firstName: 'Sam', location: 'Denver, CO', workAuthorization: 'yes', sponsorship: 'no', formerEmployee: 'no', usPerson: 'yes', exportAffected: 'no', currentCompany: 'Birch', heardFrom: 'Company website', acknowledgePolicies: '' } };
test('who answers each question: the rules, saved answers, nobody', () => {
  const qs = greenhouseQuestions({
    questions: [
      { label: 'Resume/CV', required: true, fields: [{ name: 'resume', type: 'input_file' }, { name: 'resume_text', type: 'textarea' }] },
      { label: 'Have you previously worked for Acme?', required: true, fields: [{ name: 'q1', type: 'multi_value_single_select', values: [{ label: 'No' }, { label: 'Yes' }] }] },
      { label: 'Are you legally authorized to work in the US?', required: true, fields: [{ name: 'q2', type: 'multi_value_single_select', values: [{ label: 'Yes' }, { label: 'No' }] }] },
      { label: 'Personal Information Policy', required: true, fields: [{ name: 'q3[]', type: 'multi_value_multi_select', values: [{ label: 'Acknowledge/Confirm' }] }] },
      { label: 'Gender', required: true, fields: [{ name: 'q4', type: 'multi_value_single_select', values: [{ label: 'Female' }] }] },
      { label: 'Writing sample', required: true, fields: [{ name: 'q5', type: 'input_file' }] },
      { label: 'Favourite office snack?', required: false, fields: [{ name: 'q6', type: 'input_text' }] },
      { label: 'How did you hear about this job?', required: false, fields: [{ name: 'q7', type: 'multi_value_single_select', values: [{ label: 'Referral' }, { label: 'Other' }] }] },
      { label: '', fields: [] },
    ],
    location_questions: [{ label: 'Location (City)', required: true, fields: [{ name: 'location', type: 'input_text' }, { name: 'latitude', type: 'input_hidden' }] }],
  });
  assert.equal(qs.length, 9);
  const who = qs.map((q) => coverage(q, DATA, new Set(['favourite office snack']), 'Acme'));
  assert.deepEqual(who, ['fill', 'fill', 'fill', 'consent', 'personal', 'file', 'saved', 'fill', 'fill']);
  assert.equal(coverage(qs[3], { fields: { ...DATA.fields, acknowledgePolicies: 'yes' } }, new Set(), 'Acme'), 'fill');
  // an answer the options don't have: still open
  assert.equal(coverage({ ...qs[2], options: ['Authorized', 'Not authorized'] }, DATA, new Set(), 'Acme'), '');
});

test('answers to a form\'s open questions become saved answers; U.S. person from work authorization', () => {
  const match = { job: { company: 'Acme' }, formGaps: [{ label: 'Which Acme office?', why: 'open' }, { label: 'Gender', why: 'personal' }] };
  const r = answerGaps({ learnedAnswers: [] }, match, [{ label: 'Which Acme office?', value: 'Austin' }, { label: 'Gender', value: 'x' }, { label: 'Other', value: 'y' }]);
  assert.equal(r.saved, 1);
  assert.deepEqual(r.learned.map((a) => [a.q, a.value]), [['which {company} office', 'Austin']]);
  assert.deepEqual(r.formAnswers['which {company} office'], { value: 'Austin', values: [], source: 'saved' });
  assert.deepEqual(['US citizen', 'Green card holder', 'H-1B visa', 'Not a US citizen, permanent resident', 'Authorized to work', ''].map(usPerson), ['yes', 'yes', 'no', 'yes', '', '']);
});

test('education from the resume: degree level as forms list it, field of study, years; latest job without tailoring', () => {
  const rows = ['B.S. in Computer Science', 'Bachelor of Science, Computer Science', 'BS Computer Science', 'Master of Science in Data Science', 'MBA', 'Ph.D. in Physics', 'Bachelor of Arts']
    .map((d) => [degreeLevel(d), disciplineOf(d)]);
  assert.deepEqual(rows, [["Bachelor's Degree", 'Computer Science'], ["Bachelor's Degree", 'Computer Science'], ["Bachelor's Degree", 'Computer Science'],
    ["Master's Degree", 'Data Science'], ['Master of Business Administration (M.B.A.)', ''], ['Doctor of Philosophy (Ph.D.)', 'Physics'], ["Bachelor's Degree", '']]);
  const resumeText = 'Sam Example\n\nExperience\nSenior Systems Engineer | Acme Storage\nJan 2020 – Present | Denver, CO\n• Built things\n\nEducation\nB.S. in Computer Science | University of Colorado Boulder\n2012 – 2016';
  const f = autofillData({ fullName: 'Sam Example', resumeText }, { id: 'm', job: { title: 'Engineer', company: 'Pure Storage', url: 'https://job-boards.greenhouse.io/x/jobs/1' } }).fields;
  assert.deepEqual([f.school, f.degree, f.degreeName, f.discipline, f.eduStartYear, f.gradYear, f.currentCompany, f.currentTitle],
    ['University of Colorado Boulder', "Bachelor's Degree", 'B.S. in Computer Science', 'Computer Science', '2012', '2016', 'Acme Storage', 'Senior Systems Engineer']);
});
