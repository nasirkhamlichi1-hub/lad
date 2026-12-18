/* Calculation engine — pure functions, no DOM. Runs in the browser and in Node (tests). */
(function (root) {
  const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : null;
  const r2 = x => x == null ? null : Math.round(x * 100) / 100;

  /* Ratings for one employee+competency in a cycle, grouped by source.
   * A response value of null means "not observed" — never treated as zero. */
  function ratingsFor(cycle, empId, compId) {
    const out = { manager: [], peer: [], self: [], notObserved: 0, raters: [] };
    cycle.assignments.filter(a => a.employeeId === empId).forEach(a => {
      const resp = cycle.responses[a.id];
      if (!resp || !resp.submitted) return;
      const v = resp.items[compId];
      if (!v) return;
      if (v.v == null) { out.notObserved++; return; }
      out[a.role].push(v.v);
      out.raters.push({ raterId: a.raterId, role: a.role, v: v.v });
    });
    return out;
  }

  /* Final proficiency: weighted over the sources that actually exist, weights re-normalised.
   * The manager rating is required unless policy says otherwise. */
  function finalLevel(cycle, empId, compId) {
    const p = cycle.snapshot.policy, w = p.sourceWeights;
    const r = ratingsFor(cycle, empId, compId);
    const src = { manager: mean(r.manager), peer: mean(r.peer), self: mean(r.self) };
    if (src.manager == null && p.requireManager) return { status: 'unassessed', reason: 'No manager rating', ...r, src };
    let num = 0, den = 0;
    for (const k of ['manager', 'peer', 'self']) if (src[k] != null) { num += src[k] * w[k]; den += w[k]; }
    if (!den) return { status: 'unassessed', reason: r.notObserved ? 'Not observed by any rater' : 'No ratings yet', ...r, src };
    const actual = num / den;
    const all = r.raters.filter(x => x.role !== 'self').map(x => x.v);
    const spread = all.length > 1 ? Math.max(...all) - Math.min(...all) : 0;
    let confidence = 'high'; const why = [];
    if (r.peer.length < p.minPeers) { confidence = 'medium'; why.push(`${r.peer.length} peer rating(s), policy minimum ${p.minPeers}`); }
    if (spread >= 1.5) { confidence = 'low'; why.push(`raters disagree by ${spread.toFixed(1)} levels`); }
    else if (spread >= 1 && confidence === 'high') { confidence = 'medium'; why.push(`raters disagree by ${spread.toFixed(1)} levels`); }
    if (src.manager == null) { confidence = 'low'; why.push('no manager rating'); }
    return { status: 'assessed', actual, src, confidence, why, ...r };
  }

  function sizeOf(shortage) { return shortage <= 0 ? 'none' : shortage < 0.5 ? 'small' : shortage < 1 ? 'medium' : 'large'; }
  function priority(shortage, critical) {
    const s = sizeOf(shortage);
    if (s === 'none') return null;
    if (critical) return s === 'small' ? 2 : 1;
    return s === 'large' ? 2 : s === 'medium' ? 3 : 4;
  }

  /* Score an employee against a profile (current job or a target job). */
  function scoreProfile(levels, profile, groupsOf, policy) {
    const rows = [];
    for (const [compId, req] of Object.entries(profile.req)) {
      const L = levels[compId];
      const critical = (profile.critical || []).includes(compId);
      if (!L || L.status !== 'assessed') { rows.push({ compId, req, critical, status: 'unassessed', reason: L ? L.reason : 'Not assessed for this competency' }); continue; }
      const actual = Math.round(L.actual * 1000) / 1000, credited = Math.min(actual, req), shortage = req - actual > 0.005 ? req - actual : 0;
      rows.push({ compId, req, critical, status: 'assessed', actual, credited, gap: actual - req, shortage, attainment: credited / req,
        exceeds: actual - req > 0.005, size: sizeOf(shortage), priority: priority(shortage, critical), confidence: L.confidence, why: L.why });
    }
    const done = rows.filter(r => r.status === 'assessed');
    let fit = null;
    if (done.length) {
      if (policy.fitMethod === 'C') fit = done.reduce((s, r) => s + r.credited, 0) / done.reduce((s, r) => s + r.req, 0);
      else if (policy.fitMethod === 'B') {
        let num = 0, den = 0;
        for (const [g, w] of Object.entries(policy.groupWeights)) {
          const gr = done.filter(r => groupsOf[r.compId] === g);
          if (gr.length) { num += mean(gr.map(r => r.attainment)) * w; den += w; }
        }
        fit = den ? num / den : null;
      } else fit = mean(done.map(r => r.attainment));
    }
    return { rows, fit, assessed: done.length, total: rows.length, coverage: rows.length ? done.length / rows.length : 0,
      gaps: done.filter(r => r.shortage > 0).length, criticalGaps: done.filter(r => r.shortage > 0 && r.critical).length,
      exceeds: done.filter(r => r.exceeds).length };
  }

  function employeeLevels(cycle, empId) {
    const comps = new Set(cycle.assignments.filter(a => a.employeeId === empId).flatMap(a => a.comps));
    const out = {}; comps.forEach(c => out[c] = finalLevel(cycle, empId, c));
    return out;
  }

  /* Rater calibration: each rater's average deviation from the other raters on the same
   * employee × competency. Positive = lenient, negative = severe. Self ratings handled separately. */
  function calibration(cycle) {
    const cells = {};
    cycle.assignments.forEach(a => {
      const resp = cycle.responses[a.id]; if (!resp || !resp.submitted) return;
      for (const [c, v] of Object.entries(resp.items)) if (v && v.v != null) {
        (cells[a.employeeId + '|' + c] = cells[a.employeeId + '|' + c] || []).push({ raterId: a.raterId, role: a.role, v: v.v });
      }
    });
    const raters = {}, self = {};
    for (const [key, list] of Object.entries(cells)) {
      const others = list.filter(x => x.role !== 'self');
      list.forEach(x => {
        const rest = others.filter(o => o !== x);
        if (!rest.length) return;
        const d = x.v - mean(rest.map(o => o.v));
        const bucket = x.role === 'self' ? self : raters;
        const R = bucket[x.raterId] = bucket[x.raterId] || { raterId: x.raterId, diffs: [], roles: new Set() };
        R.diffs.push(d); R.roles.add(x.role);
      });
    }
    const fin = o => Object.values(o).map(R => ({ raterId: R.raterId, roles: [...R.roles], n: R.diffs.length, bias: mean(R.diffs),
      flag: R.diffs.length >= 3 && Math.abs(mean(R.diffs)) >= 0.5 ? (mean(R.diffs) > 0 ? 'lenient' : 'severe') : null }));
    return { raters: fin(raters).sort((a, b) => Math.abs(b.bias) - Math.abs(a.bias)), self: fin(self).sort((a, b) => b.bias - a.bias) };
  }

  /* Profile consistency: a required level should never drop, or jump more than one level, between consecutive grades. */
  function profileAnomalies(sectionId, titles, profiles) {
    const out = [];
    const ordered = [...titles].sort((a, b) => a.rank - b.rank);
    for (let i = 1; i < ordered.length; i++) {
      const lo = profiles[sectionId + '|' + ordered[i - 1].id], hi = profiles[sectionId + '|' + ordered[i].id];
      if (!lo || !hi) continue;
      for (const c of new Set([...Object.keys(lo.req), ...Object.keys(hi.req)])) {
        const a = lo.req[c] || 0, b = hi.req[c] || 0;
        if (b < a) out.push({ compId: c, from: ordered[i - 1].id, to: ordered[i].id, msg: `drops from L${a} to ${b ? 'L' + b : 'not required'}` });
        else if (b - a > 1 && a > 0) out.push({ compId: c, from: ordered[i - 1].id, to: ordered[i].id, msg: `jumps from L${a} to L${b}` });
      }
    }
    return out;
  }

  const api = { mean, r2, ratingsFor, finalLevel, scoreProfile, employeeLevels, calibration, profileAnomalies, sizeOf, priority };
  if (typeof module !== 'undefined') module.exports = api; else root.ENGINE = api;
})(this);
