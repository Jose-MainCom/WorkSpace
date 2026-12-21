// Finding the same job elsewhere (src/find-description.js): titles and employers must really be the same job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameTitle, sameCompany, boardFormUrl, AUTO_FORM } from '../src/find-description.js';

test('same title: spellings, locations and work types set aside; level and specialty must agree', () => {
  const same = [
    ['Sr. Frontend Engineer (React) - Remote', 'Senior Front-End Engineer, React'],
    ['Senior Software Engineer, Backend (Remote - US)', 'Senior Software Engineer - Backend'],
    ['Node.js Developer', 'NodeJS Developer'],
    ['Software Engineer II', 'Software Engineer 2'],
    ['Full Stack Engineer – Denver, CO', 'Full-Stack Engineer', 'Denver, CO'],
    ['Senior .NET Developer', 'Senior .Net Developer (Hybrid)'],
  ];
  for (const [a, b, ignore] of same) assert.ok(sameTitle(a, b, ignore), `${a} = ${b}`);
  const different = [
    ['Senior Backend Engineer', 'Backend Engineer'],
    ['Backend Engineer', 'Backend Engineer, Node.js'],
    ['Software Engineer, Backend', 'Software Engineer, Frontend'],
    ['Platform Engineer', 'Platform Engineer II'],
    ['Staff Engineer', 'Senior Engineer'],
    ['C# Developer', 'C++ Developer'],
    ['', 'Engineer'],
  ];
  for (const [a, b] of different) assert.ok(!sameTitle(a, b), `${a} ≠ ${b}`);
});

test('same employer', () => {
  for (const [a, b] of [['Acme Cloud, Inc.', 'Acme Cloud'], ['ACME CLOUD LLC', 'acme-cloud'], ['Orbit Freight Inc.', 'Orbit Freight']]) assert.ok(sameCompany(a, b), `${a} = ${b}`);
  for (const [a, b] of [['Acme Cloud', 'Acme Health'], ['Orbit Freight', 'Orbit Freightways Logistics'], ['', 'Acme']]) assert.ok(!sameCompany(a, b), `${a} ≠ ${b}`);
});

test('the form of a board job: Greenhouse boards on a company domain have one on greenhouse.io too', () => {
  const gh = { ats: 'greenhouse', token: 'stripe' };
  assert.equal(boardFormUrl({ id: 'greenhouse:stripe:7012345', url: 'https://stripe.com/jobs/listing/engineer/7012345' }, gh), 'https://job-boards.greenhouse.io/stripe/jobs/7012345');
  assert.ok(AUTO_FORM.test(boardFormUrl({ id: 'greenhouse:stripe:7012345' }, gh)));
  const lever = 'https://jobs.lever.co/acme/0b5f9e2a-1c3d-4e5f-8a9b-0c1d2e3f4a5b';
  assert.equal(boardFormUrl({ id: 'lever:acme:x', url: lever }, { ats: 'lever', token: 'acme' }), lever);
  assert.equal(AUTO_FORM.test('https://himalayas.app/companies/acme/jobs/dev'), false);
});

test('more jobs on company forms (2026-12-20: "make the 57 apply automatically")', async () => {
  const { filterJobs } = await import('../src/collect.js');
  const { slugCandidates } = await import('../src/sources/boards.js');
  const { sameText } = await import('../src/find-description.js');
  const job = (o) => ({ title: 'React Engineer', company: 'Acme', workType: 'remote', description: 'React and TypeScript.', ...o });
  // Google for Jobs lists the company's own form among the apply links: kept as companyUrl
  const [a] = filterJobs([job({ url: 'https://www.linkedin.com/jobs/view/1', links: [
    { url: 'https://www.linkedin.com/jobs/view/1', via: 'LinkedIn' }, { url: 'https://job-boards.greenhouse.io/acme/jobs/77', via: 'Acme Careers' }] })],
  { stack: ['react'], platforms: ['linkedin'] });
  assert.equal(a.url, 'https://www.linkedin.com/jobs/view/1');
  assert.equal(a.companyUrl, 'https://job-boards.greenhouse.io/acme/jobs/77');
  // two copies of one job: the preferred (Indeed) copy is kept and gets the board copy's form
  const out = filterJobs([
    job({ id: 'b1', company: 'Birch', url: 'https://jobs.lever.co/birch/0fa5c455-e2b3-437a-a21d-8d0667ea085d' }),
    job({ id: 'b2', company: 'Birch', url: 'https://www.indeed.com/viewjob?jk=9' }),
  ], { stack: ['react'], platforms: ['indeed'] });
  assert.equal(out.length, 1);
  assert.equal(out[0].url, 'https://www.indeed.com/viewjob?jk=9');
  assert.equal(out[0].companyUrl, 'https://jobs.lever.co/birch/0fa5c455-e2b3-437a-a21d-8d0667ea085d');
  // board names: generic last words dropped, entities and apostrophes too
  assert.ok(slugCandidates('Veeva Systems').includes('veeva'));
  assert.ok(slugCandidates('Neuroscale AI').includes('neuroscale'));
  assert.ok(slugCandidates('Mom&#8217;s Meals').includes('momsmeals'));
  assert.deepEqual(slugCandidates('Lumen Retail'), ['lumenretail', 'lumen-retail']);
  assert.ok(!slugCandidates('Box Inc').includes(''), 'never an empty name');
  // same title on a board of the same name: the descriptions must read alike when both are known
  const ours = 'Join our patient platform team building offline-first React Native apps for clinicians, syncing records securely, collaborating with designers, writing TypeScript, testing thoroughly, mentoring engineers, shipping features weekly across hospitals and clinics nationwide with strong ownership and quality standards.';
  const theirs = 'Our logistics company moves freight across warehouses. Drivers, dispatchers, forklifts, inventory scanning, routing software, pallets, trucking schedules, loading docks, shipments, carriers, customs paperwork, warehouse safety training, overtime shifts, regional depots, delivery windows and fleet maintenance.';
  assert.ok(sameText(ours, ours) > 0.9);
  assert.ok(sameText(ours, theirs) < 0.35);
  assert.equal(sameText('short', ours), null, 'too little text: not used against a job');
});
