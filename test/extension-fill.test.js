// The autofill extension's field matching (extension/fill.js): which profile value a form label asks for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlKeys, yesNo, normQuestion, cleanLearned } from '../src/apply-lookup.js';

await import('../extension/fill.js');
const { keyFor, normQuestion: extNorm, NEVER_LEARN, applyFormUrl } = globalThis.JCFill;

test('form labels -> profile fields', () => {
  const cases = {
    'First Name *': 'firstName', 'Legal first name | first_name': 'firstName', 'Last Name': 'lastName', 'Surname': 'lastName',
    'Name *': 'fullName', 'Full name': 'fullName', 'Email *': 'email', 'Email address': 'email', 'Phone': 'phone', 'Mobile number': 'phone',
    'LinkedIn Profile': 'linkedin', 'LinkedIn URL': 'linkedin', 'GitHub URL': 'github', 'Website': 'portfolio', 'Portfolio URL': 'portfolio',
    'Location (City)': 'location', 'Current location': 'location', 'Current company': 'currentCompany', 'Current title': 'currentTitle',
    'Are you legally authorized to work in the United States?': 'workAuthorization',
    'Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?': 'sponsorship',
    'Are you willing to relocate?': 'relocate', 'Cover Letter': 'coverLetter', 'Why do you want to work at Acme?': 'whyThisJob',
    'What are your salary expectations?': 'salary', 'Desired compensation': 'salary', 'When can you start?': 'notice',
    'How many years of experience do you have with React?': 'yearsExperience',
  };
  for (const [label, key] of Object.entries(cases)) assert.equal(keyFor(label), key, label);
});

test('personal and look-alike questions are left alone', () => {
  for (const label of ['Gender', 'Race / Ethnicity', 'Veteran status', 'Disability status', 'Pronouns', 'Are you Hispanic/Latino?', 'Date of birth']) {
    assert.equal(keyFor(label), 'skip', label);
  }
  for (const label of ['Company name of your last employer', 'Reference name', 'School name', 'How did you hear about us?', '']) {
    assert.notEqual(keyFor(label), 'fullName', label);
  }
  assert.equal(keyFor('How did you hear about us?'), 'heardFrom');
});

test('Greenhouse-style questions (Pure Storage form, 2026-12-18): employer, title, worked here before, export rule', () => {
  const cases = {
    'Who is your current (or most recent) employer?*': 'currentCompany', 'What is your current (or most recent) title?*': 'currentTitle',
    'Most recent employer': 'currentCompany', 'Have you previously worked for Everpure (formerly Pure Storage)?*': 'formerEmployee',
    'Have you ever been employed by Acme?': 'formerEmployee', 'Are you a former employee of Acme?': 'formerEmployee',
    'Does the deemed export rule affect your employment by Everpure?*': 'exportAffected', 'Are you a U.S. person?': 'usPerson',
    'How did you hear about this job?': 'heardFrom', 'Country* | country': 'country',
    'Are you authorized to work in the country you are applying to work in?*': 'workAuthorization',
  };
  for (const [label, key] of Object.entries(cases)) assert.equal(keyFor(label), key, label);
  for (const label of ['Have you previously worked with React?', 'Are you a current employee of Acme?', 'Describe a project you worked on before']) {
    assert.equal(keyFor(label), null, label);
  }
  const { POLICY, NOT_POLICY } = globalThis.JCFill;
  const policy = (t) => POLICY.test(t.toLowerCase()) && !NOT_POLICY.test(t.toLowerCase());
  assert.ok(policy('Personal Information Policy | Acknowledge/Confirm'));
  assert.ok(policy('I have read the Candidate Privacy Notice'));
  for (const t of ['Send me text messages about future jobs (SMS policy)', 'Join our talent community', 'I certify that the information in my application is true and complete', 'Subscribe to our newsletter']) {
    assert.equal(policy(t), false, t);
  }
});

test('education questions are filled from the resume, not taken for other questions', () => {
  const cases = { School: 'school', 'School*': 'school', 'Name of your university': 'school', Degree: 'degree', 'Highest level of education': 'degree',
    Discipline: 'discipline', 'Field of study': 'discipline', Major: 'discipline', 'Graduation year': 'gradYear', 'Start date year': 'eduStartYear',
    'When can you start?': 'notice', 'Start date': 'notice' };
  for (const [label, key] of Object.entries(cases)) assert.equal(keyFor(label), key, label);
  assert.equal(keyFor('Do you have a bachelor\'s degree?'), null);
});

