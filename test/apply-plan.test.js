// ⚡ Auto apply → Check first: confirm reasons on one job or on every job with the same reason (public/apply-plan.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';

await import('../public/apply-plan.js');
const { toConfirm, selectable, reasonGroups, confirmPlan, skippable, alerts, alertGroups } = globalThis.JCPlan;

const w = (kind, text = kind, confirmed) => ({ kind, text, ...(confirmed && { confirmed }) });
const job = (id, warnings = [], { status = 'new', blockers = [], ...rest } = {}) => ({
  id, status, job: { title: `Job ${id}` },
  check: { level: blockers.length ? 'blocked' : warnings.some((x) => !['skills', 'shortdesc'].includes(x.kind) && !x.confirmed) ? 'review' : 'ready', blockers, warnings },
  ...rest,
});

test('reasons to confirm: conditions only (not notes), one per kind, not the confirmed ones', () => {
  const m = job('a', [w('sponsorship'), w('skills'), w('shortdesc'), w('travel'), w('travel', 'again'), w('degree', 'BS', true)]);
  assert.deepEqual(toConfirm(m).map((x) => x.kind), ['sponsorship', 'travel']);
  assert.equal(selectable(m), true);
  assert.equal(selectable(job('b', [w('travel')], { status: 'applied' })), false);
  assert.equal(selectable(job('c', [w('travel')], { appliedAt: '2026-12-01T00:00:00Z' })), false, 'applied before, moved back by hand');
  assert.equal(selectable(job('d', [w('skills')])), false, 'ready: nothing to confirm');
});

test('the same reason across jobs, most common first', () => {
  const jobs = [job('a', [w('sponsorship', 'No sponsorship.'), w('travel')]), job('b', [w('sponsorship')]), job('c', [w('degree')]), job('d', [w('sponsorship')], { status: 'applied' })];
  assert.deepEqual(reasonGroups(jobs).map((g) => [g.kind, g.ids]), [['sponsorship', ['a', 'b']], ['degree', ['c']], ['travel', ['a']]]);
  assert.equal(reasonGroups(jobs)[0].text, 'No sponsorship.');
});

test('confirm one chosen job: only that job, ready when all its reasons are confirmed', () => {
  const jobs = [job('a', [w('sponsorship')]), job('b', [w('sponsorship'), w('travel')]), job('c', [w('sponsorship')])];
  assert.deepEqual(confirmPlan({ a: new Set(['sponsorship']) }, jobs), { items: [{ id: 'a', kinds: ['sponsorship'] }], ready: ['a'], left: [] });
  // one of two reasons: saved, but the job stays in Check first
  assert.deepEqual(confirmPlan({ b: new Set(['sponsorship']) }, jobs), { items: [{ id: 'b', kinds: ['sponsorship'] }], ready: [], left: [{ id: 'b', open: ['travel'] }] });
});

test('confirm a reason for every job that has it', () => {
  const jobs = [job('a', [w('sponsorship')]), job('b', [w('sponsorship'), w('travel')]), job('c', [w('degree')]), job('d', [w('sponsorship')], { status: 'applied' })];
  const p = confirmPlan({}, jobs, new Set(['sponsorship']));
  assert.deepEqual(p.items, [{ id: 'a', kinds: ['sponsorship'] }, { id: 'b', kinds: ['sponsorship'] }], 'not c (other reason), not d (applied)');
  assert.deepEqual([p.ready, p.left], [['a'], [{ id: 'b', open: ['travel'] }]]);
  // chosen job + the same reason elsewhere
  const q = confirmPlan({ b: new Set(['travel']) }, jobs, new Set(['sponsorship']));
  assert.deepEqual([q.items.map((x) => [x.id, x.kinds]), q.ready], [[['a', ['sponsorship']], ['b', ['sponsorship', 'travel']]], ['a', 'b']]);
});

test('skip: jobs with an alert (Check first or Needs you) still to apply to', () => {
  const b = (kind) => ({ kind, text: kind });
  assert.equal(skippable(job('a', [w('travel')])), true, 'check first');
  assert.equal(skippable(job('b', [], { blockers: [b('paste')] })), true, 'needs you');
  assert.equal(skippable(job('c', [w('skills')])), false, 'ready: no alert');
  assert.equal(skippable(job('d', [w('travel')], { status: 'applied' })), false);
  assert.equal(skippable(job('e', [w('travel')], { status: 'skipped' })), false);
  assert.equal(skippable(job('f', [w('travel')], { appliedAt: '2026-12-01T00:00:00Z' })), false);
  assert.equal(skippable({ id: 'g', status: 'new', job: {} }), false, 'not prepared');
  // blockers first, then the warnings still to confirm; one per kind; notes and confirmed ones left out
  const m = job('h', [w('travel'), w('skills'), w('degree', 'BS', true), w('travel', 'again')], { blockers: [b('paste'), b('paste')] });
  assert.deepEqual(alerts(m).map((x) => [x.kind, Boolean(x.bad)]), [['paste', true], ['travel', false]]);
});

test('skip every job with the same alert: groups per view, most common first', () => {
  const b = (kind) => ({ kind, text: kind });
  const jobs = [
    job('a', [w('sponsorship')]), job('b', [w('sponsorship'), w('travel')]), job('c', [w('travel')], { status: 'skipped' }),
    job('d', [w('travel')], { blockers: [b('paste')] }), job('e', [], { blockers: [b('paste'), b('notext')] }), job('f', [w('skills')]),
  ];
  assert.deepEqual(alertGroups(jobs, 'review').map((g) => [g.kind, g.ids, g.bad]), [['sponsorship', ['a', 'b'], false], ['travel', ['b'], false]]);
  assert.deepEqual(alertGroups(jobs, 'blocked').map((g) => [g.kind, g.ids, g.bad]), [['paste', ['d', 'e'], true], ['notext', ['e'], true], ['travel', ['d'], false]]);
  assert.deepEqual(alertGroups(jobs, 'ready'), []);
});
