// Review & apply: searching, filtering and sorting a profile's apply queue (src/queue-filter.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseQuery, filterMatches, sortMatches, facets, hasFilters } from '../src/queue-filter.js';

const NOW = Date.parse('2026-12-17T12:00:00Z');
const day = (d) => new Date(NOW - d * 86400000).toISOString();
const item = (id, job, extra = {}) => ({ id, status: 'new', createdAt: day(1), runAt: day(1), rank: 0, job, ...extra });
const QUEUE = [
  item('a', { title: 'Senior React Developer', company: 'Lumen Retail', location: 'Chicago, IL', platform: 'indeed', workType: 'hybrid', fit: 85, salaryMin: 120000, salaryMax: 150000, matchedSkills: ['React', 'TypeScript'], postedAt: day(3) }, { rank: 1 }),
  item('b', { title: '.NET Engineer', company: 'Harbor Logistics', location: 'Remote (US)', platform: 'ziprecruiter', workType: 'remote', fit: 55, salaryMin: 95000, matchedSkills: ['.NET', 'C#'], snippet: 'Azure and SQL Server', postedAt: day(1) }, { rank: 0 }),
  item('c', { title: 'Frontend Engineer', company: 'Coral Bank', location: 'New York, NY', platform: 'linkedin', workType: 'onsite', matched: ['react'], postedAt: day(10) }, { createdAt: day(9), runAt: day(9) }),
  item('d', { title: 'Platform Engineer', company: 'Quill Analytics', location: 'Remote', source: 'boards', workType: 'remote', fit: 30 }, { createdAt: day(5), runAt: day(5), note: 'referral from Sam' }),
];
const ids = (list) => list.map((m) => m.id);
const f = (params) => ids(filterMatches(QUEUE, params, NOW));

test('query words: all must match; quoted phrases; -word excludes', () => {
  assert.deepEqual(parseQuery('react -senior "new york"'), { want: ['react', 'new york'], not: ['senior'] });
  assert.deepEqual(parseQuery('  - '), { want: [], not: [] });
  assert.deepEqual(f({ q: 'react' }), ['a', 'c'], 'title, skills');
  assert.deepEqual(f({ q: 'react -senior' }), ['c']);
  assert.deepEqual(f({ q: '"new york"' }), ['c'], 'location phrase');
  assert.deepEqual(f({ q: 'engineer remote' }), ['b', 'd'], 'every word, any field');
  assert.deepEqual(f({ q: 'azure' }), ['b'], 'snippet');
  assert.deepEqual(f({ q: 'REFERRAL' }), ['d'], 'note, any case');
  assert.deepEqual(f({ q: 'zip' }), ['b'], 'job site');
  assert.deepEqual(f({ q: 'cobol' }), []);
});

test('filters: job site, work type, fit, salary, found within, posted within', () => {
  assert.deepEqual(f({ platform: 'indeed,linkedin' }), ['a', 'c']);
  assert.deepEqual(f({ platform: 'boards' }), ['d'], 'source when there is no platform');
  assert.deepEqual(f({ work: 'remote' }), ['b', 'd']);
  assert.deepEqual(f({ work: 'remote,onsite' }), ['b', 'c', 'd']);
  assert.deepEqual(f({ minFit: '60' }), ['a'], 'jobs without a fit are left out');
  assert.deepEqual(f({ salary: 'listed' }), ['a', 'b']);
  assert.deepEqual(f({ salary: '100000' }), ['a'], 'top of the range');
  assert.deepEqual(f({ since: '3' }), ['a', 'b']);
  assert.deepEqual(f({ posted: '3' }), ['a', 'b'], 'posted within: the job\'s own date');
  assert.deepEqual(f({ posted: '30' }), ['a', 'b', 'c'], 'no posted date: left out');
  assert.equal(hasFilters({ posted: '7' }), true);
  assert.deepEqual(f({ q: 'engineer', work: 'remote', salary: 'listed' }), ['b'], 'combined');
  assert.deepEqual(f({}), ['a', 'b', 'c', 'd']);
  assert.equal(hasFilters({ sort: 'fit' }), false);
  assert.equal(hasFilters({ q: ' x ' }), true);
});

test('sorting', () => {
  assert.deepEqual(ids(sortMatches(QUEUE)), ['b', 'a', 'd', 'c'], 'best: newest run, then rank');
  assert.deepEqual(ids(sortMatches(QUEUE, 'posted')), ['b', 'a', 'c', 'd'], 'unknown post date last');
  assert.deepEqual(ids(sortMatches(QUEUE, 'fit')), ['a', 'b', 'd', 'c']);
  assert.deepEqual(ids(sortMatches(QUEUE, 'salary')), ['a', 'b', 'd', 'c'], 'no salary last, in best order');
  assert.deepEqual(ids(sortMatches(QUEUE, 'company')), ['c', 'b', 'a', 'd']);
  assert.deepEqual(ids(sortMatches(QUEUE, 'nonsense')), ['b', 'a', 'd', 'c']);
  assert.deepEqual(ids(QUEUE), ['a', 'b', 'c', 'd'], 'input not changed');
});

test('facets count the whole stage', () => {
  assert.deepEqual(facets(QUEUE), {
    platform: { indeed: 1, ziprecruiter: 1, linkedin: 1, boards: 1 },
    workType: { hybrid: 1, remote: 2, onsite: 1 },
    withFit: 3,
    withSalary: 2,
    // the LinkedIn job's company link was never looked up (company-link.js)
    link: { linkedin: 1, indeed: 1, glassdoor: 0, found: 0, listing: 0, ai: 0, pending: 0, none: 0, unchecked: 2 }, // the Indeed job too (company-link.js looks up both)
  });
});
