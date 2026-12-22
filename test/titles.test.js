// Job titles to search for (2026-12-22: "the searched job title is not matching clearly … search by job title, e.g.
// .net engineer, several titles").
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { titleMatcher, cleanTitles, searchTerms } from '../src/titles.js';
import { filterJobs } from '../src/collect.js';
import { buildOptions, UserError } from '../src/options.js';
import { validateProfile, searchOptions } from '../src/profiles.js';
import { buildQueries } from '../src/sources/websearch.js';

test('a job title matches when it holds every word of a wanted title, however it is written', () => {
  const m = titleMatcher(['.net engineer', 'C# developer', 'Sr. Frontend Developer']);
  const yes = {
    'Senior .NET Developer': '.net engineer', 'ASP.NET Core Engineer': '.net engineer', 'Lead Dotnet Developer': '.net engineer',
    '.NET Software Engineers (C#)': '.net engineer', 'C# Programmer': 'C# developer', 'Senior C Sharp Dev': 'C# developer',
    'Senior Front-End Engineer': 'Sr. Frontend Developer', 'Sr Front End Developer II': 'Sr. Frontend Developer',
  };
  for (const [title, want] of Object.entries(yes)) assert.equal(m(title), want, title);
  for (const title of ['Network Engineer', 'Data Engineer', 'C++ Developer', 'Engineering Manager, .NET', 'Frontend Engineer', '.NET Architect', 'Netsuite Developer', '']) {
    assert.equal(m(title), null, title);
  }
  // "quotes": these words, in this order
  const exact = titleMatcher(['"software engineer"']);
  assert.equal(exact('Senior Software Engineer, Payments'), 'software engineer');
  assert.equal(exact('Engineer, Software'), null);
  assert.equal(titleMatcher(['software engineer'])('Engineer, Software'), 'software engineer', 'without quotes any order');
});

test('titles are checked: at most 10, each up to 80 characters, with words in it', () => {
  assert.deepEqual(cleanTitles('.net engineer, C# developer\n.NET Engineer'), ['.net engineer', 'C# developer']);
  assert.throws(() => cleanTitles(Array.from({ length: 11 }, (_, i) => `role ${i}`)), UserError);
  assert.throws(() => cleanTitles(['x'.repeat(81)]), UserError);
  assert.throws(() => cleanTitles(['"" / -']), UserError);
});

test('a search by titles: only jobs whose title fits are kept; skills still filter when given; sources ask for titles', () => {
  const job = (title, description = '') => ({ title, company: title, url: `https://example.com/${encodeURIComponent(title)}`, workType: 'remote', description });
  const jobs = [job('Senior .NET Developer'), job('Data Engineer', 'We use .NET and C# a lot'), job('C# Engineer'), job('Backend Engineer', 'C# services')];
  let opts = buildOptions({ titles: '.net engineer, c# developer' });
  assert.deepEqual([opts.stack, opts.titles], [[], ['.net engineer', 'c# developer']], 'no skills needed');
  let out = filterJobs(jobs, opts);
  assert.deepEqual(out.map((j) => [j.title, j.matchedTitle]), [['Senior .NET Developer', '.net engineer'], ['C# Engineer', 'c# developer']]);
  // titles AND skills: the job must also name one of the skills (anywhere)
  opts = buildOptions({ titles: 'engineer', stack: 'c#' });
  out = filterJobs(jobs, opts);
  assert.deepEqual(out.map((j) => j.title).sort(), ['Backend Engineer', 'C# Engineer', 'Data Engineer']);
  assert.throws(() => buildOptions({}), /job title or technology/);
  // what the job APIs and Google are asked for
  assert.deepEqual(searchTerms(buildOptions({ titles: '"software engineer", .net engineer', stack: 'react' })), ['software engineer', '.net engineer']);
  assert.deepEqual(searchTerms(buildOptions({ stack: 'react' })), ['react']);
  assert.match(buildQueries(buildOptions({ titles: '.net engineer, c# developer', wide: '1' }))[0].q, /\("\.net engineer" OR "c# developer"\)$/);
});

test('profiles keep job titles and search with them; skills are optional then', () => {
  const base = { label: 'Dotnet', fullName: 'Pat Example', email: 'pat@example.com' };
  assert.throws(() => validateProfile(base), /job title or technology/);
  const p = validateProfile({ ...base, titles: '.NET engineer, C# developer' });
  assert.deepEqual([p.titles, p.skills], [['.NET engineer', 'C# developer'], []]);
  const opts = searchOptions(p);
  assert.deepEqual(opts.titles, ['.NET engineer', 'C# developer']);
  assert.deepEqual(validateProfile({ ...base, skills: 'react' }).titles, [], 'old profiles: skills only, as before');
});