test('job ids in application URLs; yes/no answers', () => {
  const a = urlKeys('https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666/apply');
  const b = urlKeys('https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666');
  assert.ok([...a].some((k) => b.has(k)));
  assert.ok(urlKeys('https://boards.greenhouse.io/embed/job_app?for=acme&token=4411223').has('id:4411223'));
  assert.ok(urlKeys('https://jobs.smartrecruiters.com/Acme/744000123456-react-dev').has('id:744000123456'));
  assert.ok(urlKeys('https://apply.workable.com/acme/j/AB12CD34EF/apply/').has('id:ab12cd34ef'));
  assert.deepEqual(['Yes, US citizen', 'No', 'I do not need sponsorship', 'Green card holder', '', 'Maybe'].map(yesNo), ['yes', 'no', 'no', 'yes', '', '']);
});

test('learned answers: the extension and the server word questions the same way', () => {
  const cases = [
    ['Why do you want to work at Acme Corp? *', 'Acme Corp', 'why do you want to work at {company}'],
    ['Are you comfortable working EST hours (required)', '', 'are you comfortable working est hours'],
    ['Experience with C# / .NET?', '', 'experience with c# net'],
    ['  Do you have a valid driver’s licence?  Optional', '', 'do you have a valid driver s licence'],
    ['¿Hablas español?', '', 'hablas español'],
  ];
  for (const [text, company, want] of cases) {
    assert.equal(normQuestion(text, company), want, text);
    assert.equal(extNorm(text, company), want, `extension: ${text}`);
  }
  for (const q of ['Password', 'Passport number', 'Bank account number', 'Social Security Number', 'Date of birth', 'Verification code']) {
    assert.ok(NEVER_LEARN.test(q.toLowerCase()), q);
  }
  for (const q of ['how did you hear about us', 'do you have a valid passport', 'do you have a valid driver’s licence']) assert.ok(!NEVER_LEARN.test(q), q);
  assert.ok(NEVER_LEARN.test('driver’s license number'));
  // the server keeps the newest answer per question, drops empty and personal ones
  const kept = cleanLearned([{ label: 'Gender', value: 'x' }, { label: 'Notice?', value: '' }, { label: 'Team size?', value: '5', at: '2026-01-01T00:00:00Z' }]);
  assert.deepEqual(kept.map((a) => [a.q, a.value, a.kind]), [['team size', '5', 'text']]);
});

test('🤖 automatic applying: only one-page company forms (Greenhouse, Lever, Ashby, Workable), at their form address', () => {
  const lever = 'https://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666';
  const ashby = 'https://jobs.ashbyhq.com/orbitly/0a1b2c3d-1111-4222-8333-444455556666';
  const cases = {
    'https://boards.greenhouse.io/acme/jobs/4411223?gh_src=x#app': 'https://boards.greenhouse.io/acme/jobs/4411223?gh_src=x',
    'https://job-boards.greenhouse.io/acmecloud/jobs/9001': 'https://job-boards.greenhouse.io/acmecloud/jobs/9001',
    'https://boards.greenhouse.io/embed/job_app?for=acme&token=4411223': 'https://boards.greenhouse.io/embed/job_app?for=acme&token=4411223',
    [lever]: `${lever}/apply`, [`${lever}/apply`]: `${lever}/apply`,
    [ashby]: `${ashby}/application`,
    'https://apply.workable.com/nimbusdata/j/AB12CD34EF/': 'https://apply.workable.com/nimbusdata/j/AB12CD34EF/apply/',
    'https://apply.workable.com/j/NB1234': 'https://apply.workable.com/j/NB1234/apply/',
  };
  for (const [u, want] of Object.entries(cases)) assert.equal(applyFormUrl(u), want, u);
  for (const u of ['https://www.linkedin.com/jobs/view/4001', 'https://www.indeed.com/viewjob?jk=1', 'https://boards.greenhouse.io/acme',
    'https://acme.wd5.myworkdayjobs.com/en-US/careers/job/123', 'http://jobs.lever.co/acme/0a1b2c3d-1111-4222-8333-444455556666',
    'https://jobs.lever.co.evil.example/acme/0a1b2c3d-1111-4222-8333-444455556666', 'not a url']) {
    assert.equal(applyFormUrl(u), '', u);
  }
});

