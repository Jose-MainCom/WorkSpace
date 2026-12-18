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
