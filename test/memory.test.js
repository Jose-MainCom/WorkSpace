// Memory: the company-board cache holds ~30,000 job texts (2026-12-22: the server used ~780 MB, ~380 MB of it these
// texts). They are kept as compact as they can be without changing what a search matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plainText, compactText, payRange } from '../src/normalize.js';
import { jobFit, candidateFrom } from '../src/skills.js';

test('job texts: typographic marks become ASCII, emoji and zero-width marks go, the cut keeps no long original', () => {
  const html = '<p>We\u2019re hiring \u2014 \u201cReact\u201d &amp; Node.js\u00a0engineers \u{1F680}\u200b</p><ul><li>\u2022 5+ years</li></ul>';
  assert.equal(plainText(html), 'We\'re hiring - "React" & Node.js engineers * 5+ years');
  assert.equal(compactText('Pay: $120,000 \u2013 $150,000 a year\u2026'), 'Pay: $120,000 - $150,000 a year...');
  assert.deepEqual(payRange(plainText('<p>$120,000 \u2013 $150,000 per year</p>')), payRange('$120,000 - $150,000 per year'));
  assert.equal(plainText('a'.repeat(10_000)).length, 6000);
  assert.equal(compactText('\u6771\u4eac \u2014 Tokyo'), '\u6771\u4eac - Tokyo', 'other scripts are kept');
});

test('a compacted description fits the same as the original', () => {
  const text = 'You\u2019ll build services in TypeScript and Node.js \u2014 React on the front end. Nice to have: Kafka \u2022 Go';
  const candidate = candidateFrom({ stack: ['typescript', 'react'], knownSkills: [], years: 5 });
  const fit = (d) => { const f = jobFit({ title: 'Software Engineer', tags: [], description: d }, candidate); return [f.fit, f.matchedSkills, f.missingSkills]; };
  assert.deepEqual(fit(compactText(text)), fit(text));
});