test('country, state and city lists (2026-12-20: "dropdowns not selecting country, region, state")', async () => {
  const { bestOption, wantsFor } = globalThis.JCFill;
  const { placeParts } = await import('../src/apply-lookup.js');
  for (const [label, key] of Object.entries({
    'Country *': 'country', 'Country of residence': 'country', 'Country/Region': 'country', 'State *': 'state', 'State / Province': 'state',
    'Province': 'state', 'Region': 'state', 'City': 'city', 'address[city]': 'city', 'Location (City)': 'location',
    'Are you legally authorized to work in the United States?': 'workAuthorization', 'Personal statement': null,
    // Ashby (Help Scout form, 2026-12-20): a country question with options, a place search box
    'What country do you live in?': 'country', 'Please type out the city and state/province/country you live in.': 'location',
    'Where are you currently located?': 'location', 'Which state do you live in?': 'state',
  })) assert.equal(keyFor(label), key, label);
  assert.deepEqual(placeParts('Denver, CO'), { city: 'Denver', state: 'Colorado', stateCode: 'CO' });
  assert.deepEqual(placeParts('Austin, Texas, United States'), { city: 'Austin', state: 'Texas', stateCode: 'TX' });
  assert.deepEqual(placeParts('Toronto, ON'), { city: 'Toronto', state: 'Ontario', stateCode: 'ON' });
  assert.equal(placeParts('London, UK').state, '');

  const opt = (textContent, value = textContent) => ({ textContent, value });
  const f = { country: 'United States', countryCode: 'US', state: 'Colorado', stateCode: 'CO' };
  const pick = (opts, key) => bestOption(opts, wantsFor(key, f), false)?.textContent;
  // not "United States Minor Outlying Islands", which comes first alphabetically
  assert.equal(pick([opt('United States Minor Outlying Islands', 'UM'), opt('United States of America', 'US')], 'country'), 'United States of America');
  assert.equal(pick([opt('Canada'), opt('USA')], 'country'), 'USA');
  assert.equal(pick([opt('Canada', 'CA'), opt('America (US)', 'US')], 'country'), 'America (US)', 'by the option\'s value');
  assert.equal(pick([opt('🇺🇸 United States (+1)'), opt('🇨🇦 Canada (+1)')], 'country'), '🇺🇸 United States (+1)');
  assert.equal(pick([opt('TX'), opt('CO')], 'state'), 'CO');
  assert.equal(pick([opt('Connecticut', 'CT'), opt('Colorado', 'CO')], 'state'), 'Colorado');
  assert.equal(pick([opt('Alabama', 'al'), opt('Colorado', 'co')], 'state'), 'Colorado');
  assert.equal(pick([opt('Canada')], 'country'), undefined, 'nothing that fits: left for the person');
});

test('basic fields and voluntary self-identification (2026-12-20: "Gender, Disability, Race and extra")', () => {
  const { bestOption, eeoKeyFor, eeoWants } = globalThis.JCFill;
  for (const [label, key] of Object.entries({
    'Preferred name': 'preferredName', 'Preferred First Name': 'preferredName', 'Zip code *': 'postalCode', 'Postal Code': 'postalCode',
    'Street address': 'address', 'Address line 1': 'address', 'Address line 2': 'address2', 'Email address': 'email',
    'Are you at least 18 years of age?': 'over18', 'Are you 18 years or older?': 'over18', 'address[city]': 'city',
  })) assert.equal(keyFor(label), key, label);

  // EEO questions stay 'skip' for keyFor; the profile's own answer turns them into a fill, an empty one leaves them alone
  const f = { pronouns: 'she/her', eeo: { gender: 'female', hispanic: 'no', race: 'asian', veteran: 'not', disability: 'decline' } };
  assert.equal(eeoKeyFor('Gender', f), 'gender');
  assert.equal(eeoKeyFor('Are you Hispanic/Latino?', f), 'hispanic');
  assert.equal(eeoKeyFor('Race / Ethnicity', f), 'race');
  assert.equal(eeoKeyFor('Veteran Status', f), 'veteran');
  assert.equal(eeoKeyFor('Disability Status', f), 'disability');
  assert.equal(eeoKeyFor('Pronouns', f), 'pronouns');
  assert.equal(eeoKeyFor('Sexual orientation', f), null, 'not answered in the profile');
  assert.equal(eeoKeyFor('Gender', {}), null);

  const opt = (textContent, value = textContent) => ({ textContent, value });
  const pick = (opts, key, p = f) => bestOption(opts.map((o) => opt(o)), eeoWants(key, p), false)?.textContent;
  const decline = 'Decline To Self Identify';
  assert.equal(pick(['Male', 'Female', decline], 'gender'), 'Female');
  assert.equal(pick(['Female', 'Male', decline], 'gender', { eeo: { gender: 'male' } }), 'Male', 'never "Female" for male');
  assert.equal(pick(['Yes', 'No', decline], 'hispanic'), 'No');
  assert.equal(pick(['Hispanic or Latino', 'Not Hispanic or Latino', decline], 'hispanic', { eeo: { hispanic: 'yes' } }), 'Hispanic or Latino');
  assert.equal(pick(['Hispanic or Latino', 'Not Hispanic or Latino', decline], 'hispanic'), 'Not Hispanic or Latino');
  const races = ['American Indian or Alaskan Native', 'Asian', 'Black or African American', 'Hispanic or Latino', 'White',
    'Native Hawaiian or Other Pacific Islander', 'Two or More Races', decline];
  assert.equal(pick(races, 'race'), 'Asian');
  assert.equal(pick(races, 'race', { eeo: { race: 'white', hispanic: 'yes' } }), 'Hispanic or Latino');
  const vets = ['I am not a protected veteran', 'I identify as one or more of the classifications of a protected veteran', "I don't wish to answer"];
  assert.equal(pick(vets, 'veteran'), 'I am not a protected veteran');
  assert.equal(pick(vets, 'veteran', { eeo: { veteran: 'protected' } }), vets[1], 'never the "not" one');
  const dis = ['Yes, I have a disability, or have had one in the past', 'No, I do not have a disability and have not had one in the past', 'I do not want to answer'];
  assert.equal(pick(dis, 'disability'), 'I do not want to answer');
  assert.equal(pick(dis, 'disability', { eeo: { disability: 'no' } }), dis[1]);
  assert.equal(pick(dis, 'disability', { eeo: { disability: 'yes' } }), dis[0]);
});

