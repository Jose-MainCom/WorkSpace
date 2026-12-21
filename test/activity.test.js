import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activity, weekStart, sourceOf } from '../src/activity.js';

test('weekStart: Monday 00:00 UTC', () => {
  assert.equal(new Date(weekStart(Date.parse('2026-12-20T15:00:00Z'))).toISOString(), '2026-12-14T00:00:00.000Z'); // a Sunday
  assert.equal(new Date(weekStart(Date.parse('2026-12-14T00:00:00Z'))).toISOString(), '2026-12-14T00:00:00.000Z');
});

test('activity: found and applied per week, top sources + Other, old ones left out', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const m = (createdAt, platform, appliedAt, extra = {}) => ({ createdAt, appliedAt, job: { platform }, ...extra });
  const list = [
    m('2026-12-15T10:00:00Z', 'linkedin', '2026-12-16T10:00:00Z'),
    m('2026-12-15T11:00:00Z', 'linkedin'),
    m('2026-12-08T11:00:00Z', 'indeed', '2026-12-19T09:00:00Z'),
    m('2026-12-09T11:00:00Z', 'greenhouse'), m('2026-12-09T11:00:00Z', 'lever'), m('2026-12-09T11:00:00Z', 'ashby'),
    m('2026-12-09T11:00:00Z', 'workable'), m('2026-12-09T11:00:00Z', 'remotive'),
    m('2026-12-10T11:00:00Z', 'x', null, { foundBy: 'gmail' }),
    m('2026-01-01T00:00:00Z', 'linkedin', '2026-01-02T00:00:00Z'), // before the 8 weeks
  ];
  const a = activity(list, { weeks: 8, now });
  assert.equal(a.weeks.length, 8);
  assert.equal(a.weeks[0].start, '2026-10-26');
  assert.deepEqual(a.weeks.at(-1), { start: '2026-12-14', found: 2, applied: 2 });
  assert.deepEqual(a.weeks.at(-2), { start: '2026-12-07', found: 7, applied: 0 });
  assert.deepEqual(a.totals, { found: 9, applied: 2 });
  assert.deepEqual(a.sources[0], { name: 'LinkedIn', count: 2 });
  assert.equal(a.sources.length, 6);
  assert.deepEqual(a.sources.at(-1), { name: 'Other', count: 3 });
  assert.equal(sourceOf(list[8]), 'Gmail alerts');
});
