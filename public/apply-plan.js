// ⚡ Auto apply → "Check first": confirm the reasons that hold jobs there, so they move to "Ready to apply".
// Pure (no DOM, no requests): used by dashboard.js and by test/apply-plan.test.js. The server keeps the
// confirmations (`match.confirmed`) and the level (apply-check.js withConfirmed).
//
//   - a reason is a "check first" warning (no visa sponsorship, work type, travel, degree…), one per kind on a job;
//     "skills to study" and "short description" are only notes and never hold a job back;
//   - confirm it on the job you picked, or on every Check first job with the same reason;
//   - a job moves to Ready when all its reasons are confirmed; ⛔ "needs you" items can't be confirmed away.
// Or skip them: a job with an alert (Check first or Needs you), the jobs ticked, or every job with the same alert
// (→ status "skipped"; the server keeps the status before, so it can be undone).
(() => {
  const SOFT = new Set(['skills', 'shortdesc']); // notes, not reasons (apply-check.js SOFT_WARNINGS)
  const OPEN = new Set(['new', 'saved']);

  /** The reasons of a job still to confirm (one per kind). */
  function toConfirm(m) {
    const seen = new Set();
    return (m?.check?.warnings || []).filter((w) => !SOFT.has(w.kind) && !w.confirmed && !seen.has(w.kind) && seen.add(w.kind));
  }
  /** A Check first job that can still be confirmed (still to apply to, never applied). */
  const selectable = (m) => Boolean(m && OPEN.has(m.status) && !m.appliedAt && m.check?.level === 'review' && toConfirm(m).length);

  /** The reasons across jobs: [{ kind, text, ids }], the most common first. */
  function reasonGroups(jobs) {
    const by = new Map();
    for (const m of jobs) {
      if (!selectable(m)) continue;
      for (const w of toConfirm(m)) {
        if (!by.has(w.kind)) by.set(w.kind, { kind: w.kind, text: w.text, ids: [] });
        by.get(w.kind).ids.push(m.id);
      }
    }
    return [...by.values()].sort((a, b) => b.ids.length - a.ids.length || a.kind.localeCompare(b.kind));
  }

  /**
   * What confirming does: picks = { id: Set(kind) } (ticked on the jobs shown), same = Set(kind) (also on every other
   * job in `jobs` with that reason). -> { items: [{ id, kinds }], ready: [id], left: [{ id, open: [kind] }] }
   * Only reasons a job really has still to confirm are sent; jobs with nothing to send are left out.
   */
  function confirmPlan(picks, jobs, same = new Set()) {
    const items = [];
    const ready = [];
    const left = [];
    for (const m of jobs) {
      if (!selectable(m)) continue;
      const open = toConfirm(m).map((w) => w.kind);
      const mine = picks[m.id] || new Set();
      const kinds = open.filter((k) => mine.has(k) || same.has(k));
      if (!kinds.length) continue;
      items.push({ id: m.id, kinds });
      const rest = open.filter((k) => !kinds.includes(k));
      if (rest.length || m.check.blockers?.length) left.push({ id: m.id, open: rest }); else ready.push(m.id);
    }
    return { items, ready, left };
  }

  /** A job with an alert (Check first or Needs you) still to apply to: can be skipped. */
  const skippable = (m) => Boolean(m && OPEN.has(m.status) && !m.appliedAt && ['review', 'blocked'].includes(m.check?.level));
  /** Its alerts: ⛔ blockers, then the warnings not confirmed (one per kind). */
  function alerts(m) {
    const seen = new Set();
    return [...(m?.check?.blockers || []).map((b) => ({ ...b, bad: true })), ...toConfirm(m)].filter((x) => !seen.has(x.kind) && seen.add(x.kind));
  }
  /** The alerts across the jobs of one level (review | blocked): [{ kind, text, bad, ids }], the most common first. */
  function alertGroups(jobs, level) {
    const by = new Map();
    for (const m of jobs) {
      if (!skippable(m) || m.check.level !== level) continue;
      for (const x of alerts(m)) {
        if (!by.has(x.kind)) by.set(x.kind, { kind: x.kind, text: x.text, bad: Boolean(x.bad), ids: [] });
        by.get(x.kind).ids.push(m.id);
      }
    }
    return [...by.values()].sort((a, b) => b.ids.length - a.ids.length || a.kind.localeCompare(b.kind));
  }

  globalThis.JCPlan = { SOFT, toConfirm, selectable, reasonGroups, confirmPlan, skippable, alerts, alertGroups };
})();