test('switches and Yes / No buttons read an answer as on / off (2026-12-21: "switch button not filled")', () => {
  const { yesNoOf } = globalThis.JCFill;
  for (const v of ['Yes', 'yes, I am', 'Y', 'true', 'on', '1']) assert.equal(yesNoOf(v), true, v);
  for (const v of ['No', 'no thanks', 'N', 'false', 'off', '0']) assert.equal(yesNoOf(v), false, v);
  for (const v of ['', null, undefined, 'Maybe', 'Not sure', 'Nope?']) assert.equal(yesNoOf(v), null, String(v));
});

test('🤖 where a run can start, and values for number / date fields', () => {
  const { autoStartUrl, AUTO_BLOCKED, numberOf, startDate } = globalThis.JCFill;
  // a known form link still opens its form; any other https job page (careers site, aggregator) opens as it is
  assert.equal(autoStartUrl('https://jobs.lever.co/acme/12345678-1234-1234-1234-123456789012'), 'https://jobs.lever.co/acme/12345678-1234-1234-1234-123456789012/apply');
  assert.equal(autoStartUrl('https://careers.acme.com/jobs/42#top'), 'https://careers.acme.com/jobs/42');
  assert.equal(autoStartUrl('https://himalayas.app/companies/acme/jobs/react-engineer'), 'https://himalayas.app/companies/acme/jobs/react-engineer');
  for (const u of ['https://www.linkedin.com/jobs/view/1', 'https://www.indeed.com/viewjob?jk=abc', 'https://www.glassdoor.com/job-listing/j?jl=1',
    'https://www.ziprecruiter.com/c/x', 'https://www.dice.com/job-detail/x', 'https://lensa.com/job-v1/x', 'https://jobright.ai/jobs/info/x',
    'http://careers.acme.com/jobs/1', 'not a link']) assert.equal(autoStartUrl(u), '', u);
  assert.ok(AUTO_BLOCKED.test('uk.indeed.co.uk') && !AUTO_BLOCKED.test('careers.indeedish.com'));
  assert.deepEqual(['$120,000 - $140,000', '5+ years', '120k', 'about 3', 'none'].map(numberOf), [120000, 5, 120000, 3, null]);
  const now = new Date('2026-12-22T12:00:00');
  assert.equal(startDate('2 weeks', 'date', '', now), '2027-01-05');
  assert.equal(startDate('', 'date', '', now), '2027-01-05', 'no notice period given: two weeks');
  assert.equal(startDate('Immediately', 'date', '', now), '2026-12-22');
  assert.equal(startDate('1 month', 'month', '', now), '2027-01');
  assert.equal(startDate('30 days', 'text', 'MM/DD/YYYY', now), '01/21/2027');
  assert.equal(startDate('one week', 'text', 'DD/MM/YYYY', now), '29/12/2026');
});
