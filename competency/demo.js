/* Demo mode: when config.js sets window.LCAD_API = 'demo', every API call is answered here, in the
 * browser, from illustrative data. Same screens and rules as the live system; nothing leaves the device.
 * The live system (Azure) replaces this file's role with the real API. */
(function () {
  'use strict';
  if (/github\.io$/.test(location.hostname)) window.LCAD_API = 'demo';
  if (window.LCAD_API !== 'demo') return;
  const E = window.ENGINE, KEY = 'lcad.demo.v3';
  const clone = o => JSON.parse(JSON.stringify(o));
  const today = () => new Date().toISOString().slice(0, 10);
  const uid = p => p + Math.random().toString(36).slice(2, 9);
  const fail = (msg, status = 400) => { const e = new Error(msg); e.status = status; throw e; };
  const policy0 = () => ({ sourceWeights: { manager: 0.6, peer: 0.35, self: 0.05 }, minPeers: 2, requireManager: true, fitMethod: 'A',
    groupWeights: { G1: 0.4, G2: 0.2, G3: 0.2, G4: 0.2 }, scale: [0.5, 1, 1.5, 2, 2.5, 3], hrEmail: '', reassessMonths: 12, idpApproval: true, showReqToRaters: false,
    reminders: { enabled: true, daysBefore: [7, 3, 1] } });
  let DB;

  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const gauss = R => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(2 * Math.PI * R());
  const snap = v => Math.min(3, Math.max(0.5, Math.round(v * 2) / 2));
  const rank = id => (DB.titles.find(t => t.id === id) || { rank: 0 }).rank;

  function createCycle({ name, sections, deadline, created }) {
    const emps = DB.employees, prof = DB.profiles;
    const heads = sections.map(sid => emps.filter(e => e.sectionId === sid).sort((a, b) => rank(b.titleId) - rank(a.titleId))[0]).filter(Boolean);
    const c = { id: uid('CY'), name, created: created || today(), deadline: deadline || null, status: 'open', sections, snapshot: { policy: clone(DB.policy), profiles: {} }, assignments: [], responses: {} };
    emps.filter(e => sections.includes(e.sectionId)).forEach(e => {
      const key = e.sectionId + '|' + e.titleId, p = prof[key]; if (!p || !Object.keys(p.req).length) return;
      c.snapshot.profiles[e.id] = { key, req: clone(p.req), critical: clone(p.critical || []), version: p.version || 1 };
      const comps = Object.keys(p.req); let mgr = e.managerId; if (!mgr) { const h = heads.find(h => h.id !== e.id); mgr = h && h.id; }
      const peers = emps.filter(o => o.sectionId === e.sectionId && o.id !== e.id && o.id !== mgr && o.managerId !== e.id)
        .sort((a, b) => Math.abs(rank(a.titleId) - rank(e.titleId)) - Math.abs(rank(b.titleId) - rank(e.titleId))).slice(0, 3);
      const add = (raterId, role) => raterId && c.assignments.push({ id: uid('A'), employeeId: e.id, raterId, role, comps });
      add(mgr, 'manager'); peers.forEach(p2 => add(p2.id, 'peer')); add(e.id, 'self');
    });
    DB.cycles.push(c); return c;
  }
  function seed() {
    const S = clone(window.SEED);
    DB = { groups: S.groups, policy: policy0(), competencies: S.competencies, sections: S.sections, titles: S.titles, profiles: S.profiles, employees: S.employees,
      interventions: S.interventions, courses: [], cycles: [], idps: {}, pulses: [], audit: [], demo: true,
      users: [{ id: 4, email: 'tarek', name: 'Tarek', role: 'admin', employee_id: null }, { id: 1, email: 'hr@demo', name: 'HR Administrator', role: 'admin', employee_id: null },
        { id: 2, email: 'head@demo', name: 'Aisha H.', role: 'head', employee_id: 'E001' }, { id: 3, email: 'employee@demo', name: 'Khalid C.', role: 'employee', employee_id: 'E004' }] };
    const LEGAL = new Set(['C01', 'C02', 'C03', 'C04', 'C05', 'C06', 'C07', 'C08', 'C12', 'C15']);
    DB.competencies.forEach(c => {
      if (LEGAL.has(c.id)) DB.courses.push({ id: 'CLPD-' + c.id, provider: 'CLPD', title: c.en + ' — CLPD programme', url: 'https://training.legal.dubai.gov.ae/', compIds: [c.id], from: 1, to: 3, duration: '2 hours' });
      DB.courses.push({ id: 'LI-' + c.id, provider: 'LinkedIn Learning', title: 'Courses on ' + c.en, url: 'https://www.linkedin.com/learning/search?keywords=' + encodeURIComponent(c.en), compIds: [c.id], from: 1, to: 3, duration: 'Self-paced' });
    });
    const secs = ['S01', 'S02', 'S08'], R = rng(42), ability = {}, bias = {};
    DB.employees.forEach(e => { bias[e.id] = R() < 0.12 ? (R() < 0.5 ? 0.6 : -0.6) : 0; });
    const base = createCycle({ name: 'Baseline Assessment 2025', sections: secs, created: '2025-11-02', deadline: '2025-11-30' });
    const cur = createCycle({ name: 'Legal Competency Assessment 2026', sections: secs, created: '2026-11-20', deadline: '2027-01-15' });
    [base, cur].forEach((c, ci) => c.assignments.forEach(a => {
      if (ci === 1 && a.role !== 'manager' && R() < 0.08) return;
      const items = {};
      a.comps.forEach(cid => { const key = a.employeeId + cid, req = c.snapshot.profiles[a.employeeId].req[cid];
        if (ability[key] == null) ability[key] = req + gauss(R) * 0.55 - 0.45;
        if (a.role === 'peer' && R() < 0.06) { items[cid] = { v: null, note: '' }; return; }
        items[cid] = { v: snap(ability[key] + (ci ? 0.3 : 0) + bias[a.raterId] + (a.role === 'self' ? 0.45 : 0) + gauss(R) * 0.28), note: '' }; });
      c.responses[a.id] = { submitted: true, at: c.created, items };
    }));
    base.status = 'approved'; base.approvedAt = '2025-12-15';
    save();
  }
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(DB)); } catch (e) {} };
  function load() { try { DB = JSON.parse(localStorage.getItem(KEY)); } catch (e) { DB = null; } if (!DB || !DB.competencies) seed(); }
  const audit = (actor, action, entity, entity_id, detail) => { DB.audit.unshift({ at: new Date().toISOString(), actor, action, entity, entity_id, detail }); DB.audit = DB.audit.slice(0, 300); };

  const groupOf = () => Object.fromEntries(DB.competencies.map(k => [k.id, k.group]));
  const results = c => { const out = {}; Object.keys(c.snapshot.profiles).forEach(eid => { const levels = E.employeeLevels(c, eid); out[eid] = { levels, score: E.scoreProfile(levels, c.snapshot.profiles[eid], groupOf(), c.snapshot.policy) }; }); return out; };
  function recommend(compId, actual, req) {
    const step = Math.min(3, Math.max(1, Math.floor((actual || 0) + 1e-9) + 1));
    return DB.courses.filter(c => (c.compIds || []).includes(compId) && c.to >= Math.min(req, step) && c.from <= step)
      .sort((a, b) => (b.provider === 'CLPD') - (a.provider === 'CLPD') || Math.abs(a.to - req) - Math.abs(b.to - req)).slice(0, 4);
  }
  const RANK = { employee: 1, head: 2, hr: 3, admin: 4 };
  function canSee(u, eid) {
    if (RANK[u.role] >= 3 || u.employee_id === eid) return;
    const me = DB.employees.find(e => e.id === u.employee_id), e = DB.employees.find(x => x.id === eid);
    if (u.role === 'head' && me && e && (e.managerId === me.id || e.sectionId === me.sectionId)) return;
    fail('Not permitted', 403);
  }
  function personView(eid, u) {
    const e = DB.employees.find(x => x.id === eid); if (!e) fail('Employee not found', 404);
    const isHR = RANK[u.role] >= 3, usable = DB.cycles.filter(c => c.snapshot.profiles[eid] && (isHR || c.status === 'approved')), c = usable[usable.length - 1];
    const comp = id => DB.competencies.find(k => k.id === id) || { en: id, ar: '' };
    const base = { employee: { id: e.id, name: e.name, title: (DB.titles.find(t => t.id === e.titleId) || {}).en, section: (DB.sections.find(s => s.id === e.sectionId) || {}).en }, groups: DB.groups, ai: false };
    if (!c) return { ...base, cycle: null };
    const x = results(c)[eid], pol = c.snapshot.policy;
    const rows = x.score.rows.map(r => { const L = x.levels[r.compId] || {}, k = comp(r.compId);
      return { ...r, en: k.en, ar: k.ar, group: k.group, courses: r.shortage > 0 ? recommend(r.compId, r.actual, r.req) : [],
        src: L.src ? { manager: L.src.manager, self: L.src.self, peer: (L.peer || []).length >= pol.minPeers ? L.src.peer : null, peerCount: (L.peer || []).length } : null }; });
    const rk = rank(e.titleId);
    const readiness = DB.titles.filter(t => t.rank >= rk).sort((a, b) => a.rank - b.rank).map(t => { const p = DB.profiles[e.sectionId + '|' + t.id]; if (!p) return null;
      const s = E.scoreProfile(x.levels, p, groupOf(), pol); return { title: t.en, current: t.id === e.titleId, fit: s.fit, unassessed: s.total - s.assessed }; }).filter(Boolean);
    const history = usable.map(cy => { const rr = results(cy)[eid]; return { name: cy.name, fit: rr ? rr.score.fit : null }; });
    const idp = DB.idps[eid] ? clone(DB.idps[eid]) : null;
    if (idp) idp.items.forEach(it => { it.mentor = it.mentorId ? (DB.employees.find(m => m.id === it.mentorId) || {}).name : null; it.en = comp(it.compId).en; it.ar = comp(it.compId).ar; });
    return { ...base, cycle: { id: c.id, name: c.name, approved: c.status === 'approved' }, score: { fit: x.score.fit, assessed: x.score.assessed, total: x.score.total, gaps: x.score.gaps, criticalGaps: x.score.criticalGaps },
      rows, readiness, history, idp, pulses: DB.pulses.filter(p => p.empId === eid) };
  }
  const tokenOf = (cid, rid) => btoa(cid + '.' + rid).replace(/=+$/, '');
  const fromToken = t => { try { const [cid, rid] = atob(t).split('.'); const c = DB.cycles.find(x => x.id === cid); if (!c) throw 0; return { c, rid, mine: c.assignments.filter(a => a.raterId === rid) }; } catch (e) { fail('This link is not valid in this browser. Demo links only work on the device that created them.', 404); } };
  const base = () => location.href.split('#')[0];
  const userOf = () => { const t = localStorage.getItem('lcad.token'); const u = DB.users.find(x => 'demo:' + x.email === t); if (!u) fail('Sign in required', 401); return u; };
  const need = (u, r) => { if (RANK[u.role] < RANK[r]) fail('Not permitted', 403); };
  const arr = { competencies: 'id', sections: 'id', titles: 'id', employees: 'id', interventions: 'id', courses: 'id' };

  function handle(method, path, body) {
    const p = path.replace(/^\/api/, ''), seg = p.split('/').filter(Boolean);
    const M = (m, re) => method === m && re.test(p);
    if (M('POST', /^\/auth\/login$/)) { const name = String(body.email || '').trim().toLowerCase(), alias = { head: 'head@demo', employee: 'employee@demo', hr: 'hr@demo' };
      if (!name || !String(body.password || '')) fail('Enter a username and password', 401);
      let u = DB.users.find(x => x.email === (alias[name] || name));
      if (!u) { u = { id: DB.users.length + 10, email: name, name: name.charAt(0).toUpperCase() + name.slice(1), role: 'admin', employee_id: null }; DB.users.push(u); save(); } audit(u.email, 'login'); return { token: 'demo:' + u.email, user: { id: u.id, email: u.email, name: u.name, role: u.role, employeeId: u.employee_id } }; }
    if (M('POST', /^\/auth\/(forgot|password)$/)) fail('Passwords are not used in the demo');
    if (seg[0] === 'rate') {
      const { c, rid, mine } = fromToken(seg[1]);
      if (method === 'GET') { const emp = id => DB.employees.find(e => e.id === id) || { name: '' }, pol = c.snapshot.policy;
        const ids = [...new Set(mine.flatMap(a => a.comps))];
        return { c: { id: c.id, name: c.name, deadline: c.deadline, closed: c.status === 'approved' }, r: { id: rid, name: emp(rid).name }, scale: pol.scale, ai: false,
          g: Object.fromEntries(DB.groups.map(g => [g.id, [g.en, g.ar]])),
          k: Object.fromEntries(ids.map(id => { const x = DB.competencies.find(k => k.id === id); return [id, [x.en, x.ar, x.def, x.levels[1], x.levels[2], x.levels[3], x.group]]; })),
          i: mine.map(a => { const e = emp(a.employeeId), r = c.responses[a.id]; return { a: a.id, e: e.name, t: (DB.titles.find(t => t.id === e.titleId) || {}).en, s: (DB.sections.find(s => s.id === e.sectionId) || {}).en,
            role: a.role, submitted: !!(r && r.submitted), answers: clone(r ? r.items : {}), comps: a.comps.map(k => [k, pol.showReqToRaters ? c.snapshot.profiles[a.employeeId].req[k] : null]) }; }) }; }
      if (c.status === 'approved') fail('This assessment cycle is closed');
      const a = mine.find(x => x.id === body.a); if (!a) fail('Not your assessment', 403);
      const r = c.responses[a.id] = c.responses[a.id] || { submitted: false, items: {} };
      if (seg[2] === 'answer') { if (r.submitted) fail('Already submitted'); const it = r.items[body.k] = r.items[body.k] || {}; if ('v' in body) it.v = body.v; if ('note' in body) it.note = body.note; save(); return { ok: true }; }
      if (seg[2] === 'submit') { const miss = a.comps.filter(k => !r.items[k] || !('v' in r.items[k])); if (miss.length) fail(miss.length + ' still unrated'); r.submitted = true; r.at = today(); audit('rater:' + rid, 'submit', 'assignment', a.id); save(); return { ok: true }; }
      fail('AI features are switched on in the live system, not in this demo', 503);
    }
    const u = userOf();
    if (M('GET', /^\/me$/)) return { user: { id: u.id, email: u.email, name: u.name, role: u.role, employeeId: u.employee_id }, ai: false, email: 'demo' };
    if (M('GET', /^\/my$/)) { if (!u.employee_id) return { employee: null }; const v = personView(u.employee_id, u);
      if (u.role === 'head') { const me = DB.employees.find(e => e.id === u.employee_id), c = DB.cycles.filter(x => x.status === 'approved').pop(), R = c ? results(c) : {};
        v.team = DB.employees.filter(e => e.id !== me.id && (e.managerId === me.id || e.sectionId === me.sectionId)).map(t => ({ id: t.id, name: t.name, title: (DB.titles.find(x => x.id === t.titleId) || {}).en, fit: R[t.id] ? R[t.id].score.fit : null, criticalGaps: R[t.id] ? R[t.id].score.criticalGaps : null, plan: DB.idps[t.id] ? DB.idps[t.id].status : null })); }
      return v; }
    if (M('GET', /^\/people\/[^/]+$/)) { canSee(u, seg[1]); return personView(seg[1], u); }
    if (M('POST', /^\/people\/[^/]+\/idp$/)) { canSee(u, seg[1]); const d = DB.idps[seg[1]]; if (!d) fail('No plan yet', 404);
      if (body.action === 'agree') { if (u.employee_id === seg[1]) d.agreedByEmployee = true; else d.agreedByManager = true; }
      else { const a = d.items[body.i].actions[body.j]; a.done = !!body.done; }
      if (d.agreedByEmployee && d.agreedByManager && d.status === 'draft') { d.status = 'agreed'; d.agreedAt = today(); } save(); return { ok: true, status: d.status }; }
    if (M('POST', /^\/pulses$/)) { need(u, 'head'); canSee(u, body.employeeId); DB.pulses.push({ id: DB.pulses.length + 1, empId: body.employeeId, compId: body.compId, v: +body.v, date: today() }); save(); return { ok: true }; }
    need(u, 'hr');
    if (M('GET', /^\/state$/)) { const s = clone(DB); delete s.users; delete s.audit; return s; }
    if (M('POST', /^\/sync$/)) {
      for (const op of body.ops || []) {
        if (op.collection === 'policy') { const w = op.value.sourceWeights; if (Math.abs(w.manager + w.peer + w.self - 1) > 0.001) fail('Rater weights must add up to 100%'); DB.policy = op.value; continue; }
        if (op.collection === 'groups') { DB.groups = op.value; continue; }
        if (op.collection === 'profiles') { if (op.delete) delete DB.profiles[op.id]; else { for (const v of Object.values(op.value.req || {})) if (![1, 2, 3].includes(+v)) fail('Level must be 1, 2 or 3'); DB.profiles[op.id] = { ...op.value, version: (op.value.version || 1) + 1 }; } continue; }
        if (op.collection === 'idps') { if (op.delete) delete DB.idps[op.id]; else DB.idps[op.id] = op.value; continue; }
        const list = DB[op.collection]; if (!list) fail('Unknown collection');
        const i = list.findIndex(x => x.id === op.id);
        if (op.delete) { if (i >= 0) list.splice(i, 1); } else if (i >= 0) list[i] = op.value; else list.push(op.value);
      }
      audit(u.email, 'update', 'config'); save(); return { ok: true };
    }
    if (M('POST', /^\/cycles$/)) { if (!(body.sections || []).length) fail('Choose at least one section'); const c = createCycle({ name: body.name, sections: body.sections, deadline: body.deadline }); audit(u.email, 'create', 'cycle', c.id); save(); return { id: c.id }; }
    const cyc = () => { const c = DB.cycles.find(x => x.id === seg[1]); if (!c) fail('Cycle not found', 404); return c; };
    if (M('DELETE', /^\/cycles\/[^/]+$/)) { const c = cyc(); if (c.status === 'approved') fail('Approved cycles cannot be deleted'); DB.cycles = DB.cycles.filter(x => x !== c); save(); return { ok: true }; }
    if (M('POST', /^\/cycles\/[^/]+\/assignments$/)) { const c = cyc(), p2 = c.snapshot.profiles[body.employeeId]; if (!p2) fail('Employee is not in this cycle'); c.assignments.push({ id: uid('A'), employeeId: body.employeeId, raterId: body.raterId, role: body.role || 'peer', comps: Object.keys(p2.req) }); save(); return { ok: true }; }
    if (M('DELETE', /^\/assignments\/[^/]+$/)) { for (const c of DB.cycles) { const a = c.assignments.find(x => x.id === seg[1]); if (a) { if (c.responses[a.id] && c.responses[a.id].submitted) fail('Submitted assessments cannot be removed'); c.assignments = c.assignments.filter(x => x !== a); } } save(); return { ok: true }; }
    if (M('POST', /^\/cycles\/[^/]+\/link$/)) { const c = cyc(); return { url: base() + '#/r/' + tokenOf(c.id, body.raterId) }; }
    if (M('POST', /^\/cycles\/[^/]+\/invite$/)) { const c = cyc(); return { sent: 0, failed: (body.raterIds || []).map(rid => { const e = DB.employees.find(x => x.id === rid) || {}; return { raterId: rid, name: e.name, email: e.email, error: 'email is switched off in the demo', url: base() + '#/r/' + tokenOf(c.id, rid) }; }) }; }
    if (M('POST', /^\/cycles\/[^/]+\/approve$/)) { const c = cyc(); c.status = 'approved'; c.approvedAt = today(); audit(u.email, 'approve', 'cycle', c.id); save(); return { ok: true }; }
    if (M('GET', /^\/audit/)) return DB.audit;
    if (M('GET', /^\/email-log$/)) return [];
    if (M('GET', /^\/users$/)) return DB.users.map(x => ({ ...x, active: true, has_password: true, last_login: null }));
    if (M('POST', /^\/admin\/clear-demo$/)) { localStorage.removeItem(KEY); seed(); return { ok: true }; }
    if (seg[0] === 'ai') fail('AI features are switched on in the live system, not in this demo', 503);
    fail('Not available in the demo');
  }
  window.LCAD_DEMO = {
    request: async (method, path, body) => { if (!DB) load(); if (DB && !DB.users.some(x => x.email === 'tarek')) DB.users.unshift({ id: 4, email: 'tarek', name: 'Tarek', role: 'admin', employee_id: null }); return clone(handle(method, path, body ? clone(body) : {}) || {}); },
    accounts: () => [['hr@demo', 'HR administrator', 'Everything: dashboards, intelligence, cycles, settings'], ['head@demo', 'Section head — Aisha H.', 'Her own results, her team and their plans'], ['employee@demo', 'Employee — Khalid C.', 'His own skills map, courses and plan']],
    reset: () => { localStorage.removeItem(KEY); localStorage.removeItem('lcad.token'); seed(); },
  };
})();
