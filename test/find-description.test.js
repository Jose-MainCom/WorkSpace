// Finding the same job elsewhere (src/find-description.js): titles and employers must really be the same job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sameTitle, sameCompany } from '../src/find-description.js';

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
