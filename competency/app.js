/* Legal Competency Assessment & Development System — single-page app.
 * Data lives in this browser only (localStorage). Raters work through secure
 * links that carry their assignment; their answers come back as a response
 * code that HR imports. No assessment data ever touches a server. */
(function () {
  'use strict';
  const E = window.ENGINE, KEY = 'lcad.v1';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pct = x => x == null || isNaN(x) ? '—' : (x * 100).toFixed(1) + '%';
  const f2 = x => x == null ? '—' : Number(x).toFixed(2);
  const clone = o => JSON.parse(JSON.stringify(o));
  const uid = p => p + Math.random().toString(36).slice(2, 9);
  const today = () => new Date().toISOString().slice(0, 10);

  /* ───────────── state ───────────── */
  let S, ver = 0;
  const defaultPolicy = () => ({
    sourceWeights: { manager: 0.6, peer: 0.35, self: 0.05 }, minPeers: 2, requireManager: true,
    fitMethod: 'A', groupWeights: { G1: 0.4, G2: 0.2, G3: 0.2, G4: 0.2 },
    scale: [0.5, 1, 1.5, 2, 2.5, 3], hrEmail: '', reassessMonths: 12, idpApproval: true, showReqToRaters: false,
  });
  function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const gauss = R => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(2 * Math.PI * R());
  const snapScale = v => Math.min(3, Math.max(0.5, Math.round(v * 2) / 2));

  function seedState() {
    const d = clone(window.SEED);
    S = { ...d, policy: defaultPolicy(), cycles: [], idps: {}, pulses: [], ui: {}, demo: true };
    const secs = ['S01', 'S02', 'S08'];
    const R = rng(42), ability = {}, bias = {};
    S.employees.forEach(e => { bias[e.id] = R() < 0.12 ? (R() < 0.5 ? 0.6 : -0.6) : 0; });
    const base = createCycle('Baseline Assessment 2025', secs, '2025-11-02', '2025-11-30');
    const cur = createCycle('Legal Competency Assessment 2026', secs, '2026-11-20', '2026-12-31');
    [base, cur].forEach((c, ci) => {
      c.assignments.forEach(a => {
        if (ci === 1 && a.role !== 'manager' && R() < 0.08) return; // a few peer/self forms still outstanding
        const items = {};
        a.comps.forEach(cid => {
          const key = a.employeeId + cid, req = c.snapshot.profiles[a.employeeId].req[cid];
          if (ability[key] == null) ability[key] = req + gauss(R) * 0.55 - 0.45;
          const lvl = ability[key] + (ci ? 0.3 : 0);
          if (a.role === 'peer' && R() < 0.06) { items[cid] = { v: null, note: '' }; return; }
          items[cid] = { v: snapScale(lvl + bias[a.raterId] + (a.role === 'self' ? 0.45 : 0) + gauss(R) * 0.28), note: '' };
        });
        c.responses[a.id] = { submitted: true, at: c.created, items };
      });
    });
    base.status = 'approved'; base.approvedAt = '2025-12-15';
    S.ui.cycleId = cur.id;
    save();
    S.employees.filter(e => e.sectionId === 'S01').slice(1, 9).forEach((e, i) => { const p = draftIDP(cur, e.id); if (!p) return; if (i % 2) { p.status = 'agreed'; p.agreedAt = '2026-12-10'; } S.idps[e.id] = p; });
    save();
  }
  function load() { try { const x = JSON.parse(localStorage.getItem(KEY)); if (x && x.competencies) { S = x; return true; } } catch (e) {} return false; }
  function save() { ver++; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save: browser storage is full or blocked.'); } }

  /* ───────────── lookups ───────────── */
  const comp = id => S.competencies.find(c => c.id === id) || { id, en: id, ar: '', levels: { 1: [], 2: [], 3: [] } };
  const titleOf = id => S.titles.find(t => t.id === id) || { en: '—', rank: 0 };
  const sectionOf = id => S.sections.find(s => s.id === id) || { en: '—', dept: '' };
  const emp = id => S.employees.find(e => e.id === id) || { name: '(removed)', id };
  const groupOf = () => Object.fromEntries(S.competencies.map(c => [c.id, c.group]));
  const cycle = id => S.cycles.find(c => c.id === (id || S.ui.cycleId)) || S.cycles[S.cycles.length - 1];

  /* ───────────── cycles ───────────── */
  function suggestPeers(e) {
    return S.employees.filter(o => o.sectionId === e.sectionId && o.id !== e.id && o.id !== e.managerId && o.managerId !== e.id)
      .sort((a, b) => Math.abs(titleOf(a.titleId).rank - titleOf(e.titleId).rank) - Math.abs(titleOf(b.titleId).rank - titleOf(e.titleId).rank))
      .slice(0, 3);
  }
  function headOf(sectionId) { return S.employees.filter(e => e.sectionId === sectionId).sort((a, b) => titleOf(b.titleId).rank - titleOf(a.titleId).rank)[0]; }
  function createCycle(name, sectionIds, created, deadline) {
    const c = { id: uid('CY'), name, created: created || today(), deadline, status: 'open', sections: sectionIds,
      snapshot: { policy: clone(S.policy), profiles: {}, dictionaryAt: today() }, assignments: [], responses: {} };
    const people = S.employees.filter(e => sectionIds.includes(e.sectionId));
    people.forEach(e => {
      const key = e.sectionId + '|' + e.titleId, p = S.profiles[key];
      if (!p || !Object.keys(p.req).length) return;
      c.snapshot.profiles[e.id] = { key, req: clone(p.req), critical: clone(p.critical || []), version: p.version || 1 };
      const comps = Object.keys(p.req);
      let mgr = e.managerId;
      if (!mgr) { const others = sectionIds.map(headOf).filter(h => h && h.id !== e.id); mgr = others[0] && others[0].id; }
      const add = (raterId, role) => raterId && c.assignments.push({ id: uid('A'), employeeId: e.id, raterId, role, comps });
      add(mgr, 'manager'); suggestPeers(e).forEach(p2 => add(p2.id, 'peer')); add(e.id, 'self');
    });
    S.cycles.push(c);
    return c;
  }

  /* ───────────── results (cached per state version) ───────────── */
  let cache = { v: -1 };
  function results(c) {
    c = c || cycle(); if (!c) return null;
    if (cache.v === ver && cache[c.id]) return cache[c.id];
    if (cache.v !== ver) cache = { v: ver };
    const g = groupOf(), pol = c.snapshot.policy, byEmp = {};
    Object.keys(c.snapshot.profiles).forEach(eid => {
      const levels = E.employeeLevels(c, eid);
      byEmp[eid] = { levels, score: E.scoreProfile(levels, c.snapshot.profiles[eid], g, pol) };
    });
    const asg = c.assignments.length, sub = c.assignments.filter(a => c.responses[a.id] && c.responses[a.id].submitted).length;
    const fits = Object.values(byEmp).map(x => x.score.fit).filter(x => x != null);
    return (cache[c.id] = { byEmp, completion: asg ? sub / asg : 0, submitted: sub, assignments: asg, fit: E.mean(fits),
      criticalGaps: Object.values(byEmp).reduce((s, x) => s + x.score.criticalGaps, 0) });
  }

  /* ───────────── capability network: mentors, key-person risk, readiness ───────────── */
  function holders(c, compId, min) {
    const R = results(c); const out = [];
    for (const [eid, x] of Object.entries(R.byEmp)) { const L = x.levels[compId]; if (L && L.status === 'assessed' && L.actual >= min && L.confidence !== 'low') out.push({ eid, actual: L.actual }); }
    return out.sort((a, b) => b.actual - a.actual);
  }
  function mentorFor(c, empId, compId, target) {
    const load = {}; Object.values(S.idps).forEach(p => p.items.forEach(i => { if (i.mentorId) load[i.mentorId] = (load[i.mentorId] || 0) + 1; }));
    const me = emp(empId);
    const cands = holders(c, compId, Math.max(target - 0.25, 2)).filter(h => h.eid !== empId && (load[h.eid] || 0) < 3);
    cands.sort((a, b) => (emp(b.eid).sectionId === me.sectionId) - (emp(a.eid).sectionId === me.sectionId) || b.actual - a.actual);
    return cands[0] ? cands[0].eid : null;
  }
  function keyPersonRisks(c) {
    const out = [];
    (c.sections || []).forEach(sid => {
      const need = new Set();
      Object.entries(c.snapshot.profiles).forEach(([eid, p]) => { if (emp(eid).sectionId === sid) Object.entries(p.req).forEach(([k, v]) => v === 3 && need.add(k)); });
      need.forEach(k => {
        const h = holders(c, k, 2.75).filter(x => emp(x.eid).sectionId === sid);
        if (h.length <= 1) out.push({ sid, compId: k, holders: h.map(x => x.eid) });
      });
    });
    return out;
  }
  function readiness(c, empId) {
    const e = emp(empId), R = results(c), x = R.byEmp[empId]; if (!x) return [];
    const rank = titleOf(e.titleId).rank;
    return S.titles.filter(t => t.rank >= rank).sort((a, b) => a.rank - b.rank).map(t => {
      const p = S.profiles[e.sectionId + '|' + t.id]; if (!p) return null;
      return { title: t, current: t.id === e.titleId, score: E.scoreProfile(x.levels, p, groupOf(), c.snapshot.policy) };
    }).filter(Boolean);
  }

  /* ───────────── development plans ───────────── */
  function transitions(actual, req) {
    const out = []; if (req >= 2 && actual < 1.75) out.push([1, 2]); if (req >= 3) out.push([2, 3]); if (req === 1) out.push([1, 2]);
    return out;
  }
  function draftIDP(c, empId) {
    const x = results(c).byEmp[empId]; if (!x) return null;
    const rows = x.score.rows.filter(r => r.priority && r.priority <= 3).sort((a, b) => a.priority - b.priority || b.shortage - a.shortage).slice(0, 4);
    const items = rows.map(r => {
      const tr = transitions(r.actual, r.req), [f, t] = tr[0] || [1, 2];
      const acts = S.interventions.filter(i => i.compId === r.compId && i.from === f && i.to === t);
      const days = Math.max(60, ...acts.map(a => a.days || 0)) * tr.length;
      return { compId: r.compId, current: r.actual, target: r.req, priority: r.priority, stage: `L${f}→L${t}`, mentorId: mentorFor(c, empId, r.compId, r.req),
        due: new Date(Date.now() + days * 864e5).toISOString().slice(0, 10),
        actions: acts.map(a => ({ mode: a.mode, text: a.text, evidence: a.evidence, clpd: !!a.clpd, done: false })) };
    });
    return { empId, cycleId: c.id, status: 'draft', created: today(), items };
  }

  /* ───────────── rater links: compressed, self-contained packets ───────────── */
  const b64u = {
    enc: bytes => { let s = ''; bytes.forEach(b => s += String.fromCharCode(b)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); },
    dec: str => { const s = atob(str.replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(s, ch => ch.charCodeAt(0)); },
  };
  async function pack(obj) {
    const data = new TextEncoder().encode(JSON.stringify(obj));
    if (!window.CompressionStream) return 'j' + b64u.enc(data);
    const cs = new Blob([data]).stream().pipeThrough(new CompressionStream('deflate-raw'));
    return 'z' + b64u.enc(new Uint8Array(await new Response(cs).arrayBuffer()));
  }
  async function unpack(code) {
    code = code.trim(); const kind = code[0], bytes = b64u.dec(code.slice(1));
    if (kind === 'j') return JSON.parse(new TextDecoder().decode(bytes));
    const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return JSON.parse(await new Response(ds).text());
  }
  function raterPacket(c, raterId) {
    const mine = c.assignments.filter(a => a.raterId === raterId);
    const ids = [...new Set(mine.flatMap(a => a.comps))];
    const pol = c.snapshot.policy;
    return { v: 1, c: { id: c.id, name: c.name, deadline: c.deadline }, r: { id: raterId, name: emp(raterId).name }, hr: pol.hrEmail, scale: pol.scale,
      g: Object.fromEntries(S.groups.map(g => [g.id, [g.en, g.ar]])),
      k: Object.fromEntries(ids.map(id => { const x = comp(id); return [id, [x.en, x.ar, x.def, x.levels[1], x.levels[2], x.levels[3], x.group]]; })),
      i: mine.map(a => { const e = emp(a.employeeId); return { a: a.id, e: e.name, t: titleOf(e.titleId).en, s: sectionOf(e.sectionId).en, role: a.role,
        comps: a.comps.map(k => [k, pol.showReqToRaters ? c.snapshot.profiles[a.employeeId].req[k] : null]) }; }) };
  }
  const linkBase = () => location.href.split('#')[0];
  async function raterLink(c, raterId) { return linkBase() + '#/r/' + await pack(raterPacket(c, raterId)); }

  /* ───────────── UI shell ───────────── */
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3200); }
  function modal(html) { $('#modal-body').innerHTML = html; $('#modal').classList.add('on'); }
  function closeModal() { $('#modal').classList.remove('on'); }
  window.closeModal = closeModal;
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch (e) { prompt('Copy this:', text); } }

  const NAV = [
    ['', 'Overview'], ['sections', 'Sections'], ['people', 'People'], ['cycles', 'Assessment cycles'],
    ['dictionary', 'Competency dictionary'], ['profiles', 'Job profiles'], ['library', 'Development library'], ['settings', 'Settings & data'],
  ];
  function shell(route, body) {
    const c = cycle();
    $('#app').innerHTML = `
      <header class="top"><div class="brand"><b>Legal Competency Assessment &amp; Development</b><span class="ar">نظام تقييم وتطوير الكفاءات القانونية</span></div>
        <div class="top-r">${S.cycles.length ? `<label class="muted">Cycle</label><select id="cyc">${S.cycles.map(x => `<option value="${x.id}" ${c && x.id === c.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}</div></header>
      <div class="wrap"><nav class="side">${NAV.map(([r, l]) => `<a href="#/${r}" class="${route === r ? 'on' : ''}">${l}</a>`).join('')}
        ${S.demo ? '<div class="demo">Illustrative demo data. Load your own under Settings &amp; data.</div>' : ''}</nav>
        <main>${body}</main></div>`;
    const sel = $('#cyc'); if (sel) sel.onchange = () => { S.ui.cycleId = sel.value; save(); router(); };
  }
  const kpi = (v, l, sub) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const bar = (label, v, opts = {}) => `<div class="bar"><div class="bl">${label}</div><div class="bt"><div class="bf ${opts.cls || tone(v)}" style="width:${Math.max(0, Math.min(1, v || 0)) * 100}%"></div>${opts.mark != null ? `<div class="bm" style="left:${opts.mark * 100}%"></div>` : ''}</div><div class="bv">${opts.text || pct(v)}</div></div>`;
  const tone = v => v == null ? 'na' : v >= 0.999 ? 'met' : v >= 0.8 ? 'ok' : v >= 0.7 ? 'warn' : 'bad';
  const provisional = c => c.status !== 'approved' ? `<div class="banner">Provisional results — <b>${esc(c.name)}</b> has not been approved. Review calibration before approving.</div>` : '';
  const pill = (t, cls) => `<span class="pill ${cls || ''}">${t}</span>`;
  const prioPill = p => p ? pill('P' + p, 'p' + p) : '';

  /* ───────────── pages ───────────── */
  function pageOverview() {
    const c = cycle();
    if (!c) return shell('', `<h1>Overview</h1><p>No assessment cycle yet. <a href="#/cycles">Create one</a>.</p>`);
    const R = results(c), g = groupOf();
    const idpN = Object.values(S.idps).filter(p => p.cycleId === c.id), agreed = idpN.filter(p => p.status !== 'draft').length;
    const secRows = (c.sections || []).map(sid => {
      const f = Object.entries(R.byEmp).filter(([e]) => emp(e).sectionId === sid).map(([, x]) => x.score.fit).filter(x => x != null);
      return `<a href="#/section/${sid}">${bar(esc(sectionOf(sid).en), E.mean(f))}</a>`;
    }).join('');
    const grp = S.groups.map(gr => {
      const vals = Object.values(R.byEmp).flatMap(x => x.score.rows.filter(r => r.status === 'assessed' && g[r.compId] === gr.id).map(r => r.attainment));
      return bar(`${esc(gr.en)}<span class="ar sm">${gr.ar}</span>`, E.mean(vals));
    }).join('');
    const trend = S.cycles.map(x => { const r = results(x); return bar(esc(x.name), r.fit, { cls: 'navy' }); }).join('');
    const kp = keyPersonRisks(c), cal = E.calibration(c), flagged = cal.raters.filter(r => r.flag).length;
    const lowConf = Object.values(R.byEmp).reduce((s, x) => s + x.score.rows.filter(r => r.confidence === 'low').length, 0);
    const needs = {};
    Object.values(R.byEmp).forEach(x => x.score.rows.forEach(r => { if (r.shortage > 0) needs[r.compId] = (needs[r.compId] || 0) + 1; }));
    const topNeeds = Object.entries(needs).sort((a, b) => b[1] - a[1]).slice(0, 6);
    return shell('', `${provisional(c)}<h1>Department capability</h1><p class="muted">${esc(c.name)} · ${Object.keys(R.byEmp).length} employees in ${c.sections.length} sections</p>
      <div class="kpis">${kpi(pct(R.fit), 'Overall competency fit')}${kpi(pct(R.completion), 'Assessment completion', `${R.submitted}/${R.assignments} rater forms`)}
        ${kpi(R.criticalGaps, 'Critical competency gaps')}${kpi(idpN.length ? pct(agreed / idpN.length) : '—', 'Development plans agreed', `${agreed}/${idpN.length} drafted`)}</div>
      <div class="grid2"><section class="card"><h3>Fit by section</h3>${secRows}</section><section class="card"><h3>Attainment by competency group</h3>${grp}</section></div>
      <div class="grid2"><section class="card"><h3>Capability risks</h3>
        <div class="risk"><b>${kp.length}</b> key-person risks <span class="muted">— Level 3 competencies held by one person or nobody in a section</span></div>
        ${kp.slice(0, 5).map(k => `<div class="li">${esc(sectionOf(k.sid).en)}: <b>${esc(comp(k.compId).en)}</b> — ${k.holders.length ? 'only ' + esc(emp(k.holders[0]).name) : 'no holder'}</div>`).join('')}
        <div class="risk"><b>${flagged}</b> raters with a consistent lenient or severe pattern <a href="#/calibration/${c.id}">review</a></div>
        <div class="risk"><b>${lowConf}</b> low-confidence ratings <span class="muted">— verify before treating as gaps</span></div></section>
        <section class="card"><h3>Most common development needs</h3>${topNeeds.map(([k, n]) => bar(esc(comp(k).en), n / Object.keys(R.byEmp).length, { text: n + ' staff', cls: 'gold' })).join('')}</section></div>
      <section class="card"><h3>Improvement over assessment cycles</h3>${trend}<p class="muted sm">Compare cycles with matched employees and unchanged job profiles before drawing conclusions.</p></section>`);
  }

  function pageSections() {
    const c = cycle(), R = c && results(c);
    const rows = S.sections.map(s => {
      const staff = S.employees.filter(e => e.sectionId === s.id).length;
      const f = R ? Object.entries(R.byEmp).filter(([e]) => emp(e).sectionId === s.id).map(([, x]) => x.score.fit).filter(x => x != null) : [];
      return `<tr><td><a href="#/section/${s.id}">${esc(s.en)}</a></td><td class="muted">${esc(s.dept)}</td><td>${staff}</td><td>${f.length ? pct(E.mean(f)) : '<span class="muted">not in cycle</span>'}</td></tr>`;
    }).join('');
    shell('sections', `<h1>Sections</h1><table class="t"><thead><tr><th>Section</th><th>Department</th><th>Staff</th><th>Average fit</th></tr></thead><tbody>${rows}</tbody></table>`);
  }

  function pageSection(sid) {
    const c = cycle(), R = results(c), s = sectionOf(sid);
    const staff = Object.keys(R.byEmp).filter(e => emp(e).sectionId === sid).sort((a, b) => titleOf(emp(b).titleId).rank - titleOf(emp(a).titleId).rank);
    if (!staff.length) return shell('sections', `<h1>${esc(s.en)}</h1><p>This section is not part of ${esc(c.name)}.</p>`);
    const comps = S.competencies.filter(k => staff.some(e => c.snapshot.profiles[e].req[k.id]));
    const head = `<tr><th class="sticky">Employee</th><th>Fit</th>${comps.map(k => `<th class="rot" title="${esc(k.en)}"><span>${esc(k.en)}</span></th>`).join('')}</tr>`;
    const body = staff.map(eid => {
      const x = R.byEmp[eid], rowMap = Object.fromEntries(x.score.rows.map(r => [r.compId, r]));
      return `<tr><td class="sticky"><a href="#/employee/${eid}">${esc(emp(eid).name)}</a><div class="muted sm">${esc(titleOf(emp(eid).titleId).en)}</div></td><td><b>${pct(x.score.fit)}</b></td>
        ${comps.map(k => { const r = rowMap[k.id]; if (!r) return '<td class="hm nr" title="Not required"></td>';
          if (r.status !== 'assessed') return `<td class="hm ua" title="Not assessed: ${esc(r.reason)}">?</td>`;
          return `<td class="hm ${tone(r.attainment)} ${r.confidence === 'low' ? 'lc' : ''}" title="${esc(k.en)}: actual ${f2(r.actual)} / required ${r.req}${r.critical ? ' · critical' : ''}${r.confidence !== 'high' ? ' · ' + r.confidence + ' confidence' : ''}">${r.critical ? '•' : ''}</td>`; }).join('')}</tr>`;
    }).join('');
    const kp = keyPersonRisks(c).filter(k => k.sid === sid);
    const headP = S.profiles[sid + '|T7'];
    const bench = headP ? staff.filter(e => emp(e).titleId !== 'T7').map(e => ({ e, s: E.scoreProfile(R.byEmp[e].levels, headP, groupOf(), c.snapshot.policy) }))
      .sort((a, b) => (b.s.fit || 0) * b.s.coverage - (a.s.fit || 0) * a.s.coverage).slice(0, 5) : [];
    shell('sections', `${provisional(c)}<h1>${esc(s.en)}</h1><p class="muted">${esc(s.dept)} · ${staff.length} employees</p>
      <section class="card"><h3>Team competency heatmap</h3><div class="legend"><span class="hm met"></span>Met <span class="hm ok"></span>80–99% <span class="hm warn"></span>70–79% <span class="hm bad"></span>Below 70% <span class="hm ua">?</span>Not assessed <span class="hm nr"></span>Not required <span class="hm ok lc"></span>Low confidence · • critical</div>
        <div class="scroll"><table class="heat">${head}${body}</table></div></section>
      <div class="grid2"><section class="card"><h3>Key-person risks</h3>${kp.length ? kp.map(k => `<div class="li"><b>${esc(comp(k.compId).en)}</b> — ${k.holders.length ? 'only ' + esc(emp(k.holders[0]).name) + ' holds Level 3' : 'nobody holds Level 3'}</div>`).join('') : '<p class="muted">None: every Level 3 requirement has at least two holders.</p>'}</section>
        <section class="card"><h3>Succession bench — Head of Section</h3>${bench.map(b => bar(`<a href="#/employee/${b.e}">${esc(emp(b.e).name)}</a>`, b.s.fit, { text: `${pct(b.s.fit)}${b.s.coverage < 1 ? ` · ${b.s.total - b.s.assessed} unassessed` : ''}` })).join('')}
          <p class="muted sm">Readiness counts only assessed competencies; unassessed ones are flagged, never treated as zero.</p></section></div>`);
  }

  function pageEmployee(eid) {
    const c = cycle(), R = results(c), x = R.byEmp[eid], e = emp(eid);
    if (!x) return shell('people', `<h1>${esc(e.name)}</h1><p>Not included in ${esc(c.name)}.</p>`);
    const sc = x.score, g = groupOf();
    const rows = [...sc.rows].sort((a, b) => (a.priority || 9) - (b.priority || 9) || (b.shortage || 0) - (a.shortage || 0)).map(r => {
      const k = comp(r.compId);
      if (r.status !== 'assessed') return `<tr><td>${esc(k.en)}<div class="ar sm">${k.ar}</div></td><td>${r.req}</td><td colspan="4" class="muted">Not assessed — ${esc(r.reason)}</td></tr>`;
      const L = x.levels[r.compId], peerShown = L.peer.length >= c.snapshot.policy.minPeers;
      return `<tr><td>${esc(k.en)}${r.critical ? ' ' + pill('critical', 'crit') : ''}<div class="ar sm">${k.ar}</div></td><td>${r.req}</td>
        <td><b>${f2(r.actual)}</b><div class="muted sm">M ${f2(L.src.manager)} · P ${peerShown ? f2(L.src.peer) : (L.peer.length ? '(hidden <' + c.snapshot.policy.minPeers + ')' : '—')} · S ${f2(L.src.self)}</div></td>
        <td class="${r.gap < 0 ? 'neg' : 'pos'}">${r.gap > 0 ? '+' : ''}${f2(r.gap)}</td><td>${pct(r.attainment)}</td>
        <td>${prioPill(r.priority)} ${r.confidence !== 'high' ? pill(r.confidence + ' confidence', 'conf') : ''}${r.exceeds ? pill('above required', 'ex') : ''}</td></tr>`;
    }).join('');
    const grp = S.groups.map(gr => { const v = sc.rows.filter(r => r.status === 'assessed' && g[r.compId] === gr.id).map(r => r.attainment); return v.length ? bar(esc(gr.en), E.mean(v)) : ''; }).join('');
    const ready = readiness(c, eid).map(rd => bar(`${esc(rd.title.en)}${rd.current ? ' <span class="muted sm">(current)</span>' : ''}`, rd.score.fit,
      { text: `${pct(rd.score.fit)}${rd.score.total - rd.score.assessed ? ` · ${rd.score.total - rd.score.assessed} unassessed` : ''}` })).join('');
    const hist = S.cycles.filter(y => results(y).byEmp[eid]).map(y => bar(esc(y.name), results(y).byEmp[eid].score.fit, { cls: 'navy' })).join('');
    const mentoring = S.competencies.filter(k => { const L = x.levels[k.id]; return L && L.status === 'assessed' && L.actual >= 2.75; });
    shell('people', `${provisional(c)}<p class="crumb"><a href="#/section/${e.sectionId}">${esc(sectionOf(e.sectionId).en)}</a></p><h1>${esc(e.name)}</h1><p class="muted">${esc(titleOf(e.titleId).en)} · ${esc(sectionOf(e.sectionId).en)}</p>
      <div class="kpis">${kpi(pct(sc.fit), 'Overall competency fit')}${kpi(`${sc.assessed}/${sc.total}`, 'Competencies assessed')}${kpi(sc.gaps, 'Competencies with gaps')}${kpi(sc.criticalGaps, 'Critical gaps')}</div>
      <div class="actions"><a class="btn" href="#/idp/${eid}">Development plan</a></div>
      <section class="card"><h3>Required vs actual proficiency</h3><table class="t"><thead><tr><th>Competency</th><th>Required</th><th>Actual</th><th>Gap</th><th>Attainment</th><th></th></tr></thead><tbody>${rows}</tbody></table>
        <p class="muted sm">Attainment is capped at the required level, so strength in one competency cannot hide a gap in another. The uncapped actual level is kept for mentoring and succession.</p></section>
      <div class="grid2"><section class="card"><h3>By competency group</h3>${grp}</section><section class="card"><h3>Career readiness</h3>${ready}</section></div>
      <div class="grid2"><section class="card"><h3>History</h3>${hist}</section><section class="card"><h3>Can mentor others in</h3>${mentoring.length ? mentoring.map(k => pill(esc(k.en))).join(' ') : '<p class="muted">No competency at 2.75 or above yet.</p>'}</section></div>`);
  }

  function pageIDP(eid) {
    const c = cycle(), e = emp(eid);
    let p = S.idps[eid];
    const body = () => {
      if (!p) return `<p>No development plan yet.</p><button class="btn" id="gen">Generate draft from ${esc(c.name)}</button>`;
      const items = p.items.map((it, i) => {
        const k = comp(it.compId), pulses = S.pulses.filter(q => q.empId === eid && q.compId === it.compId);
        const last = pulses[pulses.length - 1], closed = last && last.v >= it.target;
        return `<section class="card idp"><div class="idp-h"><div>${prioPill(it.priority)} <b>${esc(k.en)}</b> <span class="ar sm">${k.ar}</span> <span class="muted">· ${it.stage}</span></div>
          <div class="nums"><span>Current <b>${f2(it.current)}</b></span><span>Target <b>${it.target}</b></span><span>Gap <b>${f2(it.target - it.current)}</b></span></div></div>
          ${it.actions.map((a, j) => `<label class="act"><input type="checkbox" data-i="${i}" data-j="${j}" ${a.done ? 'checked' : ''}><span class="mode m${a.mode}">${a.mode}%</span><span>${esc(a.text)}${a.clpd ? ' ' + pill('CLPD', 'clpd') : ''}<div class="muted sm">Evidence: ${esc(a.evidence)}</div></span></label>`).join('')}
          <div class="idp-f"><span>Mentor: <b>${it.mentorId ? esc(emp(it.mentorId).name) : 'none available — consider an external mentor'}</b></span><span>Due ${it.due}</span><span>Verified by direct manager</span></div>
          <div class="pulse">${last ? `Pulse check ${last.date}: demonstrated <b>${last.v}</b> ${closed ? pill('target demonstrated', 'met') : pill('not yet at target', 'conf')}` : '<span class="muted">Gap stays open until the manager confirms the target level in a pulse check or the next cycle. Completing training alone does not close it.</span>'}
            <select data-pulse="${i}"><option value="">Pulse check…</option>${c.snapshot.policy.scale.map(v => `<option>${v}</option>`).join('')}</select></div></section>`;
      }).join('');
      return `<div class="actions">${pill(p.status === 'draft' ? 'Draft — for employee and manager to review' : 'Agreed ' + p.agreedAt, p.status === 'draft' ? 'conf' : 'met')}
        ${p.status === 'draft' ? '<button class="btn" id="agree">Mark agreed by employee and manager</button>' : ''}<button class="btn ghost" id="regen">Regenerate</button><button class="btn ghost" onclick="window.print()">Print</button></div>
        ${items || '<p>No priority gaps — no remedial plan needed. Consider stretch goals for the next role.</p>'}`;
    };
    shell('people', `<p class="crumb"><a href="#/employee/${eid}">${esc(e.name)}</a></p><h1>Individual development plan</h1><p class="muted">${esc(titleOf(e.titleId).en)} · ${esc(sectionOf(e.sectionId).en)} · 70:20:10 guideline</p><div id="idpb">${body()}</div>`);
    const wire = () => {
      const gen = () => { p = S.idps[eid] = draftIDP(c, eid); save(); $('#idpb').innerHTML = body(); wire(); };
      if ($('#gen')) $('#gen').onclick = gen;
      if ($('#regen')) $('#regen').onclick = () => confirm('Replace this plan with a fresh draft?') && gen();
      if ($('#agree')) $('#agree').onclick = () => { p.status = 'agreed'; p.agreedAt = today(); save(); $('#idpb').innerHTML = body(); wire(); };
      document.querySelectorAll('[data-i]').forEach(cb => cb.onchange = () => { p.items[cb.dataset.i].actions[cb.dataset.j].done = cb.checked; save(); });
      document.querySelectorAll('[data-pulse]').forEach(sel => sel.onchange = () => { if (!sel.value) return;
        S.pulses.push({ empId: eid, compId: p.items[sel.dataset.pulse].compId, v: +sel.value, date: today() }); save(); $('#idpb').innerHTML = body(); wire(); });
    };
    wire();
  }

  function pagePeople() {
    const c = cycle(), R = c && results(c), q = (S.ui.q || '').toLowerCase();
    const list = S.employees.filter(e => !q || (e.name + sectionOf(e.sectionId).en + titleOf(e.titleId).en).toLowerCase().includes(q));
    shell('people', `<h1>People</h1><div class="actions"><input id="q" placeholder="Search name, section or title" value="${esc(S.ui.q || '')}"><button class="btn" id="add">Add employee</button></div>
      <table class="t"><thead><tr><th>Name</th><th>Job title</th><th>Section</th><th>Manager</th><th>Fit</th><th>Plan</th></tr></thead><tbody>
      ${list.map(e => { const x = R && R.byEmp[e.id]; return `<tr><td><a href="#/employee/${e.id}">${esc(e.name)}</a></td><td>${esc(titleOf(e.titleId).en)}</td><td>${esc(sectionOf(e.sectionId).en)}</td><td>${e.managerId ? esc(emp(e.managerId).name) : '—'}</td>
        <td>${x ? pct(x.score.fit) : '<span class="muted">—</span>'}</td><td>${S.idps[e.id] ? pill(S.idps[e.id].status, S.idps[e.id].status === 'draft' ? 'conf' : 'met') : ''}</td><td><button class="lnk" data-edit="${e.id}">Edit</button></td></tr>`; }).join('')}</tbody></table>`);
    $('#q').oninput = ev => { S.ui.q = ev.target.value; clearTimeout(pagePeople._t); pagePeople._t = setTimeout(() => { router(); const i = $('#q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 250); };
    const edit = id => {
      const e = id ? emp(id) : { id: 'E' + Date.now().toString(36), name: '', email: '', sectionId: S.sections[0].id, titleId: 'T1', managerId: null };
      modal(`<h2>${id ? 'Edit' : 'Add'} employee</h2><label>Name<input id="f-n" value="${esc(e.name)}"></label><label>Email<input id="f-e" value="${esc(e.email)}"></label>
        <label>Section<select id="f-s">${S.sections.map(s => `<option value="${s.id}" ${s.id === e.sectionId ? 'selected' : ''}>${esc(s.en)}</option>`).join('')}</select></label>
        <label>Job title<select id="f-t">${S.titles.map(t => `<option value="${t.id}" ${t.id === e.titleId ? 'selected' : ''}>${esc(t.en)}</option>`).join('')}</select></label>
        <label>Direct manager<select id="f-m"><option value="">—</option>${S.employees.filter(o => o.id !== e.id).map(o => `<option value="${o.id}" ${o.id === e.managerId ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select></label>
        <div class="actions"><button class="btn" id="f-ok">Save</button>${id ? '<button class="btn ghost danger" id="f-del">Remove</button>' : ''}</div>`);
      $('#f-ok').onclick = () => { Object.assign(e, { name: $('#f-n').value.trim(), email: $('#f-e').value.trim(), sectionId: $('#f-s').value, titleId: $('#f-t').value, managerId: $('#f-m').value || null });
        if (!e.name) return toast('Name is required'); if (!id) S.employees.push(e); save(); closeModal(); router(); };
      if ($('#f-del')) $('#f-del').onclick = () => { if (!confirm('Remove this employee? Past cycle results are kept.')) return; S.employees = S.employees.filter(o => o.id !== id); save(); closeModal(); router(); };
    };
    $('#add').onclick = () => edit(null);
    document.querySelectorAll('[data-edit]').forEach(b => b.onclick = () => edit(b.dataset.edit));
  }

  function pageCycles() {
    const rows = S.cycles.slice().reverse().map(c => { const R = results(c);
      return `<tr><td><a href="#/cycle/${c.id}">${esc(c.name)}</a></td><td>${c.created}</td><td>${c.deadline || '—'}</td><td>${pct(R.completion)}</td><td>${pill(c.status === 'approved' ? 'Approved' : 'Open', c.status === 'approved' ? 'met' : 'conf')}</td></tr>`; }).join('');
    shell('cycles', `<h1>Assessment cycles</h1><div class="actions"><button class="btn" id="new">New assessment cycle</button></div>
      <table class="t"><thead><tr><th>Cycle</th><th>Launched</th><th>Deadline</th><th>Completion</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table>
      <p class="muted sm">Launching a cycle freezes the job profiles and scoring policy in force that day. Later changes to profiles never rewrite past results.</p>`);
    $('#new').onclick = () => {
      modal(`<h2>New assessment cycle</h2><label>Name<input id="n-n" value="Legal Competency Assessment ${new Date().getFullYear() + 1}"></label><label>Deadline<input type="date" id="n-d"></label>
        <label>Sections</label><div class="checks">${S.sections.map(s => `<label class="chk"><input type="checkbox" value="${s.id}" ${S.employees.some(e => e.sectionId === s.id) ? '' : 'disabled'}> ${esc(s.en)} <span class="muted sm">(${S.employees.filter(e => e.sectionId === s.id).length})</span></label>`).join('')}</div>
        <p class="muted sm">Raters are assigned automatically: the direct manager, up to three peers with the closest grade, and the employee. You can change them before sending.</p>
        <div class="actions"><button class="btn" id="n-ok">Create</button></div>`);
      $('#n-ok').onclick = () => { const secs = [...document.querySelectorAll('.checks input:checked')].map(i => i.value);
        if (!secs.length) return toast('Choose at least one section');
        const c = createCycle($('#n-n').value.trim() || 'Assessment', secs, today(), $('#n-d').value); S.ui.cycleId = c.id; save(); closeModal(); location.hash = '#/cycle/' + c.id; };
    };
  }

  function pageCycle(cid) {
    const c = cycle(cid); S.ui.cycleId = c.id; const R = results(c);
    const raters = [...new Set(c.assignments.map(a => a.raterId))].map(rid => {
      const mine = c.assignments.filter(a => a.raterId === rid), done = mine.filter(a => c.responses[a.id] && c.responses[a.id].submitted).length;
      return { rid, mine, done };
    }).sort((a, b) => (a.done === a.mine.length) - (b.done === b.mine.length) || emp(a.rid).name.localeCompare(emp(b.rid).name));
    shell('cycles', `<p class="crumb"><a href="#/cycles">Assessment cycles</a></p><h1>${esc(c.name)}</h1>
      <p class="muted">Launched ${c.created}${c.deadline ? ' · deadline ' + c.deadline : ''} · ${c.sections.map(s => esc(sectionOf(s).en)).join(', ')}</p>
      <div class="kpis">${kpi(pct(R.completion), 'Completion', `${R.submitted}/${R.assignments} forms`)}${kpi(raters.filter(r => r.done < r.mine.length).length, 'Raters with outstanding forms')}${kpi(pill(c.status === 'approved' ? 'Approved ' + c.approvedAt : 'Open', c.status === 'approved' ? 'met' : 'conf'), 'Status')}</div>
      <div class="actions"><button class="btn" id="imp">Import rater responses</button><a class="btn ghost" href="#/calibration/${c.id}">Calibration review</a>
        ${c.status !== 'approved' ? '<button class="btn ghost" id="appr">Approve and publish results</button>' : ''}<button class="btn ghost" id="reminders">Copy reminder list</button></div>
      <section class="card"><h3>Raters</h3><p class="muted sm">Each rater gets one link covering everyone they assess. Their answers stay in their browser until they submit; the submission produces a response code that comes back to HR.</p>
      <table class="t"><thead><tr><th>Rater</th><th>Assessing</th><th>Progress</th><th></th></tr></thead><tbody>
      ${raters.map(r => `<tr><td>${esc(emp(r.rid).name)}<div class="muted sm">${esc(emp(r.rid).email || '')}</div></td>
        <td class="sm">${r.mine.map(a => `${esc(emp(a.employeeId).name)} <span class="muted">(${a.role})</span>`).join(', ')}</td>
        <td>${r.done}/${r.mine.length}</td><td class="nowrap"><button class="lnk" data-link="${r.rid}">Copy link</button> <button class="lnk" data-mail="${r.rid}">Email</button> <a class="lnk" href="#/rate/${c.id}/${r.rid}">Open as rater</a> <button class="lnk" data-asg="${r.rid}">Edit</button></td></tr>`).join('')}</tbody></table></section>`);
    document.querySelectorAll('[data-link]').forEach(b => b.onclick = async () => copy(await raterLink(c, b.dataset.link)));
    document.querySelectorAll('[data-mail]').forEach(b => b.onclick = async () => {
      const e = emp(b.dataset.mail), link = await raterLink(c, e.id), n = c.assignments.filter(a => a.raterId === e.id).length;
      const text = `Dear ${e.name},\n\nYou are invited to take part in ${c.name}. You have ${n} assessment${n > 1 ? 's' : ''} to complete${c.deadline ? ' by ' + c.deadline : ''}.\n\nOpen your assessments here:\n${link}\n\nYour answers are saved in your browser as you go. When you submit, send the response code back to HR using the button on the page.\n\nHuman Resources`;
      if (link.length > 1800) { copy(text); toast('Invitation copied — the link is too long for a mail link, so paste it into an email'); }
      else location.href = `mailto:${encodeURIComponent(e.email || '')}?subject=${encodeURIComponent(c.name)}&body=${encodeURIComponent(text)}`;
    });
    document.querySelectorAll('[data-asg]').forEach(b => b.onclick = () => editAssignments(c, b.dataset.asg));
    $('#imp').onclick = () => {
      modal(`<h2>Import rater responses</h2><p class="muted">Paste one or more response codes (one per line), or choose response files.</p><textarea id="codes" rows="6"></textarea><input type="file" id="files" multiple accept=".txt,.json"><div class="actions"><button class="btn" id="go">Import</button></div><div id="impres"></div>`);
      $('#go').onclick = async () => {
        const codes = $('#codes').value.split(/\s+/).filter(Boolean);
        for (const f of $('#files').files) codes.push(...(await f.text()).split(/\s+/).filter(Boolean));
        const out = [];
        for (const code of codes) { try { out.push(importResponse(c, await unpack(code))); } catch (e) { out.push('✗ Could not read a code: ' + e.message); } }
        save(); $('#impres').innerHTML = out.map(x => `<div class="li">${esc(x)}</div>`).join(''); setTimeout(router, 50);
      };
    };
    if ($('#appr')) $('#appr').onclick = () => { if (!confirm('Approve this cycle? Results become official and are shown without the provisional notice.')) return; c.status = 'approved'; c.approvedAt = today(); save(); router(); };
    $('#reminders').onclick = () => copy(raters.filter(r => r.done < r.mine.length).map(r => `${emp(r.rid).name} <${emp(r.rid).email || ''}> — ${r.mine.length - r.done} outstanding`).join('\n') || 'Nobody outstanding');
  }
  function editAssignments(c, rid) {
    const mine = c.assignments.filter(a => a.raterId === rid);
    const opts = Object.keys(c.snapshot.profiles);
    modal(`<h2>Assignments for ${esc(emp(rid).name)}</h2><p class="muted sm">Choose peers for their actual exposure to the employee's work, not just shared section.</p>
      ${mine.map(a => `<div class="li">${esc(emp(a.employeeId).name)} <span class="muted">(${a.role})</span> ${c.responses[a.id] && c.responses[a.id].submitted ? pill('submitted', 'met') : `<button class="lnk danger" data-rm="${a.id}">Remove</button>`}</div>`).join('')}
      <h3>Add as peer rater for</h3><select id="addp"><option value="">Choose employee…</option>${opts.filter(e => e !== rid && !mine.some(a => a.employeeId === e)).map(e => `<option value="${e}">${esc(emp(e).name)}</option>`).join('')}</select>
      <div class="actions"><button class="btn" id="ok">Done</button></div>`);
    document.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { c.assignments = c.assignments.filter(a => a.id !== b.dataset.rm); save(); editAssignments(c, rid); });
    $('#addp').onchange = ev => { const e = ev.target.value; if (!e) return; c.assignments.push({ id: uid('A'), employeeId: e, raterId: rid, role: 'peer', comps: Object.keys(c.snapshot.profiles[e].req) }); save(); editAssignments(c, rid); };
    $('#ok').onclick = () => { closeModal(); router(); };
  }
  function importResponse(c, r) {
    if (r.c !== c.id) return `✗ Response is for a different cycle`;
    let n = 0;
    for (const [aid, items] of Object.entries(r.x)) {
      const a = c.assignments.find(x => x.id === aid && x.raterId === r.r); if (!a) continue;
      c.responses[aid] = { submitted: true, at: r.at, items: Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { v: v[0], note: v[1] || '' }])) }; n++;
    }
    return `✓ ${emp(r.r).name}: ${n} assessment${n === 1 ? '' : 's'} imported`;
  }

  function pageCalibration(cid) {
    const c = cycle(cid), cal = E.calibration(c), R = results(c);
    const dis = [];
    Object.entries(R.byEmp).forEach(([eid, x]) => x.score.rows.forEach(r => { if (r.confidence === 'low') dis.push({ eid, r, L: x.levels[r.compId] }); }));
    shell('cycles', `<p class="crumb"><a href="#/cycle/${c.id}">${esc(c.name)}</a></p><h1>Calibration review</h1>
      <p class="muted">Run this before approving. It shows each rater's average distance from the other raters on the same people and competencies.</p>
      <div class="grid2"><section class="card"><h3>Rater pattern</h3><table class="t"><thead><tr><th>Rater</th><th>Ratings compared</th><th>Average deviation</th><th></th></tr></thead><tbody>
        ${cal.raters.slice(0, 15).map(r => `<tr><td>${esc(emp(r.raterId).name)}<div class="muted sm">${r.roles.join(', ')}</div></td><td>${r.n}</td><td class="${r.bias > 0 ? 'pos' : 'neg'}">${r.bias > 0 ? '+' : ''}${f2(r.bias)}</td><td>${r.flag ? pill(r.flag, 'conf') : ''}</td></tr>`).join('')}</tbody></table>
        <p class="muted sm">A flag needs three or more comparisons and a consistent deviation of half a level or more. Discuss it with the rater; do not adjust scores automatically.</p></section>
      <section class="card"><h3>Self-assessment gap</h3><table class="t"><thead><tr><th>Employee</th><th>Self vs others</th></tr></thead><tbody>
        ${cal.self.slice(0, 12).map(r => `<tr><td><a href="#/employee/${r.raterId}">${esc(emp(r.raterId).name)}</a></td><td class="${r.bias > 0 ? 'pos' : 'neg'}">${r.bias > 0 ? '+' : ''}${f2(r.bias)}</td></tr>`).join('')}</tbody></table>
        <p class="muted sm">Large positive gaps are a coaching conversation about self-awareness, not a scoring problem: self only carries ${c.snapshot.policy.sourceWeights.self * 100}% of the weight.</p></section></div>
      <section class="card"><h3>Ratings to verify (${dis.length})</h3><table class="t"><thead><tr><th>Employee</th><th>Competency</th><th>Ratings</th><th>Why</th></tr></thead><tbody>
        ${dis.slice(0, 40).map(d => `<tr><td><a href="#/employee/${d.eid}">${esc(emp(d.eid).name)}</a></td><td>${esc(comp(d.r.compId).en)}</td><td class="sm">${d.L.raters.map(x => x.role[0].toUpperCase() + ' ' + x.v).join(' · ')}</td><td class="sm">${esc(d.r.why.join('; '))}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">None</td></tr>'}</tbody></table></section>`);
  }

  function pageDictionary() {
    shell('dictionary', `<h1>Competency dictionary</h1><p class="muted">${S.competencies.length} competencies in ${S.groups.length} groups. IDs stay fixed across jobs, employees and cycles.</p>
      <div class="actions"><button class="btn" id="addc">Add competency</button></div>
      ${S.groups.map(g => `<section class="card"><h3>${esc(g.en)} <span class="ar">${g.ar}</span></h3>${S.competencies.filter(k => k.group === g.id).map(k => `
        <details class="comp"><summary><b>${k.id}</b> ${esc(k.en)} <span class="ar sm">${k.ar}</span><button class="lnk" data-ec="${k.id}">Edit</button></summary><p>${esc(k.def)}</p>
          <div class="levels">${[1, 2, 3].map(l => `<div><h4>Level ${l} — ${['Beginner', 'Intermediate', 'Advanced'][l - 1]}</h4><ul>${k.levels[l].map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>`).join('')}</div></details>`).join('')}</section>`).join('')}`);
    const edit = id => {
      const k = id ? comp(id) : { id: 'C' + String(S.competencies.length + 1).padStart(2, '0'), group: 'G1', en: '', ar: '', def: '', levels: { 1: [], 2: [], 3: [] } };
      modal(`<h2>${id ? 'Edit ' + k.id : 'Add competency'}</h2><label>Group<select id="c-g">${S.groups.map(g => `<option value="${g.id}" ${g.id === k.group ? 'selected' : ''}>${esc(g.en)}</option>`).join('')}</select></label>
        <label>Name (English)<input id="c-en" value="${esc(k.en)}"></label><label>Name (Arabic)<input id="c-ar" dir="rtl" value="${esc(k.ar)}"></label><label>Definition<textarea id="c-d" rows="2">${esc(k.def)}</textarea></label>
        ${[1, 2, 3].map(l => `<label>Level ${l} descriptors (one per line)<textarea id="c-l${l}" rows="3">${esc(k.levels[l].join('\n'))}</textarea></label>`).join('')}<div class="actions"><button class="btn" id="c-ok">Save</button></div>`);
      $('#c-ok').onclick = () => { Object.assign(k, { group: $('#c-g').value, en: $('#c-en').value.trim(), ar: $('#c-ar').value.trim(), def: $('#c-d').value.trim(),
        levels: Object.fromEntries([1, 2, 3].map(l => [l, $('#c-l' + l).value.split('\n').map(s => s.trim()).filter(Boolean)])) });
        if (!k.en) return toast('Name is required'); if (!id) S.competencies.push(k); save(); closeModal(); router(); };
    };
    $('#addc').onclick = () => edit(null);
    document.querySelectorAll('[data-ec]').forEach(b => b.onclick = ev => { ev.preventDefault(); edit(b.dataset.ec); });
  }

  function pageProfiles() {
    const sid = S.ui.sec || S.sections[0].id, titles = [...S.titles].sort((a, b) => a.rank - b.rank);
    const an = E.profileAnomalies(sid, S.titles, S.profiles), anKey = new Set(an.map(a => a.compId + '|' + a.to));
    shell('profiles', `<h1>Job competency matrix</h1><div class="actions"><select id="sec">${S.sections.map(s => `<option value="${s.id}" ${s.id === sid ? 'selected' : ''}>${esc(s.dept)} — ${esc(s.en)}</option>`).join('')}</select></div>
      <p class="muted sm">A profile is job title plus section: Legal Counsel Band A in Arbitration is a different profile from the same grade in Legislation. Click ★ to mark a competency critical for that job. Changes apply to future cycles only.</p>
      ${an.length ? `<div class="banner">${an.length} unusual change${an.length > 1 ? 's' : ''} between consecutive grades: ${an.slice(0, 4).map(a => `${esc(comp(a.compId).en)} ${a.msg} at ${esc(titleOf(a.to).en)}`).join('; ')}${an.length > 4 ? '…' : ''}</div>` : ''}
      <div class="scroll"><table class="t matrix"><thead><tr><th>Competency</th>${titles.map(t => `<th>${esc(t.en)}</th>`).join('')}</tr></thead><tbody>
      ${S.groups.map(g => `<tr class="grp"><td colspan="${titles.length + 1}">${esc(g.en)} <span class="ar sm">${g.ar}</span></td></tr>` + S.competencies.filter(k => k.group === g.id).map(k => `<tr><td>${esc(k.en)}</td>${titles.map(t => {
        const p = S.profiles[sid + '|' + t.id] || { req: {}, critical: [] }, v = p.req[k.id] || 0, crit = (p.critical || []).includes(k.id);
        return `<td class="${anKey.has(k.id + '|' + t.id) ? 'anom' : ''}"><select data-p="${t.id}" data-c="${k.id}" class="lv l${v}"><option value="0">—</option>${[1, 2, 3].map(l => `<option ${l === v ? 'selected' : ''}>${l}</option>`).join('')}</select>${v ? `<button class="star ${crit ? 'on' : ''}" data-s="${t.id}" data-c="${k.id}">★</button>` : ''}</td>`;
      }).join('')}</tr>`).join('')).join('')}</tbody></table></div>`);
    $('#sec').onchange = ev => { S.ui.sec = ev.target.value; save(); router(); };
    const prof = t => S.profiles[sid + '|' + t] = S.profiles[sid + '|' + t] || { req: {}, critical: [], version: 1 };
    document.querySelectorAll('[data-p]').forEach(s => s.onchange = () => { const p = prof(s.dataset.p), v = +s.value;
      if (v) p.req[s.dataset.c] = v; else { delete p.req[s.dataset.c]; p.critical = p.critical.filter(x => x !== s.dataset.c); } p.version = (p.version || 1) + 1; save(); router(); });
    document.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { const p = prof(b.dataset.s), c = b.dataset.c;
      p.critical = p.critical.includes(c) ? p.critical.filter(x => x !== c) : [...p.critical, c]; p.version = (p.version || 1) + 1; save(); router(); });
  }

  function pageLibrary() {
    const cf = S.ui.lib || S.competencies[0].id;
    const list = S.interventions.filter(i => i.compId === cf);
    shell('library', `<h1>Development intervention library</h1><p class="muted">Plans are drafted from this library by competency and proficiency step. Items tagged CLPD can point at courses on the CLPD portal.</p>
      <div class="actions"><select id="lc">${S.competencies.map(k => `<option value="${k.id}" ${k.id === cf ? 'selected' : ''}>${esc(k.en)}</option>`).join('')}</select><button class="btn" id="addi">Add intervention</button></div>
      ${[[1, 2], [2, 3]].map(([f, t]) => `<section class="card"><h3>Level ${f} → Level ${t}</h3>${list.filter(i => i.from === f && i.to === t).map(i => `<div class="act"><span class="mode m${i.mode}">${i.mode}%</span><span>${esc(i.text)}${i.clpd ? ' ' + pill('CLPD', 'clpd') : ''}<div class="muted sm">Evidence: ${esc(i.evidence)} · ${i.days} days</div></span><button class="lnk" data-ei="${i.id}">Edit</button></div>`).join('') || '<p class="muted">None yet.</p>'}</section>`).join('')}`);
    $('#lc').onchange = ev => { S.ui.lib = ev.target.value; save(); router(); };
    const edit = id => {
      const i = id ? S.interventions.find(x => x.id === id) : { id: uid('I'), compId: cf, from: 1, to: 2, mode: '70', text: '', evidence: '', days: 90, clpd: false };
      modal(`<h2>${id ? 'Edit' : 'Add'} intervention</h2><label>Step<select id="i-st"><option value="1-2" ${i.from === 1 ? 'selected' : ''}>Level 1 → 2</option><option value="2-3" ${i.from === 2 ? 'selected' : ''}>Level 2 → 3</option></select></label>
        <label>Type<select id="i-m"><option value="70" ${i.mode === '70' ? 'selected' : ''}>70% — learning through experience</option><option value="20" ${i.mode === '20' ? 'selected' : ''}>20% — learning through others</option><option value="10" ${i.mode === '10' ? 'selected' : ''}>10% — formal learning</option></select></label>
        <label>Activity<textarea id="i-t" rows="2">${esc(i.text)}</textarea></label><label>Evidence of improvement<input id="i-e" value="${esc(i.evidence)}"></label><label>Days<input type="number" id="i-d" value="${i.days}"></label>
        <label class="chk"><input type="checkbox" id="i-c" ${i.clpd ? 'checked' : ''}> CLPD course</label><div class="actions"><button class="btn" id="i-ok">Save</button>${id ? '<button class="btn ghost danger" id="i-del">Delete</button>' : ''}</div>`);
      $('#i-ok').onclick = () => { const [f, t] = $('#i-st').value.split('-').map(Number); Object.assign(i, { from: f, to: t, mode: $('#i-m').value, text: $('#i-t').value.trim(), evidence: $('#i-e').value.trim(), days: +$('#i-d').value || 90, clpd: $('#i-c').checked });
        if (!i.text) return toast('Activity is required'); if (!id) S.interventions.push(i); save(); closeModal(); router(); };
      if ($('#i-del')) $('#i-del').onclick = () => { S.interventions = S.interventions.filter(x => x.id !== id); save(); closeModal(); router(); };
    };
    $('#addi').onclick = () => edit(null);
    document.querySelectorAll('[data-ei]').forEach(b => b.onclick = () => edit(b.dataset.ei));
  }

  function pageSettings() {
    const p = S.policy;
    shell('settings', `<h1>Settings &amp; data</h1>
      <section class="card"><h3>Scoring policy</h3><p class="muted sm">Applies to cycles launched after you save. Existing cycles keep the policy frozen at launch.</p>
        <div class="form3"><label>Manager weight %<input type="number" id="w-m" value="${p.sourceWeights.manager * 100}"></label><label>Peer average weight %<input type="number" id="w-p" value="${p.sourceWeights.peer * 100}"></label><label>Self weight %<input type="number" id="w-s" value="${p.sourceWeights.self * 100}"></label></div>
        <div class="form3"><label>Minimum peers for a visible peer average<input type="number" id="mp" value="${p.minPeers}"></label>
          <label>Overall fit method<select id="fm"><option value="A" ${p.fitMethod === 'A' ? 'selected' : ''}>A — equal importance (recommended)</option><option value="B" ${p.fitMethod === 'B' ? 'selected' : ''}>B — weighted by competency group</option><option value="C" ${p.fitMethod === 'C' ? 'selected' : ''}>C — original Excel method</option></select></label>
          <label>HR email for response codes<input id="hr" value="${esc(p.hrEmail)}" placeholder="hr@legal.dubai.gov.ae"></label></div>
        <div class="form3">${S.groups.map(g => `<label>${esc(g.en)} % (method B)<input type="number" data-gw="${g.id}" value="${(p.groupWeights[g.id] || 0) * 100}"></label>`).join('')}</div>
        <label class="chk"><input type="checkbox" id="rm" ${p.requireManager ? 'checked' : ''}> A manager rating is required before a competency counts as assessed</label>
        <label class="chk"><input type="checkbox" id="sr" ${p.showReqToRaters ? 'checked' : ''}> Show the required level to raters <span class="muted sm">(off by default: seeing the target anchors ratings towards it)</span></label>
        <div class="actions"><button class="btn" id="savep">Save policy</button></div></section>
      <section class="card"><h3>Import your data</h3><p class="muted sm">CSV or Excel (.xlsx). Download a template, fill it, import. Importing replaces that list.</p>
        ${[['employees', 'Employees'], ['matrix', 'Job competency matrix'], ['dictionary', 'Competency dictionary']].map(([k, l]) => `<div class="imp"><b>${l}</b><button class="lnk" data-tpl="${k}">Template</button><input type="file" data-imp="${k}" accept=".csv,.xlsx,.xls,.xlsm"></div>`).join('')}</section>
      <section class="card"><h3>Backup</h3><p class="muted sm">Everything is stored in this browser only. Export a backup regularly and before clearing your browser.</p>
        <div class="actions"><button class="btn" id="exp">Export backup</button><label class="btn ghost">Restore backup<input type="file" id="rest" accept=".json" hidden></label><button class="btn ghost danger" id="clear">Start empty</button><button class="btn ghost" id="reset">Reload demo data</button></div></section>`);
    $('#savep').onclick = () => {
      const w = { manager: +$('#w-m').value / 100, peer: +$('#w-p').value / 100, self: +$('#w-s').value / 100 };
      if (Math.abs(w.manager + w.peer + w.self - 1) > 0.001) return toast('Rater weights must add up to 100%');
      const gw = {}; document.querySelectorAll('[data-gw]').forEach(i => gw[i.dataset.gw] = +i.value / 100);
      if (Math.abs(Object.values(gw).reduce((a, b) => a + b, 0) - 1) > 0.001) return toast('Group weights must add up to 100%');
      Object.assign(p, { sourceWeights: w, groupWeights: gw, minPeers: +$('#mp').value || 0, fitMethod: $('#fm').value, hrEmail: $('#hr').value.trim(), requireManager: $('#rm').checked, showReqToRaters: $('#sr').checked });
      save(); toast('Policy saved');
    };
    $('#exp').onclick = () => download(`competency-backup-${today()}.json`, JSON.stringify(S), 'application/json');
    $('#rest').onchange = async ev => { try { const x = JSON.parse(await ev.target.files[0].text()); if (!x.competencies) throw 0; S = x; save(); toast('Backup restored'); router(); } catch (e) { toast('That file is not a valid backup'); } };
    $('#reset').onclick = () => confirm('Replace everything in this browser with the demo data?') && (seedState(), router());
    $('#clear').onclick = () => { if (!confirm('Remove demo employees, cycles and plans? The dictionary, job matrix and library are kept.')) return;
      Object.assign(S, { employees: [], cycles: [], idps: {}, pulses: [], demo: false }); S.ui = {}; save(); router(); };
    document.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => download(b.dataset.tpl + '-template.csv', TEMPLATES[b.dataset.tpl](), 'text/csv'));
    document.querySelectorAll('[data-imp]').forEach(i => i.onchange = async () => { try { const rows = await readSheet(i.files[0]); const msg = IMPORTERS[i.dataset.imp](rows); S.demo = false; save(); toast(msg); } catch (e) { toast('Import failed: ' + e.message); } });
  }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); }
  const csv = rows => rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const TEMPLATES = {
    employees: () => csv([['employee_id', 'name', 'email', 'section', 'job_title', 'manager_id'], ...S.employees.slice(0, 3).map(e => [e.id, e.name, e.email, sectionOf(e.sectionId).en, titleOf(e.titleId).en, e.managerId || ''])]),
    matrix: () => csv([['section', 'job_title', 'competency_id', 'required_level', 'critical'], ...Object.entries(S.profiles).slice(0, 2).flatMap(([k, p]) => { const [s, t] = k.split('|'); return Object.entries(p.req).map(([c, v]) => [sectionOf(s).en, titleOf(t).en, c, v, p.critical.includes(c) ? 'yes' : '']); })]),
    dictionary: () => csv([['competency_id', 'group', 'name_en', 'name_ar', 'definition', 'level1', 'level2', 'level3'], ...S.competencies.slice(0, 2).map(k => [k.id, S.groups.find(g => g.id === k.group).en, k.en, k.ar, k.def, k.levels[1].join('; '), k.levels[2].join('; '), k.levels[3].join('; ')])]),
  };
  async function readSheet(file) {
    if (!window.XLSX) await new Promise((ok, no) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js'; s.onload = ok; s.onerror = () => no(new Error('could not load the Excel reader')); document.head.appendChild(s); });
    const wb = XLSX.read(await file.arrayBuffer(), { type: 'array' });
    return XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' }).map(r => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.trim().toLowerCase(), String(v).trim()])));
  }
  const findOrAdd = (list, name, mk) => { let x = list.find(i => i.en.toLowerCase() === name.toLowerCase()); if (!x) { x = mk(); list.push(x); } return x; };
  const IMPORTERS = {
    employees(rows) {
      S.employees = rows.filter(r => r.name).map((r, i) => ({ id: r.employee_id || 'E' + (i + 1), name: r.name, email: r.email,
        sectionId: findOrAdd(S.sections, r.section || 'Unassigned', () => ({ id: uid('S'), en: r.section || 'Unassigned', dept: '', focus: [] })).id,
        titleId: findOrAdd(S.titles, r.job_title || 'Unassigned', () => ({ id: uid('T'), en: r.job_title || 'Unassigned', rank: S.titles.length + 1 })).id, managerId: r.manager_id || null }));
      return `${S.employees.length} employees imported`;
    },
    matrix(rows) {
      const P = {};
      rows.filter(r => r.competency_id && +r.required_level).forEach(r => {
        const s = findOrAdd(S.sections, r.section, () => ({ id: uid('S'), en: r.section, dept: '', focus: [] })), t = findOrAdd(S.titles, r.job_title, () => ({ id: uid('T'), en: r.job_title, rank: S.titles.length + 1 }));
        const p = P[s.id + '|' + t.id] = P[s.id + '|' + t.id] || { req: {}, critical: [], version: 1 };
        p.req[r.competency_id] = Math.min(3, Math.max(1, Math.round(+r.required_level))); if (/^(y|yes|1|true|x)$/i.test(r.critical)) p.critical.push(r.competency_id);
      });
      S.profiles = P; return `${Object.keys(P).length} job profiles imported`;
    },
    dictionary(rows) {
      S.competencies = rows.filter(r => r.competency_id).map(r => ({ id: r.competency_id, en: r.name_en, ar: r.name_ar, def: r.definition,
        group: findOrAdd(S.groups, r.group || 'General', () => ({ id: uid('G'), en: r.group || 'General', ar: '' })).id,
        levels: { 1: r.level1.split(/;|\n/).map(s => s.trim()).filter(Boolean), 2: r.level2.split(/;|\n/).map(s => s.trim()).filter(Boolean), 3: r.level3.split(/;|\n/).map(s => s.trim()).filter(Boolean) } }));
      return `${S.competencies.length} competencies imported`;
    },
  };

  /* ───────────── rater portal (works from a link, no account) ───────────── */
  function raterUI(P, onSubmit, store) {
    const st = store.get() || { cur: null, idx: 0, x: {} };
    const persist = () => store.set(st);
    const LV = ['Beginner', 'Intermediate', 'Advanced'];
    st.n = st.n || {};
    const has = (a, k) => st.x[a] && Object.prototype.hasOwnProperty.call(st.x[a], k);
    const answered = it => it.comps.filter(([k]) => has(it.a, k)).length;
    const roleLabel = r => ({ manager: 'Manager assessment', peer: 'Peer assessment', self: 'Self-assessment' }[r]);
    function landing() {
      const sub = it => st.sub && st.sub[it.a];
      const pend = P.i.filter(it => !sub(it)).length;
      $('#app').innerHTML = `<div class="rater"><header class="rtop"><b>Legal Affairs Department</b><span>Competency Assessment System</span></header><div class="rbody">
        <h1>My assessments</h1><p class="muted">${esc(P.c.name)}${P.c.deadline ? ' · due ' + P.c.deadline : ''} · ${esc(P.r.name)}</p>
        <div class="kpis">${kpi(P.i.length, 'Assigned')}${kpi(pend, 'Pending')}${kpi(P.i.length - pend, 'Completed')}</div>
        ${P.i.map((it, n) => { const a = answered(it), d = sub(it); return `<div class="rcard"><div><b>${it.role === 'self' ? 'My self-assessment' : esc(it.e)}</b><div class="muted sm">${esc(it.t)} · ${roleLabel(it.role)} · ${a}/${it.comps.length}</div></div>
          ${d ? pill('Submitted', 'met') : `<button class="btn" data-open="${n}">${a ? 'Continue' : 'Start'} assessment</button>`}</div>`; }).join('')}
        <section class="card"><h3>About this assessment</h3><p class="sm">Rate what you have actually seen. If you have not observed a competency, choose <b>Not observed</b> — it will not count against anyone. Other raters cannot see your answers. Your progress is saved on this device.</p></section>
        ${st.code ? `<section class="card"><h3>Your response code</h3><p class="sm">Send this to HR to complete your submission.</p><textarea readonly rows="4" id="rc">${st.code}</textarea>
          <div class="actions"><button class="btn" id="cp">Copy code</button>${P.hr ? `<a class="btn ghost" href="mailto:${esc(P.hr)}?subject=${encodeURIComponent('Assessment responses — ' + P.r.name)}&body=${encodeURIComponent(st.code)}">Email to HR</a>` : ''}<button class="btn ghost" id="dl">Download file</button></div></section>` : ''}
      </div></div>`;
      document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { st.cur = +b.dataset.open; st.idx = 0; persist(); assess(); });
      if ($('#cp')) { $('#cp').onclick = () => copy(st.code); $('#dl').onclick = () => download(`responses-${P.r.name.replace(/\W+/g, '-')}.txt`, st.code, 'text/plain'); }
    }
    function assess() {
      const it = P.i[st.cur], [k, req] = it.comps[st.idx], C = P.k[k];
      st.x[it.a] = st.x[it.a] || {}; st.n[it.a] = st.n[it.a] || {};
      const ans = [has(it.a, k) ? st.x[it.a][k] : undefined, st.n[it.a][k] || ''];
      const g = P.g[C[6]] || ['', ''];
      $('#app').innerHTML = `<div class="rater"><header class="rtop"><button class="lnk light" id="back">← My assessments</button><span>${roleLabel(it.role).toUpperCase()}</span></header><div class="rbody">
        <h2>${it.role === 'self' ? 'My self-assessment' : esc(it.e)}</h2><p class="muted">${esc(it.t)} | ${esc(it.s)}</p>
        <div class="prog"><span>Competency ${st.idx + 1} of ${it.comps.length}</span><div class="bt"><div class="bf navy" style="width:${(st.idx + 1) / it.comps.length * 100}%"></div></div></div>
        <div class="muted sm">${esc(g[0])} · <span class="ar">${g[1]}</span></div><h1 class="cname">${esc(C[0])} <span class="ar">${C[1]}</span></h1><p>${esc(C[2])}${req ? ` <span class="pill">Required for this job: Level ${req}</span>` : ''}</p>
        <div class="levels">${[3, 4, 5].map((ix, l) => `<div><h4>Level ${l + 1} — ${LV[l]}</h4><ul>${C[ix].map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>`).join('')}</div>
        <h3>Select ${it.role === 'self' ? 'your' : 'the employee\'s'} demonstrated proficiency</h3>
        <div class="scale">${P.scale.map(v => `<button class="sv ${ans[0] === v ? 'on' : ''}" data-v="${v}">${v}</button>`).join('')}<button class="sv no ${ans[0] === null ? 'on' : ''}" data-v="null">Not observed</button></div>
        <p class="muted sm">Half points sit between levels: 1.5 means fully Level 1 and partly Level 2.</p>
        <label>Supporting evidence / comments<textarea id="note" rows="3" placeholder="A specific example you have seen">${esc(ans[1] || '')}</textarea></label>
        <div class="actions spread"><button class="btn ghost" id="prev" ${st.idx ? '' : 'disabled'}>Previous</button>
          ${st.idx < it.comps.length - 1 ? '<button class="btn" id="next">Next</button>' : `<button class="btn" id="submit">Submit ${it.role === 'self' ? 'self-assessment' : 'assessment'}</button>`}</div></div></div>`;
      const setNote = () => { st.n[it.a][k] = $('#note').value; persist(); };
      document.querySelectorAll('.sv').forEach(b => b.onclick = () => { st.x[it.a][k] = b.dataset.v === 'null' ? null : +b.dataset.v; persist(); document.querySelectorAll('.sv').forEach(x => x.classList.toggle('on', x === b)); });
      $('#note').oninput = setNote;
      $('#back').onclick = () => { setNote(); landing(); };
      $('#prev').onclick = () => { setNote(); st.idx--; persist(); assess(); };
      if ($('#next')) $('#next').onclick = () => { setNote(); if (!has(it.a, k)) return toast('Choose a rating or Not observed'); st.idx++; persist(); assess(); };
      if ($('#submit')) $('#submit').onclick = async () => {
        setNote();
        const missing = it.comps.findIndex(([kk]) => !has(it.a, kk));
        if (missing >= 0) { st.idx = missing; persist(); assess(); return toast('Some competencies are still unrated'); }
        st.sub = st.sub || {}; st.sub[it.a] = true;
        const x = {}; P.i.filter(i2 => st.sub[i2.a]).forEach(i2 => { x[i2.a] = {}; i2.comps.forEach(([kk]) => x[i2.a][kk] = [st.x[i2.a][kk], (st.n[i2.a] || {})[kk] || '']); });
        st.code = await onSubmit({ v: 1, c: P.c.id, r: P.r.id, at: today(), x }); persist(); landing(); toast('Submitted');
      };
    }
    landing();
  }
  async function routeRaterLink(code) {
    let P; try { P = await unpack(code); } catch (e) { $('#app').innerHTML = '<div class="rater"><div class="rbody"><h1>Link not recognised</h1><p>Please open the full link from your invitation email.</p></div></div>'; return; }
    const key = 'lcad.rater.' + P.c.id + '.' + P.r.id;
    raterUI(P, async resp => await pack(resp), { get: () => { try { return JSON.parse(localStorage.getItem(key)); } catch (e) { return null; } }, set: v => localStorage.setItem(key, JSON.stringify(v)) });
  }
  function routeRaterInternal(cid, rid) {
    const c = cycle(cid), P = raterPacket(c, rid), mem = {};
    P.i.forEach(it => { const r = c.responses[it.a]; if (r && r.submitted) { mem.sub = mem.sub || {}; mem.sub[it.a] = true; (mem.x = mem.x || {})[it.a] = Object.fromEntries(Object.entries(r.items).map(([k, v]) => [k, v.v])); (mem.n = mem.n || {})[it.a] = Object.fromEntries(Object.entries(r.items).map(([k, v]) => [k, v.note])); } });
    const key = 'lcad.internal.' + cid + '.' + rid;
    raterUI(P, async resp => { importResponse(c, resp); save(); return ''; }, {
      get: () => { try { return JSON.parse(localStorage.getItem(key)) || { cur: null, idx: 0, x: mem.x || {}, n: mem.n || {}, sub: mem.sub }; } catch (e) { return null; } },
      set: v => localStorage.setItem(key, JSON.stringify(v)) });
    const bar = document.createElement('div'); bar.className = 'hrbar'; bar.innerHTML = `HR preview: you are acting as ${esc(emp(rid).name)}. Submissions save straight to the cycle. <a href="#/cycle/${cid}">Back to cycle</a>`; document.body.prepend(bar);
  }

  /* ───────────── router ───────────── */
  function router() {
    document.querySelectorAll('.hrbar').forEach(x => x.remove());
    const h = location.hash.replace(/^#\/?/, ''), [r, a, b] = h.split('/');
    window.scrollTo(0, 0);
    if (r === 'r') return routeRaterLink(h.slice(2));
    if (!S) { if (!load()) seedState(); }
    if (r === 'rate') return routeRaterInternal(a, b);
    if (r === 'sections') return pageSections();
    if (r === 'section') return pageSection(a);
    if (r === 'employee') return pageEmployee(a);
    if (r === 'idp') return pageIDP(a);
    if (r === 'people') return pagePeople();
    if (r === 'cycles') return pageCycles();
    if (r === 'cycle') return pageCycle(a);
    if (r === 'calibration') return pageCalibration(a);
    if (r === 'dictionary') return pageDictionary();
    if (r === 'profiles') return pageProfiles();
    if (r === 'library') return pageLibrary();
    if (r === 'settings') return pageSettings();
    return pageOverview();
  }
  window.addEventListener('hashchange', router);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  router();
})();
