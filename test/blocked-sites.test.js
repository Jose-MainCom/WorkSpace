import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterJobs } from '../src/collect.js';
import { blockedSites, withoutBlocked, isBlockedUrl, hiddenMatch, excludeWordsQuery, blockedPublishers } from '../src/blocked-sites.js';

const job = (o) => ({ title: 'React Engineer', company: 'Acme', url: 'https://www.indeed.com/viewjob?jk=1', workType: 'remote', description: 'React and TypeScript.', ...o });

test('Jobgether is never collected: as the company, the site, a link or "posted by"', () => {
  const jobs = [
    job({ id: 'a', company: 'Jobgether' }), // LinkedIn reposts: Jobgether as the "company"
    job({ id: 'b', company: 'Birch', url: 'https://jobgether.com/offer/123-react-engineer' }), // only a Jobgether link
    job({ id: 'c', company: 'Cedar', description: 'This position is posted by Jobgether on behalf of a partner company. React.' }),
    job({ id: 'd', company: 'Delta', url: 'https://jobgether.com/offer/9', links: [{ url: 'https://jobgether.com/offer/9', via: 'Jobgether' }, { url: 'https://www.ziprecruiter.com/c/Delta/Job/x', via: 'ZipRecruiter' }] }),
    job({ id: 'e', company: 'Echo', links: [{ url: 'https://www.linkedin.com/jobs/view/5', via: 'via Jobgether' }, { url: 'https://www.indeed.com/viewjob?jk=1', via: 'Indeed' }] }),
    job({ id: 'f', company: 'Foxtrot', url: 'https://boards.greenhouse.io/foxtrot/jobs/1' }),
  ];
  const out = filterJobs(jobs, { stack: ['react'], platforms: ['ziprecruiter', 'indeed', 'linkedin'] });
  assert.deepEqual(out.map((j) => j.id).sort(), ['d', 'e', 'f']);
  assert.match(out.find((j) => j.id === 'd').url, /ziprecruiter\.com/, 'its other link is kept');
  assert.match(out.find((j) => j.id === 'e').url, /indeed\.com/, 'a link through Jobgether is dropped');
});

test('blocked sites: helpers and BLOCKED_SITES', () => {
  assert.deepEqual(blockedSites({}), ['jobgether.com']);
  assert.deepEqual(blockedSites({ BLOCKED_SITES: 'https://www.example-jobs.com/x, nope' }), ['jobgether.com', 'example-jobs.com']);
  assert.ok(isBlockedUrl('https://www.jobgether.com/offer/1'));
  assert.ok(!isBlockedUrl('https://notjobgether.com/offer/1'));
  assert.equal(withoutBlocked(job({ company: 'Jobgether Inc.' })), null);
  assert.equal(excludeWordsQuery(), ' -jobgether');
  assert.equal(blockedPublishers(), 'Jobgether');
  assert.ok(hiddenMatch({ status: 'new', job: job({ company: 'Jobgether' }) }));
  assert.ok(!hiddenMatch({ status: 'applied', job: job({ company: 'Jobgether' }) }), 'past applications stay in Track');
  assert.ok(!hiddenMatch({ status: 'new', job: job() }));
});

// ---- a customer's own blocked sites (Settings → Blocked job sites)
test('your blocked sites: names or domains, cleaned', async () => {
  const { siteDomain, cleanBlockedSites, withUserBlocks } = await import('../src/blocked-sites.js');
  assert.equal(siteDomain('LinkedIn'), 'linkedin.com');
  assert.equal(siteDomain('Jobright'), 'jobright.ai');
  assert.equal(siteDomain('https://www.dice.com/job-detail/1'), 'dice.com');
  assert.equal(siteDomain('example-jobs.com'), 'example-jobs.com');
  assert.equal(siteDomain('not a site'), '');
  assert.deepEqual(cleanBlockedSites('linkedin, dice.com\nLinkedIn\nnope'), { sites: ['linkedin.com', 'dice.com'], bad: ['nope'] });
  assert.deepEqual(cleanBlockedSites(Array.from({ length: 80 }, (_, i) => `s${i}.com`)).sites.length, 50);
  assert.deepEqual(withUserBlocks({ stack: ['react'] }, { blockedSites: ['dice.com'] }).blockSites, ['dice.com']);
  assert.deepEqual(withUserBlocks({ stack: ['react'] }, {}), { stack: ['react'] }, 'nothing blocked: the same options');
});

test('your blocked sites: their links go, the job stays when another site lists it; look-alike names are kept', () => {
  const jobs = [
    job({ id: 'a', url: 'https://www.linkedin.com/jobs/view/1' }), // only on LinkedIn
    job({ id: 'b', company: 'Bravo', url: 'https://www.linkedin.com/jobs/view/2', links: [{ url: 'https://www.linkedin.com/jobs/view/2', via: 'LinkedIn' }, { url: 'https://www.indeed.com/viewjob?jk=2', via: 'Indeed' }] }),
    job({ id: 'c', company: 'Dicerna Pharmaceuticals', url: 'https://boards.greenhouse.io/dicerna/jobs/1' }), // not Dice
    job({ id: 'd', company: 'Dice', url: 'https://boards.greenhouse.io/dice/jobs/1' }), // Dice hiring as itself
    job({ id: 'e', company: 'Echo', source: 'linkedin', url: 'https://jobs.lever.co/echo/1' }),
  ];
  const opts = { stack: ['react'], platforms: ['indeed', 'linkedin'], blockSites: ['linkedin.com', 'dice.com'] };
  const out = filterJobs(jobs, opts);
  assert.deepEqual(out.map((j) => j.id).sort(), ['b', 'c', 'e']);
  assert.match(out.find((j) => j.id === 'b').url, /indeed\.com/);
  assert.equal(filterJobs(jobs, { stack: ['react'] }).length, 5, 'nothing blocked by default');
  // a queued job: hidden when it only has the blocked link; kept when its company's own posting was found
  const list = blockedSites({}, ['linkedin.com']);
  assert.ok(hiddenMatch({ status: 'new', job: job({ url: 'https://www.linkedin.com/jobs/view/1' }) }, list));
  assert.ok(!hiddenMatch({ status: 'new', job: job({ url: 'https://www.linkedin.com/jobs/view/1', companyUrl: 'https://jobs.lever.co/x/1' }) }, list));
});

test('your blocked sites are not searched: their source and Google web-search groups are skipped', async () => {
  const { fetchAllDetailed } = await import('../src/collect.js');
  const { buildQueries, planQueries } = await import('../src/sources/websearch.js');
  const base = { stack: ['react'], workTypes: ['remote'], sources: ['remotive'] };
  const r = await fetchAllDetailed({ ...base, blockSites: ['remotive.com'] });
  assert.deepEqual(r.jobs, []);
  assert.match(r.status[0].skipped, /blocked remotive\.com/);
  const all = buildQueries({ stack: ['react'] }).map((q) => q.group);
  const some = buildQueries({ stack: ['react'], blockSites: ['linkedin.com', 'jobs.lever.co'] });
  assert.ok(all.includes('linkedin'));
  assert.ok(!some.some((q) => q.group === 'linkedin'), 'the LinkedIn group is gone');
  assert.ok(some.every((q) => !q.q.includes('lever.co')), 'one site of a group is left out');
  assert.ok(planQueries({ stack: ['react', 'node'], deep: true, blockSites: ['linkedin.com'] }).every((q) => !q.q.includes('linkedin')));
});
