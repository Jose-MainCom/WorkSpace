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
