/* Legal Competency Assessment & Development System — single-page app.
 * Data lives in this browser only (localStorage). Raters work through secure
 * links that carry their assignment; their answers come back as a response
 * code that HR imports. No assessment data ever touches a server. */
(function () {
  'use strict';
  const E = window.ENGINE, KEY = 'lcad.v1';
  const $ = s => document.querySelector(s);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const GOV = `<div class="gov"><img class="dg" src="https://legal.dubai.gov.ae/assets/govlogo/gov_new.svg" alt="Government of Dubai"><img class="lad" src="https://legal.dubai.gov.ae/assets/govlogo/ladlogo.svg" alt="The Government of Dubai Legal Affairs Department"></div>`, FOOT = `<footer class="foot">© 2026 The Government of Dubai Legal Affairs Department · 800 523 · legal.dubai.gov.ae</footer>`;
  const pct = x => x == null || isNaN(x) ? '—' : (x * 100).toFixed(1) + '%';
  const f2 = x => x == null ? '—' : Number(x).toFixed(2);
  const clone = o => JSON.parse(JSON.stringify(o));
  const uid = p => p + Math.random().toString(36).slice(2, 9);
  const today = () => new Date().toISOString().slice(0, 10);

  /* ───────────── state, API and sync ─────────────
   * HR works on an in-memory copy of the server state. save() works out what changed since the
   * last successful sync and sends only those changes; the server validates every one. */
  let S, ver = 0, ME = null, synced = {};
  const API = (window.LCAD_API || '').replace(/\/$/, '');
  const tokenStore = { get: () => { try { return localStorage.getItem('lcad.token'); } catch (e) { return null; } }, set: t => { try { t ? localStorage.setItem('lcad.token', t) : localStorage.removeItem('lcad.token'); } catch (e) {} } };
  async function api(method, path, body) {
    const t = tokenStore.get();
    if (window.LCAD_DEMO) {
      try { return await window.LCAD_DEMO.request(method, path, body); }
      catch (e) { if (e.status === 401 && !path.startsWith('/api/auth') && !path.startsWith('/api/rate')) { tokenStore.set(null); ME = null; location.hash = '#/login'; } throw e; }
    }
    let r;
    try { r = await fetch(API + path, { method, headers: { 'content-type': 'application/json', ...(t ? { authorization: 'Bearer ' + t } : {}) }, body: body ? JSON.stringify(body) : undefined }); }
    catch (e) { throw new Error('Cannot reach the server. Check your connection and try again.'); }
    const j = await r.json().catch(() => ({}));
    if (r.status === 401 && !path.startsWith('/api/auth') && !path.startsWith('/api/rate')) { tokenStore.set(null); ME = null; location.hash = '#/login'; throw new Error(j.error || 'Please sign in'); }
    if (!r.ok) throw new Error(j.error || 'Request failed (' + r.status + ')');
    return j;
  }
  const COLL = { competencies: 'id', sections: 'id', titles: 'id', employees: 'id', interventions: 'id', courses: 'id' };
  function snapshotOf(st) {
    const o = {};
    for (const [c, k] of Object.entries(COLL)) o[c] = Object.fromEntries((st[c] || []).map(x => [x[k], JSON.stringify(x)]));
    o.profiles = Object.fromEntries(Object.entries(st.profiles || {}).map(([k, v]) => [k, JSON.stringify(v)]));
    o.idps = Object.fromEntries(Object.entries(st.idps || {}).map(([k, v]) => [k, JSON.stringify(v)]));
    o.policy = JSON.stringify(st.policy); o.groups = JSON.stringify(st.groups);
    return o;
  }
  async function loadState() { S = await api('GET', '/api/state'); S.ui = S.ui || {}; try { Object.assign(S.ui, JSON.parse(localStorage.getItem('lcad.ui') || '{}')); } catch (e) {} synced = snapshotOf(S); ver++; }
  let syncTimer = null, syncing = Promise.resolve();
  function save() {
    ver++;
    try { localStorage.setItem('lcad.ui', JSON.stringify(S.ui || {})); } catch (e) {}
    clearTimeout(syncTimer); syncTimer = setTimeout(() => { syncing = syncing.then(sync); }, 250);
  }
  const flush = async () => { clearTimeout(syncTimer); syncing = syncing.then(sync); await syncing; };
  async function sync() {
    const now = snapshotOf(S), ops = [];
    for (const c of [...Object.keys(COLL), 'profiles', 'idps']) {
      for (const [id, js] of Object.entries(now[c])) if (synced[c][id] !== js) ops.push({ collection: c, id, value: JSON.parse(js) });
      for (const id of Object.keys(synced[c])) if (!(id in now[c])) ops.push({ collection: c, id, delete: true });
    }
    if (now.groups !== synced.groups) ops.push({ collection: 'groups', value: S.groups });
    if (now.policy !== synced.policy) ops.push({ collection: 'policy', value: S.policy });
    if (!ops.length) return;
    // groups and titles/sections first so references resolve; deletes last
    const order = ['groups', 'policy', 'sections', 'titles', 'competencies', 'profiles', 'employees', 'interventions', 'courses', 'idps'];
    ops.sort((a, b) => (!!a.delete - !!b.delete) || order.indexOf(a.collection) - order.indexOf(b.collection));
    setSaving(true);
    try { await api('POST', '/api/sync', { ops }); synced = now; setSaving(false); }
    catch (e) { setSaving(false, e.message); toast('Not saved: ' + e.message); await loadState(); router(); }
  }
  function setSaving(on, err) { const el = $('#savestate'); if (el) el.textContent = err ? 'Not saved' : on ? 'Saving…' : 'All changes saved'; }
  async function reload() { await loadState(); router(); }

  /* ───────────── lookups ───────────── */
  const comp = id => S.competencies.find(c => c.id === id) || { id, en: id, ar: '', levels: { 1: [], 2: [], 3: [] } };
  const titleOf = id => S.titles.find(t => t.id === id) || { en: '—', rank: 0 };
  const sectionOf = id => S.sections.find(s => s.id === id) || { en: '—', dept: '' };
  const emp = id => S.employees.find(e => e.id === id) || { name: '(removed)', id };
  const groupOf = () => Object.fromEntries(S.competencies.map(c => [c.id, c.group]));
  const cycle = id => S.cycles.find(c => c.id === (id || S.ui.cycleId)) || S.cycles[S.cycles.length - 1];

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

  /* ───────────── rater links (issued by the server) ───────────── */
  async function raterLink(c, raterId, renew) { return (await api('POST', `/api/cycles/${c.id}/link`, { raterId, renew: !!renew })).url; }

  /* ───────────── UI shell ───────────── */
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('on'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 3200); }
  function modal(html) { $('#modal-body').innerHTML = html; $('#modal').classList.add('on'); }
  function closeModal() { $('#modal').classList.remove('on'); }
  window.closeModal = closeModal;
  async function copy(text) { try { await navigator.clipboard.writeText(text); toast('Copied'); } catch (e) { prompt('Copy this:', text); } }

  const NAV = [
    ['', 'Overview'], ['intel', 'Intelligence'], ['sections', 'Sections'], ['people', 'People'], ['cycles', 'Assessment cycles'],
    ['dictionary', 'Competency dictionary'], ['profiles', 'Job profiles'], ['library', 'Development library'], ['finder', 'Skills finder'], ['admin', 'Accounts & audit'], ['settings', 'Settings & data'],
  ];
  function shell(route, body) {
    const c = cycle();
    $('#app').innerHTML = `${GOV}
      <header class="top"><div class="brand"><b>Legal Competency Assessment &amp; Development</b><span class="ar">نظام تقييم وتطوير الكفاءات القانونية</span></div>
        <div class="top-r"><span class="muted sm" id="savestate">All changes saved</span>${S.cycles.length ? `<label class="muted">Cycle</label><select id="cyc">${S.cycles.map(x => `<option value="${x.id}" ${c && x.id === c.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : ''}<span class="muted">${esc(ME.name || ME.email)}</span><button class="lnk light" data-signout>Sign out</button></div></header>
      <div class="wrap"><nav class="side">${NAV.map(([r, l]) => `<a href="#/${r}" class="${route === r ? 'on' : ''}">${l}</a>`).join('')}
        ${window.LCAD_DEMO ? '<div class="demo"><b>Demonstration.</b> Illustrative data, stored on this device only. <button class="lnk" data-signout>Switch view</button></div>' : S.demo ? '<div class="demo">Illustrative demo data. Clear it and load your own under Settings &amp; data.</div>' : ''}</nav>
        <main>${body}</main></div>${FOOT}`;
    const sel = $('#cyc'); if (sel) sel.onchange = () => { S.ui.cycleId = sel.value; save(); router(); };
  }
  const kpi = (v, l, sub) => `<div class="kpi"><div class="v">${v}</div><div class="l">${l}</div>${sub ? `<div class="s">${sub}</div>` : ''}</div>`;
  const bar = (label, v, opts = {}) => `<div class="bar"><div class="bl">${label}</div><div class="bt"><div class="bf ${opts.cls || tone(v)}" style="width:${Math.max(0, Math.min(1, v || 0)) * 100}%"></div>${opts.mark != null ? `<div class="bm" style="left:${opts.mark * 100}%"></div>` : ''}</div><div class="bv">${opts.text || pct(v)}</div></div>`;
  const tone = v => v == null ? 'na' : v >= 0.999 ? 'met' : v >= 0.8 ? 'ok' : v >= 0.7 ? 'warn' : 'bad';
  const provisional = c => c.status !== 'approved' ? `<div class="banner">Provisional results — <b>${esc(c.name)}</b> has not been approved. Review calibration before approving.</div>` : '';
  const pill = (t, cls) => `<span class="pill ${cls || ''}">${t}</span>`;
  const prioPill = p => p ? pill('P' + p, 'p' + p) : '';

  /* ───────────── skills map: the ideal profile for the job (gold) against demonstrated levels (ink) ───────────── */
  function skillMap(rows) {
    const n = rows.length; if (n < 3) return '';
    const W = 640, H = 560, cx = W / 2, cy = H / 2 + 6, R = 190;
    const pt = (i, v) => { const a = -Math.PI / 2 + (2 * Math.PI * i) / n, r = R * Math.max(0, Math.min(3, v)) / 3; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; };
    const poly = vals => vals.map((v, i) => pt(i, v).map(x => x.toFixed(1)).join(',')).join(' ');
    const rings = [1, 2, 3].map(l => `<polygon points="${poly(rows.map(() => l))}" fill="none" stroke="#E8E8E8"/><text x="${cx + 4}" y="${cy - R * l / 3 + 12}" font-size="10" fill="#999">L${l}</text>`).join('');
    const spokes = rows.map((_, i) => { const [x, y] = pt(i, 3); return `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="#E8E8E8"/>`; }).join('');
    const ideal = `<polygon points="${poly(rows.map(r => r.req))}" fill="rgba(156,119,31,.14)" stroke="#9C771F" stroke-width="2" stroke-dasharray="6 4"/>`;
    const act = `<polygon points="${poly(rows.map(r => r.status === 'assessed' ? r.actual : 0))}" fill="rgba(26,23,28,.10)" stroke="#1A171C" stroke-width="2"/>`;
    const dots = rows.map((r, i) => { if (r.status !== 'assessed') return ''; const [x, y] = pt(i, r.actual); const gap = r.shortage > 0;
      return `<circle cx="${x}" cy="${y}" r="${gap ? 5 : 4}" fill="${gap ? (r.critical ? '#DC3131' : '#F58C1F') : '#1A171C'}"><title>${esc(r.en)}: ${f2(r.actual)} of ${r.req}</title></circle>`; }).join('');
    const labels = rows.map((r, i) => { const [x, y] = pt(i, 3.55), anchor = Math.abs(x - cx) < 20 ? 'middle' : x > cx ? 'start' : 'end';
      const name = r.en.length > 22 ? r.en.slice(0, 21) + '…' : r.en, gap = r.status === 'assessed' && r.shortage > 0;
      return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="11.5" font-weight="${r.critical ? 700 : 400}" fill="${r.status !== 'assessed' ? '#999' : gap ? '#70550F' : '#1A171C'}">${esc(name)}${r.status !== 'assessed' ? ' ?' : ''}</text>`; }).join('');
    return `<svg class="skillmap" viewBox="0 0 ${W} ${H}" role="img" aria-label="Skills map">${rings}${spokes}${ideal}${act}${dots}${labels}</svg>
      <div class="legend"><span class="lg ideal"></span>Ideal profile for the job <span class="lg actual"></span>Demonstrated level <span class="dot crit"></span>Critical gap <span class="dot gap"></span>Gap · bold = critical competency · ? = not yet assessed</div>`;
  }
  function courseList(items) {
    const withC = items.filter(r => r.courses && r.courses.length);
    if (!withC.length) return '<p class="muted">No gaps that need a course. Consider stretch goals for the next role.</p>';
    return withC.map(r => `<div class="rec"><div class="rec-h">${prioPill(r.priority)} <b>${esc(r.en)}</b> <span class="muted sm">${f2(r.actual)} → ${r.req}</span></div>
      ${r.courses.map(c => `<a class="course" href="${esc(c.url || '#')}" target="_blank" rel="noopener"><span class="prov ${c.provider === 'CLPD' ? 'clpd' : c.provider.startsWith('LinkedIn') ? 'li' : ''}">${esc(c.provider)}</span><span>${esc(c.title)}<span class="muted sm"> · ${esc(c.duration || '')}</span></span></a>`).join('')}</div>`).join('');
  }
  function recommendLocal(compId, actual, req) {
    const step = Math.min(3, Math.max(1, Math.floor((actual || 0) + 1e-9) + 1));
    return (S.courses || []).filter(c => (c.compIds || []).includes(compId) && c.to >= Math.min(req, step) && c.from <= step)
      .sort((a, b) => (b.provider === 'CLPD') - (a.provider === 'CLPD') || Math.abs(a.to - req) - Math.abs(b.to - req)).slice(0, 4);
  }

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
      ${askBox()}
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
    wireAsk();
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
      <div class="grid2 map2"><section class="card"><h3>Skills map</h3>${skillMap(sc.rows.map(r => ({ ...r, en: comp(r.compId).en })))}</section>
        <section class="card"><h3>Recommended courses</h3>${courseList(sc.rows.filter(r => r.shortage > 0).sort((a, b) => a.priority - b.priority || b.shortage - a.shortage).slice(0, 6).map(r => ({ ...r, en: comp(r.compId).en, courses: recommendLocal(r.compId, r.actual, r.req) })))}</section></div>
      <section class="card"><h3>Required vs actual proficiency</h3><table class="t"><thead><tr><th>Competency</th><th>Required</th><th>Actual</th><th>Gap</th><th>Attainment</th><th></th></tr></thead><tbody>${rows}</tbody></table>
        <p class="muted sm">Attainment is capped at the required level, so strength in one competency cannot hide a gap in another. The uncapped actual level is kept for mentoring and succession.</p></section>
      <div class="grid2"><section class="card"><h3>By competency group</h3>${grp}</section><section class="card"><h3>Career readiness</h3>${ready}</section></div>
      <div class="grid2"><section class="card"><h3>History</h3>${hist}</section><section class="card"><h3>Can mentor others in</h3>${mentoring.length ? mentoring.map(k => pill(esc(k.en))).join(' ') : '<p class="muted">No competency at 2.75 or above yet.</p>'}</section></div>
      ${AI_ON ? '<section class="card"><h3>What the comments say</h3><div id="syn"><button class="btn ghost" id="syng">Summarise the feedback</button></div></section>' : ''}`);
    if ($('#syng')) $('#syng').onclick = () => synthesis(eid, $('#syn'));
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
        ${p.status === 'draft' ? '<button class="btn" id="agree">Mark agreed by employee and manager</button>' : ''}<button class="btn ghost" id="regen">Regenerate</button><button class="btn ghost" data-print>Print</button></div>
        ${items || '<p>No priority gaps — no remedial plan needed. Consider stretch goals for the next role.</p>'}`;
    };
    shell('people', `<p class="crumb"><a href="#/employee/${eid}">${esc(e.name)}</a></p><h1>Individual development plan</h1><p class="muted">${esc(titleOf(e.titleId).en)} · ${esc(sectionOf(e.sectionId).en)} · 70:20:10 guideline</p><div id="idpb">${body()}</div>`);
    const wire = () => {
      const gen = () => { p = S.idps[eid] = draftIDP(c, eid); save(); $('#idpb').innerHTML = body(); wire(); };
      if ($('#gen')) $('#gen').onclick = gen;
      if ($('#regen')) $('#regen').onclick = () => confirm('Replace this plan with a fresh draft?') && gen();
      if ($('#agree')) $('#agree').onclick = () => { p.status = 'agreed'; p.agreedAt = today(); p.agreedByEmployee = p.agreedByManager = true; save(); $('#idpb').innerHTML = body(); wire(); };
      document.querySelectorAll('[data-i]').forEach(cb => cb.onchange = () => { p.items[cb.dataset.i].actions[cb.dataset.j].done = cb.checked; save(); });
      document.querySelectorAll('[data-pulse]').forEach(sel => sel.onchange = () => { if (!sel.value) return;
        api('POST', '/api/pulses', { employeeId: eid, compId: p.items[sel.dataset.pulse].compId, v: +sel.value }).then(async () => { await loadState(); p = S.idps[eid]; $('#idpb').innerHTML = body(); wire(); toast('Check recorded'); }).catch(e => toast(e.message)); });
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
        <p class="muted sm">Raters are assigned automatically: the direct manager, up to three peers with the closest grade, and the employee. You can change them before sending invitations. Save any edits to job profiles first: the cycle freezes them as they are now.</p>
        <div class="actions"><button class="btn" id="n-ok">Create</button></div>`);
      $('#n-ok').onclick = async () => { const secs = [...document.querySelectorAll('.checks input:checked')].map(i => i.value);
        if (!secs.length) return toast('Choose at least one section');
        try { await flush(); const r = await api('POST', '/api/cycles', { name: $('#n-n').value.trim() || 'Assessment', sections: secs, deadline: $('#n-d').value || null });
          await loadState(); S.ui.cycleId = r.id; save(); closeModal(); location.hash = '#/cycle/' + r.id; } catch (e) { toast(e.message); } };
    };
  }

  function pageCycle(cid) {
    const c = cycle(cid); S.ui.cycleId = c.id; const R = results(c);
    const raters = [...new Set(c.assignments.map(a => a.raterId))].map(rid => {
      const mine = c.assignments.filter(a => a.raterId === rid), done = mine.filter(a => c.responses[a.id] && c.responses[a.id].submitted).length;
      const started = mine.filter(a => c.responses[a.id] && !c.responses[a.id].submitted).length;
      return { rid, mine, done, started };
    }).sort((a, b) => (a.done === a.mine.length) - (b.done === b.mine.length) || emp(a.rid).name.localeCompare(emp(b.rid).name));
    const open = c.status !== 'approved', outstanding = raters.filter(r => r.done < r.mine.length);
    shell('cycles', `<p class="crumb"><a href="#/cycles">Assessment cycles</a></p><h1>${esc(c.name)}</h1>
      <p class="muted">Launched ${c.created}${c.deadline ? ' · deadline ' + c.deadline : ''} · ${c.sections.map(s => esc(sectionOf(s).en)).join(', ')}</p>
      <div class="kpis">${kpi(pct(R.completion), 'Completion', `${R.submitted}/${R.assignments} forms`)}${kpi(outstanding.length, 'Raters with outstanding forms')}${kpi(pill(c.status === 'approved' ? 'Approved ' + (c.approvedAt || '') : 'Open', c.status === 'approved' ? 'met' : 'conf'), 'Status')}</div>
      <div class="actions">${open ? `<button class="btn" id="inv">Send invitations</button><button class="btn ghost" id="rem" ${outstanding.length ? '' : 'disabled'}>Send reminders (${outstanding.length})</button>` : ''}
        <a class="btn ghost" href="#/calibration/${c.id}">Calibration review</a><button class="btn ghost" id="plans">Draft development plans</button>${open ? '<button class="btn ghost" id="appr">Approve and publish results</button>' : ''}</div>
      <p class="muted sm">Automatic reminders go to raters with outstanding forms ${(c.snapshot.policy.reminders || { daysBefore: [7, 3, 1] }).daysBefore.join(', ')} days before the deadline and on the deadline itself.</p>
      <div id="invres"></div>
      <section class="card"><h3>Raters</h3><p class="muted sm">Each rater gets one personal link covering everyone they assess. Answers save to the server as they go; other raters never see them.</p>
      <table class="t"><thead><tr><th>Rater</th><th>Assessing</th><th>Progress</th><th></th></tr></thead><tbody>
      ${raters.map(r => `<tr><td>${esc(emp(r.rid).name)}<div class="muted sm">${esc(emp(r.rid).email || 'no email on file')}</div></td>
        <td class="sm">${r.mine.map(a => `${esc(emp(a.employeeId).name)} <span class="muted">(${a.role})</span>`).join(', ')}</td>
        <td>${r.done}/${r.mine.length}${r.started ? `<div class="muted sm">${r.started} in progress</div>` : ''}</td>
        <td class="nowrap"><button class="lnk" data-link="${r.rid}">Copy link</button> <button class="lnk" data-open="${r.rid}">Open as rater</button> ${open ? `<button class="lnk" data-asg="${r.rid}">Edit</button>` : ''}</td></tr>`).join('')}</tbody></table></section>
      ${S.policy && ME && ME.role === 'admin' && open ? '<div class="actions"><button class="btn ghost danger" id="delc">Delete this cycle</button></div>' : ''}`);
    document.querySelectorAll('[data-link]').forEach(b => b.onclick = async () => { try { copy(await raterLink(c, b.dataset.link)); } catch (e) { toast(e.message); } });
    document.querySelectorAll('[data-open]').forEach(b => b.onclick = async () => { try { window.open(await raterLink(c, b.dataset.open), '_blank', 'noopener'); } catch (e) { toast(e.message); } });
    document.querySelectorAll('[data-asg]').forEach(b => b.onclick = () => editAssignments(c, b.dataset.asg));
    const send = async reminder => {
      const ids = reminder ? outstanding.map(r => r.rid) : raters.map(r => r.rid);
      if (!confirm(`${reminder ? 'Send reminders to' : 'Send invitations to'} ${ids.length} rater${ids.length === 1 ? '' : 's'} by email?`)) return;
      try {
        const r = await api('POST', `/api/cycles/${c.id}/invite`, { raterIds: ids, reminder });
        $('#invres').innerHTML = `<section class="card"><h3>${r.sent} email${r.sent === 1 ? '' : 's'} sent</h3>${r.failed.length ? `<p class="sm">${r.failed.length} could not be emailed. Send these personal links another way:</p>
          ${r.failed.map(f => `<div class="li"><b>${esc(f.name)}</b> <span class="muted sm">${esc(f.email || 'no email')} — ${esc(f.error)}</span> <button class="lnk" data-cp="${esc(f.url)}">Copy link</button></div>`).join('')}` : ''}</section>`;
        document.querySelectorAll('[data-cp]').forEach(b => b.onclick = () => copy(b.dataset.cp));
      } catch (e) { toast(e.message); }
    };
    $('#plans').onclick = async () => {
      const todo = Object.keys(R.byEmp).filter(eid => !S.idps[eid] || S.idps[eid].status === 'draft');
      if (!confirm(`Draft development plans for ${todo.length} employees from this cycle's results? Existing draft plans are refreshed; agreed plans are kept.`)) return;
      let n = 0; todo.forEach(eid => { const p = draftIDP(c, eid); if (p && p.items.length) { S.idps[eid] = p; n++; } });
      save(); await flush(); toast(`${n} draft plans ready for employees and managers to review`);
    };
    if ($('#inv')) $('#inv').onclick = () => send(false);
    if ($('#rem')) $('#rem').onclick = () => send(true);
    if ($('#appr')) $('#appr').onclick = async () => { if (!confirm('Approve this cycle? Results become official, employees and section heads can see them, and raters can no longer change answers.')) return;
      try { await api('POST', `/api/cycles/${c.id}/approve`); toast('Cycle approved'); await reload(); } catch (e) { toast(e.message); } };
    if ($('#delc')) $('#delc').onclick = async () => { if (!confirm('Delete this cycle and every answer in it? This cannot be undone.')) return;
      try { await api('DELETE', `/api/cycles/${c.id}`); S.ui.cycleId = null; location.hash = '#/cycles'; await reload(); } catch (e) { toast(e.message); } };
  }
  function editAssignments(c, rid) {
    const mine = c.assignments.filter(a => a.raterId === rid);
    const opts = Object.keys(c.snapshot.profiles);
    modal(`<h2>Assignments for ${esc(emp(rid).name)}</h2><p class="muted sm">Choose peers for their actual exposure to the employee's work, not just shared section.</p>
      ${mine.map(a => `<div class="li">${esc(emp(a.employeeId).name)} <span class="muted">(${a.role})</span> ${c.responses[a.id] && c.responses[a.id].submitted ? pill('submitted', 'met') : `<button class="lnk danger" data-rm="${a.id}">Remove</button>`}</div>`).join('')}
      <h3>Add as peer rater for</h3><select id="addp"><option value="">Choose employee…</option>${opts.filter(e => e !== rid && !mine.some(a => a.employeeId === e)).map(e => `<option value="${e}">${esc(emp(e).name)}</option>`).join('')}</select>
      <div class="actions"><button class="btn" id="ok">Done</button></div>`);
    const after = async () => { await loadState(); editAssignments(cycle(c.id), rid); };
    document.querySelectorAll('[data-rm]').forEach(b => b.onclick = async () => { try { await api('DELETE', '/api/assignments/' + b.dataset.rm); await after(); } catch (e) { toast(e.message); } });
    $('#addp').onchange = async ev => { const e = ev.target.value; if (!e) return; try { await api('POST', `/api/cycles/${c.id}/assignments`, { employeeId: e, raterId: rid, role: 'peer' }); await after(); } catch (er) { toast(er.message); } };
    $('#ok').onclick = () => { closeModal(); router(); };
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
      ${[[1, 2], [2, 3]].map(([f, t]) => `<section class="card"><h3>Level ${f} → Level ${t}</h3>${list.filter(i => i.from === f && i.to === t).map(i => `<div class="act"><span class="mode m${i.mode}">${i.mode}%</span><span>${esc(i.text)}${i.clpd ? ' ' + pill('CLPD', 'clpd') : ''}<div class="muted sm">Evidence: ${esc(i.evidence)} · ${i.days} days</div></span><button class="lnk" data-ei="${i.id}">Edit</button></div>`).join('') || '<p class="muted">None yet.</p>'}</section>`).join('')}${coursesSection(cf)}`);
    wireCourses(cf);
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
        ${[['employees', 'Employees'], ['matrix', 'Job competency matrix'], ['dictionary', 'Competency dictionary'], ['courses', 'Course catalogue (adds to it)']].map(([k, l]) => `<div class="imp"><b>${l}</b><button class="lnk" data-tpl="${k}">Template</button><input type="file" data-imp="${k}" accept=".csv,.xlsx,.xls,.xlsm"></div>`).join('')}</section>
      <section class="card"><h3>Data</h3><p class="muted sm">Everything is stored in the Department's database on Azure (UAE North), with automatic daily backups kept for 7 days. You can also download a full export at any time.</p>
        <div class="actions"><button class="btn" id="exp">Download full export</button>${ME.role === 'admin' && S.demo ? '<button class="btn ghost danger" id="clear">Clear demo data</button>' : ''}</div></section>`);
    $('#savep').onclick = () => {
      const w = { manager: +$('#w-m').value / 100, peer: +$('#w-p').value / 100, self: +$('#w-s').value / 100 };
      if (Math.abs(w.manager + w.peer + w.self - 1) > 0.001) return toast('Rater weights must add up to 100%');
      const gw = {}; document.querySelectorAll('[data-gw]').forEach(i => gw[i.dataset.gw] = +i.value / 100);
      if (Math.abs(Object.values(gw).reduce((a, b) => a + b, 0) - 1) > 0.001) return toast('Group weights must add up to 100%');
      Object.assign(p, { sourceWeights: w, groupWeights: gw, minPeers: +$('#mp').value || 0, fitMethod: $('#fm').value, hrEmail: $('#hr').value.trim(), requireManager: $('#rm').checked, showReqToRaters: $('#sr').checked });
      save(); toast('Policy saved');
    };
    $('#exp').onclick = () => download(`competency-backup-${today()}.json`, JSON.stringify(S), 'application/json');
    if ($('#clear')) $('#clear').onclick = async () => { if (!confirm('Remove the demo employees, cycles, results and plans? The competency dictionary, job matrix and development library are kept. This cannot be undone.')) return;
      try { await api('POST', '/api/admin/clear-demo'); S.ui = {}; await reload(); toast('Demo data cleared'); } catch (e) { toast(e.message); } };
    document.querySelectorAll('[data-tpl]').forEach(b => b.onclick = () => download(b.dataset.tpl + '-template.csv', TEMPLATES[b.dataset.tpl](), 'text/csv'));
    document.querySelectorAll('[data-imp]').forEach(i => i.onchange = async () => { try { const rows = await readSheet(i.files[0]); const msg = IMPORTERS[i.dataset.imp](rows); save(); await flush(); toast(msg); } catch (e) { toast('Import failed: ' + e.message); } });
  }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); }
  const csv = rows => rows.map(r => r.map(v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : v).join(',')).join('\n');
  const TEMPLATES = {
    courses: () => csv([['provider', 'title', 'url', 'competency_ids', 'from_level', 'to_level', 'duration'], ['LinkedIn Learning', 'Legal Writing: Drafting Contracts', 'https://www.linkedin.com/learning/...', 'C01;C05', 2, 3, '1h 20m']]),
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
    courses(rows) {
      const add = rows.filter(r => r.title && r.competency_ids).map(r => ({ id: uid('CO'), provider: r.provider || 'Other', title: r.title, url: /^https:\/\//.test(r.url) ? r.url : '', compIds: r.competency_ids.split(/[;, ]+/).filter(id => S.competencies.some(k => k.id === id)),
        from: Math.min(3, Math.max(1, +r.from_level || 1)), to: Math.min(3, Math.max(1, +r.to_level || 3)), duration: r.duration || '', language: 'EN' })).filter(c => c.compIds.length);
      S.courses = [...(S.courses || []), ...add]; return `${add.length} courses added`;
    },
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

  /* ───────────── rater portal: personal link, no account, autosaves to the server ───────────── */
  const BIASES = [
    ['Halo', 'One strong impression colours every competency. Rate each competency on its own evidence.'],
    ['Leniency and severity', 'Being generally kind or generally tough. Use the descriptors, not your usual standard.'],
    ['Recency', 'Letting the last few weeks dominate. Think across the whole review period.'],
    ['Central tendency', 'Defaulting to the middle to stay safe. If the evidence shows Level 3 or Level 1, say so.'],
    ['Similar-to-me', 'Rating higher those who work like you. Ask: would I rate this behaviour the same in anyone else?'],
  ];
  async function routeRater(token) {
    let P;
    const fail = msg => { $('#app').innerHTML = `<div class="rater">${GOV}<header class="rtop"><b>Legal Affairs Department</b><span>Competency Assessment System</span></header><div class="rbody"><h1>Link not available</h1><p>${esc(msg)}</p></div></div>`; };
    try { P = await api('GET', '/api/rate/' + token); } catch (e) { return fail(e.message); }
    const st = { cur: null, idx: 0 }, key = 'lcad.for.' + P.c.id + '.' + P.r.id;
    const LV = ['Beginner', 'Intermediate', 'Advanced'];
    const roleLabel = r => ({ manager: 'Manager assessment', peer: 'Peer assessment', self: 'Self-assessment' }[r]);
    const has = (it, k) => it.answers[k] && 'v' in it.answers[k];
    const answered = it => it.comps.filter(([k]) => has(it, k)).length;
    const top = right => GOV + `<header class="rtop">${right || '<b>Legal Affairs Department</b>'}<span>Competency Assessment System</span></header>`;
    function intro() {
      $('#app').innerHTML = `<div class="rater">${top()}<div class="rbody"><h1>Before you start: rating well</h1>
        <p>Experienced raters are prone to the same five errors. Two minutes on them makes every rating fairer.</p>
        ${BIASES.map(([n, d], i) => `<div class="rcard"><div><b>${i + 1}. ${n}</b><div class="sm">${d}</div></div></div>`).join('')}
        <section class="card"><h3>A worked example</h3><p class="sm"><b>Legal Drafting.</b> A colleague drafts strong routine letters but needed heavy rework on the last two complex submissions. The descriptors for Level 3 include "drafts complex and sensitive documents". The evidence supports <b>2 or 2.5</b>, not 3, however good the routine work is.</p></section>
        <div class="actions"><button class="btn" id="go">I understand — show my assessments</button></div></div></div>`;
      $('#go').onclick = () => { try { localStorage.setItem(key, '1'); } catch (e) {} landing(); };
    }
    function landing() {
      const pend = P.i.filter(it => !it.submitted).length;
      $('#app').innerHTML = `<div class="rater">${top()}<div class="rbody">
        <h1>My assessments</h1><p class="muted">${esc(P.c.name)}${P.c.deadline ? ' · due ' + P.c.deadline : ''} · ${esc(P.r.name)}</p>
        ${P.c.closed ? '<div class="banner">This cycle has closed. Your submitted answers are recorded.</div>' : ''}
        <div class="kpis">${kpi(P.i.length, 'Assigned')}${kpi(pend, 'Pending')}${kpi(P.i.length - pend, 'Completed')}</div>
        ${P.i.map((it, n) => { const a = answered(it); return `<div class="rcard"><div><b>${it.role === 'self' ? 'My self-assessment' : esc(it.e)}</b><div class="muted sm">${esc(it.t)} · ${roleLabel(it.role)} · ${a}/${it.comps.length}</div></div>
          ${it.submitted ? pill('Submitted', 'met') : P.c.closed ? pill('Closed', 'conf') : `<button class="btn" data-open="${n}">${a ? 'Continue' : 'Start'} assessment</button>`}</div>`; }).join('')}
        <section class="card"><h3>About this assessment</h3><p class="sm">Rate what you have actually seen. If you have not observed a competency, choose <b>Not observed</b>; it will not count against anyone. Other raters cannot see your answers. Everything saves as you go, so you can stop and come back with the same link.</p>
        <p class="sm"><button class="lnk" id="rb">Review the five rating errors again</button></p></section></div></div>`;
      document.querySelectorAll('[data-open]').forEach(b => b.onclick = () => { const it = P.i[+b.dataset.open]; st.cur = +b.dataset.open; st.idx = Math.max(0, it.comps.findIndex(([k]) => !has(it, k))); assess(); });
      $('#rb').onclick = intro;
    }
    const put = (it, k, body) => api('PUT', `/api/rate/${token}/answer`, { a: it.a, k, ...body }).catch(e => toast('Not saved: ' + e.message));
    function assess() {
      const it = P.i[st.cur], [k, req] = it.comps[st.idx], C = P.k[k], ans = it.answers[k] = it.answers[k] || {};
      const g = P.g[C[6]] || ['', ''];
      $('#app').innerHTML = `<div class="rater">${top('<button class="lnk light" id="back">← My assessments</button>')}<div class="rbody">
        <div class="muted sm">${roleLabel(it.role).toUpperCase()}</div><h2>${it.role === 'self' ? 'My self-assessment' : esc(it.e)}</h2><p class="muted">${esc(it.t)} | ${esc(it.s)}</p>
        <div class="prog"><span>Competency ${st.idx + 1} of ${it.comps.length}</span><div class="bt"><div class="bf navy" style="width:${(st.idx + 1) / it.comps.length * 100}%"></div></div></div>
        <div class="muted sm">${esc(g[0])} · <span class="ar">${g[1]}</span></div><h1 class="cname">${esc(C[0])} <span class="ar">${C[1]}</span></h1><p>${esc(C[2])}${req ? ` <span class="pill">Required for this job: Level ${req}</span>` : ''}</p>
        <div class="levels">${[3, 4, 5].map((ix, l) => `<div><h4>Level ${l + 1} — ${LV[l]}</h4><ul>${C[ix].map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>`).join('')}</div>
        <h3>Select ${it.role === 'self' ? 'your' : 'the employee\'s'} demonstrated proficiency</h3>
        <div class="scale">${P.scale.map(v => `<button class="sv ${ans.v === v ? 'on' : ''}" data-v="${v}">${v}</button>`).join('')}<button class="sv no ${'v' in ans && ans.v === null ? 'on' : ''}" data-v="null">Not observed</button></div>
        <p class="muted sm">Half points sit between levels: 1.5 means fully Level 1 and partly Level 2.</p>
        <label>Supporting evidence: a specific example you have seen<textarea id="note" rows="3" placeholder="Situation, what they did, and the result">${esc(ans.note || '')}</textarea></label>
        ${P.ai ? '<div class="actions"><button class="btn ghost" id="coach">Check my evidence</button><span class="muted sm">An assistant suggests how to make the example specific and flags wording that may read as biased. It never changes your rating.</span></div><div id="coachout"></div>' : ''}
        <div class="actions spread"><button class="btn ghost" id="prev" ${st.idx ? '' : 'disabled'}>Previous</button>
          ${st.idx < it.comps.length - 1 ? '<button class="btn" id="next">Next</button>' : `<button class="btn" id="submit">Submit ${it.role === 'self' ? 'self-assessment' : 'assessment'}</button>`}</div></div></div>`;
      let noteT;
      const saveNote = () => { clearTimeout(noteT); if (!$('#note')) return; const v = $('#note').value; if (v === (ans.note || '')) return; ans.note = v; put(it, k, { note: v }); };
      document.querySelectorAll('.sv').forEach(b => b.onclick = () => { ans.v = b.dataset.v === 'null' ? null : +b.dataset.v; put(it, k, { v: ans.v }); document.querySelectorAll('.sv').forEach(x => x.classList.toggle('on', x === b)); });
      $('#note').oninput = () => { clearTimeout(noteT); noteT = setTimeout(saveNote, 800); };
      $('#back').onclick = () => { saveNote(); landing(); };
      $('#prev').onclick = () => { saveNote(); st.idx--; assess(); };
      if ($('#coach')) $('#coach').onclick = async () => {
        saveNote(); const out = $('#coachout'); out.innerHTML = '<p class="muted sm">Checking…</p>';
        try { const r = await api('POST', `/api/rate/${token}/coach`, { a: it.a, k, comment: $('#note').value, rating: 'v' in ans ? ans.v : null });
          out.innerHTML = `<section class="card coach">${r.fit ? `<p class="sm">${esc(r.fit)}</p>` : ''}${r.improved ? `<p class="sm"><b>Suggested wording</b><br>${esc(r.improved)}</p><button class="lnk" id="use">Use this wording</button>` : ''}
            ${(r.missing || []).length ? `<p class="sm"><b>To make it stronger</b></p><ul class="sm">${r.missing.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
            ${(r.bias || []).length ? `<p class="sm"><b>Check this wording</b></p><ul class="sm">${r.bias.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}</section>`;
          if ($('#use')) $('#use').onclick = () => { $('#note').value = r.improved; saveNote(); toast('Wording updated'); };
        } catch (e) { out.innerHTML = `<p class="muted sm">${esc(e.message)}</p>`; }
      };
      if ($('#next')) $('#next').onclick = () => { saveNote(); if (!('v' in ans)) return toast('Choose a rating or Not observed'); st.idx++; assess(); };
      if ($('#submit')) $('#submit').onclick = async () => {
        saveNote();
        const missing = it.comps.findIndex(([kk]) => !has(it, kk));
        if (missing >= 0) { st.idx = missing; assess(); return toast('Some competencies are still unrated'); }
        try { await new Promise(r => setTimeout(r, 300)); await api('POST', `/api/rate/${token}/submit`, { a: it.a }); it.submitted = true; toast('Submitted — thank you'); landing(); }
        catch (e) { toast(e.message); }
      };
    }
    let seen = false; try { seen = localStorage.getItem(key) === '1'; } catch (e) {}
    seen || P.c.closed ? landing() : intro();
  }

  /* ───────────── intelligence: signals the data is already telling HR ───────────── */
  function insights(c) {
    const R = results(c), out = [], prevC = S.cycles.filter(x => x.created < c.created).pop(), P = prevC ? results(prevC) : null;
    const name = id => esc(emp(id).name), cname = id => esc(comp(id).en);
    // 1. key-person risk
    const bySec = {}; keyPersonRisks(c).forEach(k => (bySec[k.sid] = bySec[k.sid] || []).push(k));
    Object.entries(bySec).forEach(([sid, ks]) => { const solo = ks.filter(k => k.holders.length), none = ks.filter(k => !k.holders.length);
      out.push({ sev: 3, kind: 'Key-person risk', text: `<b>${esc(sectionOf(sid).en)}</b>: ${ks.length} Level 3 competenc${ks.length > 1 ? 'ies rest' : 'y rests'} on one person or nobody.`
        + (solo.length ? ` Single holders: ${solo.map(k => `${cname(k.compId)} (${name(k.holders[0])})`).join(', ')}.` : '') + (none.length ? ` No holder: ${none.map(k => cname(k.compId)).join(', ')}.` : ''),
        act: 'Pair a successor with each single holder now, and fast-track the strongest Level 2 people where there is no holder.' }); });
    // 2. promotion-ready talent the grade structure hides
    Object.keys(R.byEmp).forEach(eid => { const rd = readiness(c, eid).filter(x => !x.current); const next = rd[0];
      if (next && next.score.fit >= 0.9 && next.score.coverage >= 0.8) out.push({ sev: 2, kind: 'Hidden talent', text: `${name(eid)} already meets ${pct(next.score.fit)} of the ${esc(next.title.en)} profile.`, act: 'Give a stretch assignment at the next grade, or add to the succession bench.', eid }); });
    // 3. momentum: per-competency change between matched employees
    if (P) {
      const delta = {}; Object.entries(R.byEmp).forEach(([eid, x]) => { const y = P.byEmp[eid]; if (!y) return;
        Object.entries(x.levels).forEach(([k, L]) => { const M = y.levels[k]; if (L.status === 'assessed' && M && M.status === 'assessed') (delta[k] = delta[k] || []).push(L.actual - M.actual); }); });
      const mom = Object.entries(delta).filter(([, d]) => d.length >= 5).map(([k, d]) => ({ k, m: E.mean(d), n: d.length })).sort((a, b) => a.m - b.m);
      mom.slice(0, 2).filter(x => x.m < 0.05).forEach(x => out.push({ sev: 2, kind: 'Stalling capability', text: `<b>${cname(x.k)}</b> moved ${x.m >= 0 ? '+' : ''}${x.m.toFixed(2)} levels across ${x.n} people since ${esc(prevC.name)}.`, act: 'Current development is not working for this competency; change the intervention mix, not just the volume.' }));
      mom.slice(-2).reverse().filter(x => x.m > 0.25).forEach(x => out.push({ sev: 1, kind: 'Fastest improvement', text: `<b>${cname(x.k)}</b> improved ${x.m.toFixed(2)} levels on average across ${x.n} people.`, act: 'Find out what worked and reuse it for the stalling competencies.' }));
      // 4. individuals declining on critical competencies
      Object.entries(R.byEmp).forEach(([eid, x]) => { const y = P.byEmp[eid]; if (!y) return;
        x.score.rows.filter(r => r.critical && r.status === 'assessed').forEach(r => { const M = y.levels[r.compId]; if (M && M.status === 'assessed' && r.actual - M.actual <= -0.4)
          out.push({ sev: 3, kind: 'Declining on a critical skill', text: `${name(eid)} fell from ${f2(M.actual)} to ${f2(r.actual)} in <b>${cname(r.compId)}</b>.`, act: 'Talk before assuming capability loss: workload, role change and rater change all show up this way.', eid }); }); });
    }
    // 5. rater bias
    E.calibration(c).raters.filter(r => r.flag).forEach(r => out.push({ sev: 1, kind: 'Rater pattern', text: `${name(r.raterId)} rates ${Math.abs(r.bias).toFixed(2)} levels ${r.flag === 'lenient' ? 'above' : 'below'} other raters across ${r.n} comparisons.`, act: 'A short calibration conversation before approval.' }));
    // 6. forecast coverage
    return out.sort((a, b) => b.sev - a.sev);
  }
  function forecast(c) {
    const prevC = S.cycles.filter(x => x.created < c.created).pop(); if (!prevC) return null;
    const R = results(c), P = results(prevC), rows = [];
    S.competencies.forEach(k => {
      const now = [], gapNow = [], d = [];
      Object.entries(R.byEmp).forEach(([eid, x]) => { const r = x.score.rows.find(z => z.compId === k.id && z.status === 'assessed'); if (!r) return; gapNow.push(r.shortage);
        const M = P.byEmp[eid] && P.byEmp[eid].levels[k.id]; if (M && M.status === 'assessed') d.push(r.actual - M.actual); });
      if (gapNow.length < 4) return;
      const g = E.mean(gapNow), m = d.length ? E.mean(d) : 0, next = Math.max(0, g - m);
      rows.push({ k, g, m, next, closes: m > 0 ? Math.ceil(g / m) : null });
    });
    return { prev: prevC, rows: rows.sort((a, b) => b.next - a.next) };
  }
  function pageIntel() {
    const c = cycle(); if (!c) return shell('intel', '<h1>Intelligence</h1><p>No cycle yet.</p>');
    const ins = insights(c), fc = forecast(c), sevName = ['', 'Signal', 'Watch', 'Act'];
    shell('intel', `<div class="eyebrow">Capability intelligence</div><h1>What the data is telling you</h1><p class="muted">${esc(c.name)} · recalculated live from every submitted rating</p>
      ${askBox()}
      ${AI_ON ? '<section class="card"><h3>Briefing</h3><div id="brief"><button class="btn ghost" id="briefgo">Write this month\'s capability briefing</button><span class="muted sm"> A one-page narrative for the Director, drafted from the signals below.</span></div></section>' : ''}
      <section class="card"><h3>${ins.length} signals</h3>${ins.slice(0, 30).map(i => `<div class="sig s${i.sev}"><div><span class="pill sev${i.sev}">${sevName[i.sev]}</span> <b>${i.kind}</b></div><div>${i.text}${i.eid ? ` <a href="#/employee/${i.eid}">Open dashboard</a>` : ''}</div><div class="muted sm">${esc(i.act)}</div></div>`).join('') || '<p class="muted">No signals.</p>'}</section>
      ${fc ? `<section class="card"><h3>Gap forecast to the next cycle</h3><p class="muted sm">Average shortfall per person now, the rate it moved since ${esc(fc.prev.name)}, and where it lands next cycle if nothing changes.</p>
        <table class="t"><thead><tr><th>Competency</th><th>Average gap now</th><th>Change per cycle</th><th>Next cycle</th><th>Closes in</th></tr></thead><tbody>
        ${fc.rows.slice(0, 15).map(r => `<tr><td>${esc(r.k.en)}</td><td>${f2(r.g)}</td><td class="${r.m > 0 ? 'pos' : 'neg'}">${r.m > 0 ? '−' : '+'}${Math.abs(r.m).toFixed(2)}</td><td><b>${f2(r.next)}</b></td><td>${r.g < 0.01 ? 'closed' : r.closes ? r.closes + ' cycle' + (r.closes > 1 ? 's' : '') : '<span class="neg">widening</span>'}</td></tr>`).join('')}</tbody></table></section>` : ''}
      <div class="actions"><a class="btn ghost" href="#/finder">Skills finder</a><a class="btn ghost" href="#/calibration/${c.id}">Calibration review</a></div>`);
    wireAsk();
    if ($('#briefgo')) $('#briefgo').onclick = async () => {
      $('#brief').innerHTML = '<p class="muted">Drafting…</p>';
      const plain = ins.slice(0, 20).map(i => `${i.kind}: ${i.text.replace(/<[^>]+>/g, '')} Suggested: ${i.act}`).join('\n');
      try { const r = await api('POST', '/api/ai/ask', { cycleId: c.id, question: 'Write a one-page capability briefing for the Director General in British English: three headline findings, the two biggest risks, and three decisions needed this quarter. Use these computed signals as well as the data:\n' + plain });
        $('#brief').innerHTML = `<div class="aiout">${esc(r.answer).replace(/\n/g, '<br>')}</div><div class="actions"><button class="btn ghost" id="bcp">Copy</button></div><p class="muted sm">Drafted by AI from this cycle's figures. Check before circulating.</p>`;
        $('#bcp').onclick = () => copy(r.answer);
      } catch (e) { $('#brief').innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
    };
  }

  /* ───────────── course catalogue (in the development library) ───────────── */
  function coursesSection(cf) {
    const list = (S.courses || []).filter(x => (x.compIds || []).includes(cf));
    return `<section class="card"><h3>Courses for this competency</h3><p class="muted sm">Recommended on staff dashboards for matching gaps, CLPD first. Add specific LinkedIn Learning courses here, or import your LinkedIn Learning catalogue export under Settings &amp; data.</p>
      ${list.map(x => `<div class="course"><span class="prov ${x.provider === 'CLPD' ? 'clpd' : x.provider.startsWith('LinkedIn') ? 'li' : ''}">${esc(x.provider)}</span><span style="flex:1">${esc(x.title)} <span class="muted sm">L${x.from}→L${x.to} · ${esc(x.duration || '')}</span></span><button class="lnk" data-ec2="${x.id}">Edit</button></div>`).join('') || '<p class="muted">None yet.</p>'}
      <div class="actions"><button class="btn ghost" id="addcourse">Add course</button></div></section>`;
  }
  function wireCourses(cf) {
    const edit = id => {
      const x = id ? S.courses.find(y => y.id === id) : { id: uid('CO'), provider: 'LinkedIn Learning', title: '', url: '', compIds: [cf], from: 1, to: 3, duration: '', language: 'EN' };
      modal(`<h2>${id ? 'Edit' : 'Add'} course</h2><label>Provider<select id="co-p">${['CLPD', 'LinkedIn Learning', 'Other'].map(p => `<option ${p === x.provider ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
        <label>Title<input id="co-t" value="${esc(x.title)}"></label><label>Link (https://)<input id="co-u" value="${esc(x.url || '')}"></label>
        <div class="form3"><label>From level<select id="co-f">${[1, 2, 3].map(l => `<option ${l === x.from ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>To level<select id="co-to">${[1, 2, 3].map(l => `<option ${l === x.to ? 'selected' : ''}>${l}</option>`).join('')}</select></label><label>Duration<input id="co-d" value="${esc(x.duration || '')}"></label></div>
        <label>Competencies it develops</label><div class="checks">${S.competencies.map(k => `<label class="chk"><input type="checkbox" value="${k.id}" ${(x.compIds || []).includes(k.id) ? 'checked' : ''}> ${esc(k.en)}</label>`).join('')}</div>
        <div class="actions"><button class="btn" id="co-ok">Save</button>${id ? '<button class="btn ghost danger" id="co-del">Delete</button>' : ''}</div>`);
      $('#co-ok').onclick = () => { Object.assign(x, { provider: $('#co-p').value, title: $('#co-t').value.trim(), url: $('#co-u').value.trim(), from: +$('#co-f').value, to: +$('#co-to').value, duration: $('#co-d').value.trim(),
        compIds: [...document.querySelectorAll('.checks input:checked')].map(i => i.value) });
        if (!x.title) return toast('Title is required'); if (x.url && !/^https:\/\//.test(x.url)) return toast('Links must start with https://');
        if (!id) (S.courses = S.courses || []).push(x); save(); closeModal(); router(); };
      if ($('#co-del')) $('#co-del').onclick = () => { S.courses = S.courses.filter(y => y.id !== id); save(); closeModal(); router(); };
    };
    $('#addcourse').onclick = () => edit(null);
    document.querySelectorAll('[data-ec2]').forEach(b => b.onclick = () => edit(b.dataset.ec2));
  }

  /* ───────────── sign-in ───────────── */
  function authShell(inner) { $('#app').innerHTML = `<div class="rater">${GOV}<header class="rtop"><b>Legal Competency Assessment &amp; Development</b><span>نظام تقييم وتطوير الكفاءات القانونية</span></header><div class="rbody narrow">${inner}</div>${FOOT}</div>`; }
  function pageLogin() {
    if (window.LCAD_DEMO) {
      authShell(`<div class="eyebrow">Demonstration</div><h1>Sign in</h1><p class="muted">Illustrative data only. Nothing you enter leaves this device.</p>
        <form id="lf" class="card"><label>Username<input id="le" autocomplete="username" autocapitalize="none" required></label><label>Password<input id="lp" type="password" autocomplete="current-password" required></label>
        <div class="actions"><button class="btn" type="submit">Sign in</button></div><p id="lmsg" class="sm"></p></form>
        <p class="muted sm">Any username and password opens the HR view. Use <b>head</b> or <b>employee</b> as the username to see a section head's or an employee's dashboard. Raters do not sign in: as HR, open an assessment cycle and choose <b>Open as rater</b>.</p><p><button class="lnk" id="dreset">Reset the demo data</button></p>`);
      $('#lf').onsubmit = async ev => { ev.preventDefault(); $('#lmsg').textContent = '';
        try { const r = await api('POST', '/api/auth/login', { email: $('#le').value, password: $('#lp').value }); tokenStore.set(r.token); S = null; location.hash = '#/'; await start(); }
        catch (e) { $('#lmsg').textContent = e.message; } };
      $('#dreset').onclick = () => { window.LCAD_DEMO.reset(); toast('Demo data reset'); };
      return;
    }
    authShell(`<h1>Sign in</h1><p class="muted">Legal Competency Assessment &amp; Development System</p><span class="ar">نظام تقييم وتطوير الكفاءات القانونية</span>
      <form id="lf" class="card"><label>Email<input id="le" type="email" autocomplete="username" required></label><label>Password<input id="lp" type="password" autocomplete="current-password" required></label>
      <div class="actions"><button class="btn" type="submit">Sign in</button><button class="lnk" type="button" id="fg">Forgot password?</button></div><p id="lmsg" class="sm"></p></form>
      <p class="muted sm">Invited to rate a colleague? Use the personal link in your email; you do not need an account for that.</p>`);
    $('#lf').onsubmit = async ev => { ev.preventDefault(); $('#lmsg').textContent = '';
      try { const r = await api('POST', '/api/auth/login', { email: $('#le').value, password: $('#lp').value }); tokenStore.set(r.token); location.hash = '#/'; await start(); }
      catch (e) { $('#lmsg').textContent = e.message; } };
    $('#fg').onclick = async () => { const em = $('#le').value; if (!em) return ($('#lmsg').textContent = 'Enter your email first.');
      try { const r = await api('POST', '/api/auth/forgot', { email: em }); $('#lmsg').textContent = r.message; } catch (e) { $('#lmsg').textContent = e.message; } };
  }
  function pagePassword(token) {
    authShell(`<h1>Choose your password</h1><form id="pf" class="card"><label>New password<input id="p1" type="password" autocomplete="new-password" minlength="10" required></label>
      <label>Repeat it<input id="p2" type="password" autocomplete="new-password" required></label><p class="muted sm">At least 10 characters, with letters and numbers.</p>
      <div class="actions"><button class="btn" type="submit">Save and sign in</button></div><p id="pmsg" class="sm"></p></form>`);
    $('#pf').onsubmit = async ev => { ev.preventDefault();
      if ($('#p1').value !== $('#p2').value) return ($('#pmsg').textContent = 'The two passwords do not match.');
      try { const r = await api('POST', '/api/auth/password', { token, password: $('#p1').value }); tokenStore.set(r.token); location.hash = '#/'; await start(); }
      catch (e) { $('#pmsg').textContent = e.message; } };
  }
  function signOut() { tokenStore.set(null); ME = null; S = null; location.hash = '#/login'; }
  window.lcadSignOut = signOut;

  /* ───────────── skills finder: who in the Department holds a capability ───────────── */
  function pageFinder() {
    const c = cycle(), R = results(c), sel = S.ui.find || S.competencies[0].id, min = S.ui.findMin || 2.5;
    const list = Object.entries(R.byEmp).map(([eid, x]) => ({ eid, L: x.levels[sel] })).filter(o => o.L && o.L.status === 'assessed' && o.L.actual >= min).sort((a, b) => b.L.actual - a.L.actual);
    const demand = {}, supply = {};
    S.competencies.forEach(k => { demand[k.id] = 0; supply[k.id] = 0; });
    Object.entries(c.snapshot.profiles).forEach(([eid, p]) => Object.entries(p.req).forEach(([k, v]) => { if (v === 3) demand[k]++; }));
    Object.values(R.byEmp).forEach(x => Object.entries(x.levels).forEach(([k, L]) => { if (L.status === 'assessed' && L.actual >= 2.75) supply[k]++; }));
    const sd = S.competencies.filter(k => demand[k.id]).map(k => ({ k, d: demand[k.id], s: supply[k.id], r: supply[k.id] / demand[k.id] })).sort((a, b) => a.r - b.r);
    shell('finder', `<h1>Skills finder</h1><p class="muted">Find colleagues who already hold a capability: for mentoring, cover, a complex file or a project team. Uses uncapped levels from ${esc(c.name)}.</p>
      <div class="actions"><select id="fc">${S.competencies.map(k => `<option value="${k.id}" ${k.id === sel ? 'selected' : ''}>${esc(k.en)}</option>`).join('')}</select>
        <select id="fm">${[2, 2.5, 2.75, 3].map(v => `<option value="${v}" ${v == min ? 'selected' : ''}>At least ${v}</option>`).join('')}</select></div>
      <section class="card"><h3>${list.length} people</h3>${list.map(o => bar(`<a href="#/employee/${o.eid}">${esc(emp(o.eid).name)}</a> <span class="muted sm">${esc(titleOf(emp(o.eid).titleId).en)} · ${esc(sectionOf(emp(o.eid).sectionId).en)}</span>`, o.L.actual / 3, { text: f2(o.L.actual) + (o.L.confidence !== 'high' ? ' · ' + o.L.confidence : ''), cls: 'navy' })).join('') || '<p class="muted">Nobody at that level yet.</p>'}</section>
      <section class="card"><h3>Advanced capability: supply against demand</h3><p class="muted sm">Demand = roles in this cycle that require Level 3. Supply = people assessed at 2.75 or above. Below 1.0 means the Department relies on too few people.</p>
        <table class="t"><thead><tr><th>Competency</th><th>Roles needing L3</th><th>People at L3</th><th>Cover ratio</th></tr></thead><tbody>
        ${sd.map(x => `<tr><td>${esc(x.k.en)}</td><td>${x.d}</td><td>${x.s}</td><td class="${x.r < 1 ? 'neg' : 'pos'}"><b>${x.r.toFixed(2)}</b></td></tr>`).join('')}</tbody></table></section>`);
    $('#fc').onchange = e => { S.ui.find = e.target.value; save(); router(); };
    $('#fm').onchange = e => { S.ui.findMin = +e.target.value; save(); router(); };
  }

  /* ───────────── administration: accounts, audit, email ───────────── */
  async function pageAdmin() {
    shell('admin', '<h1>Accounts &amp; audit</h1><p class="muted">Loading…</p>');
    let users = [], audit = [], mails = [];
    try { [users, audit, mails] = await Promise.all([ME.role === 'admin' ? api('GET', '/api/users') : [], api('GET', '/api/audit?limit=100'), api('GET', '/api/email-log')]); } catch (e) { return toast(e.message); }
    const roleName = { admin: 'Administrator', hr: 'HR', head: 'Section head', employee: 'Employee' };
    shell('admin', `<h1>Accounts &amp; audit</h1>
      ${ME.role === 'admin' ? `<section class="card"><h3>Accounts</h3><p class="muted sm">HR and administrators see everything. Section heads see their own section after a cycle is approved. Employees see only their own results and plan.</p>
        <div class="actions"><button class="btn" id="addu">Add account</button><button class="btn ghost" id="prov">Create accounts for all staff with an email</button></div>
        <table class="t"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Last sign-in</th><th></th></tr></thead><tbody>
        ${users.map(u => `<tr><td>${esc(u.name)}${u.employee_id ? `<div class="muted sm">${esc(emp(u.employee_id).name)}</div>` : ''}</td><td>${esc(u.email)}</td>
          <td><select data-role="${u.id}">${Object.entries(roleName).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></td>
          <td class="sm">${u.last_login ? u.last_login.slice(0, 16).replace('T', ' ') : u.has_password ? 'never' : pill('invited', 'conf')}</td>
          <td class="nowrap"><button class="lnk" data-inv="${u.id}">${u.has_password ? 'Send reset' : 'Resend invite'}</button> <button class="lnk ${u.active ? 'danger' : ''}" data-act="${u.id}" data-on="${u.active ? 0 : 1}">${u.active ? 'Disable' : 'Enable'}</button></td></tr>`).join('')}</tbody></table></section>` : ''}
      <div class="grid2"><section class="card"><h3>Audit trail</h3><div class="scroll" style="max-height:420px">${audit.map(a => `<div class="li sm"><span class="muted">${a.at.slice(0, 16).replace('T', ' ')}</span> <b>${esc(a.actor)}</b> ${esc(a.action)} ${esc(a.entity || '')} ${a.detail ? `<span class="muted">${esc(JSON.stringify(a.detail)).slice(0, 120)}</span>` : ''}</div>`).join('') || '<p class="muted">Nothing yet.</p>'}</div></section>
        <section class="card"><h3>Email log</h3><div class="scroll" style="max-height:420px">${mails.map(m => `<div class="li sm"><span class="muted">${m.at.slice(0, 16).replace('T', ' ')}</span> ${m.status === 'sent' ? pill('sent', 'met') : pill('failed', 'crit')} ${esc(m.to_addr)} — ${esc(m.subject)}${m.error ? `<div class="muted">${esc(m.error)}</div>` : ''}</div>`).join('') || '<p class="muted">No emails yet.</p>'}</div></section></div>`);
    if (ME.role !== 'admin') return;
    const showLink = r => r.emailed ? toast('Invitation emailed') : modal(`<h2>Email could not be sent</h2><p>Send this one-time set-up link to the person another way. It works once, for 7 days.</p><textarea readonly rows="3">${esc(r.setupUrl)}</textarea><div class="actions"><button class="btn" id="cpl">Copy link</button></div>`) || ($('#cpl').onclick = () => copy(r.setupUrl));
    $('#addu').onclick = () => {
      modal(`<h2>Add account</h2><label>Email<input id="u-e" type="email"></label><label>Name<input id="u-n"></label>
        <label>Role<select id="u-r">${Object.entries(roleName).map(([k, v]) => `<option value="${k}" ${k === 'hr' ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label>Linked employee record (for section heads and employees)<select id="u-emp"><option value="">—</option>${S.employees.map(e => `<option value="${e.id}">${esc(e.name)}</option>`).join('')}</select></label>
        <div class="actions"><button class="btn" id="u-ok">Create and send invitation</button></div>`);
      $('#u-emp').onchange = () => { const e = emp($('#u-emp').value); if (e && !$('#u-n').value) $('#u-n').value = e.name; if (e && !$('#u-e').value) $('#u-e').value = e.email || ''; };
      $('#u-ok').onclick = async () => { try { const r = await api('POST', '/api/users', { email: $('#u-e').value, name: $('#u-n').value, role: $('#u-r').value, employeeId: $('#u-emp').value || null }); closeModal(); showLink(r); pageAdmin(); } catch (e) { toast(e.message); } };
    };
    $('#prov').onclick = async () => { const send = confirm('Create an account for every employee who has an email address?\n\nOK = create and email each person an invitation\nCancel = do nothing');
      if (!send) return; try { const r = await api('POST', '/api/users/provision', { send: true }); toast(`${r.created} accounts created, ${r.emailed} invitations emailed`); pageAdmin(); } catch (e) { toast(e.message); } };
    document.querySelectorAll('[data-role]').forEach(s => s.onchange = async () => { try { await api('PUT', '/api/users/' + s.dataset.role, { role: s.value }); toast('Role updated'); } catch (e) { toast(e.message); } });
    document.querySelectorAll('[data-inv]').forEach(b => b.onclick = async () => { try { showLink(await api('POST', `/api/users/${b.dataset.inv}/invite`)); } catch (e) { toast(e.message); } });
    document.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => { try { await api('PUT', '/api/users/' + b.dataset.act, { active: b.dataset.on === '1' }); pageAdmin(); } catch (e) { toast(e.message); } });
  }

  /* ───────────── AI: HR questions and feedback synthesis ───────────── */
  function askBox() {
    if (!AI_ON) return '';
    return `<section class="card ask"><h3>Ask about your capability data</h3><div class="actions"><input id="askq" placeholder="e.g. Which section is weakest in legislative drafting, and who could mentor them?" style="flex:1">
      <button class="btn" id="askgo">Ask</button></div><div id="askout" class="sm"></div></section>`;
  }
  function wireAsk() {
    if (!$('#askgo')) return;
    const go = async () => { const q = $('#askq').value.trim(); if (!q) return; $('#askout').innerHTML = '<p class="muted">Thinking…</p>';
      try { const r = await api('POST', '/api/ai/ask', { question: q, cycleId: cycle().id }); $('#askout').innerHTML = `<div class="aiout">${esc(r.answer).replace(/\n/g, '<br>')}</div><p class="muted sm">Drafted by AI from this cycle's figures. Check before acting on it.</p>`; }
      catch (e) { $('#askout').innerHTML = `<p class="muted">${esc(e.message)}</p>`; } };
    $('#askgo').onclick = go; $('#askq').onkeydown = e => { if (e.key === 'Enter') go(); };
  }
  async function synthesis(eid, el) {
    el.innerHTML = '<p class="muted sm">Reading the feedback…</p>';
    try { const r = await api('POST', '/api/ai/synthesis/' + eid);
      el.innerHTML = `<div class="grid2"><div><h4>Strengths</h4><ul class="sm">${r.strengths.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div><div><h4>Development</h4><ul class="sm">${r.development.map(s => `<li>${esc(s)}</li>`).join('')}</ul></div></div>
        <h4>Questions for the development conversation</h4><ul class="sm">${r.conversation.map(s => `<li>${esc(s)}</li>`).join('')}</ul><p class="muted sm">Summarised by AI from rater comments, without naming any rater. A starting point for the conversation, not a judgement.</p>`; }
    catch (e) { el.innerHTML = `<p class="muted sm">${esc(e.message)}</p>`; }
  }

  /* ───────────── employee and section-head portal ───────────── */
  async function pageMy(eid) {
    const v = await api('GET', eid ? '/api/people/' + eid : '/api/my').catch(e => ({ error: e.message }));
    const nav = `<header class="top"><div class="brand"><b>Legal Competency Assessment &amp; Development</b><span class="ar">نظام تقييم وتطوير الكفاءات القانونية</span></div><div class="top-r"><span class="muted">${esc(ME.name || ME.email)}</span><button class="lnk light" data-signout>Sign out</button></div></header>`;
    const body = inner => { $('#app').innerHTML = `${GOV}${nav}<div class="rater"><div class="rbody wide">${inner}</div></div>${FOOT}`; };
    if (v.error) return body(`<p>${esc(v.error)}</p>`);
    if (!v.employee) return body('<h1>Welcome</h1><p>Your account is not linked to an employee record yet. Please contact HR.</p>');
    const isSelf = !eid;
    let html = `${eid ? '<p class="crumb"><a href="#/">← My team</a></p>' : ''}<h1>${esc(v.employee.name)}</h1><p class="muted">${esc(v.employee.title || '')} · ${esc(v.employee.section || '')}</p>`;
    if (!v.cycle) html += `<section class="card"><p>No approved assessment results yet. Results appear here once HR approves the cycle.</p></section>`;
    else {
      const rows = [...v.rows].sort((a, b) => (a.priority || 9) - (b.priority || 9));
      html += `<p class="muted">${esc(v.cycle.name)}${v.cycle.approved ? '' : ' · provisional'}</p>
        <div class="kpis">${kpi(pct(v.score.fit), 'Overall competency fit')}${kpi(`${v.score.assessed}/${v.score.total}`, 'Competencies assessed')}${kpi(v.score.gaps, 'With gaps')}${kpi(v.score.criticalGaps, 'Critical gaps')}</div>
        <div class="grid2 map2"><section class="card"><h3>My skills map</h3>${skillMap(v.rows)}</section>
          <section class="card"><h3>Recommended courses</h3>${courseList(v.rows.filter(r => r.shortage > 0).sort((a, b) => a.priority - b.priority || b.shortage - a.shortage).slice(0, 6))}</section></div>
        <section class="card"><h3>Required vs demonstrated</h3>${rows.map(r => r.status !== 'assessed' ? bar(`${esc(r.en)} <span class="ar sm">${r.ar}</span>`, null, { text: 'not assessed', cls: 'na' })
          : bar(`${esc(r.en)} ${r.critical ? pill('critical', 'crit') : ''} ${prioPill(r.priority)}<span class="ar sm">${r.ar}</span>`, r.attainment, { text: `${f2(r.actual)} / ${r.req}` })).join('')}
          <p class="muted sm">Your level combines your manager (${'60%'}), the average of your peers and your own view. Peer averages are shown only when enough peers responded to keep them anonymous.</p></section>
        <div class="grid2"><section class="card"><h3>Career readiness</h3>${v.readiness.map(r => bar(`${esc(r.title)}${r.current ? ' <span class="muted sm">(current)</span>' : ''}`, r.fit, { text: `${pct(r.fit)}${r.unassessed ? ` · ${r.unassessed} unassessed` : ''}` })).join('')}</section>
          <section class="card"><h3>Progress over time</h3>${v.history.map(h => bar(esc(h.name), h.fit, { cls: 'navy' })).join('')}</section></div>
        ${v.ai ? `<section class="card"><h3>What your colleagues' comments say</h3><div id="syn"><button class="btn ghost" id="syng">Summarise the feedback</button></div></section>` : ''}`;
    }
    if (v.idp) {
      const p = v.idp;
      html += `<h2>Development plan</h2><div class="actions">${pill(p.status === 'agreed' ? 'Agreed ' + (p.agreedAt || '') : 'Draft', p.status === 'agreed' ? 'met' : 'conf')}
        ${p.status !== 'agreed' && ((isSelf && !p.agreedByEmployee) || (!isSelf && !p.agreedByManager)) ? `<button class="btn" id="agree">${isSelf ? 'I agree this plan' : 'Agree as manager'}</button>` : ''}
        <span class="muted sm">${p.agreedByEmployee ? 'Employee agreed. ' : ''}${p.agreedByManager ? 'Manager agreed.' : ''}</span></div>
        ${p.items.map((it, i) => { const last = (v.pulses || []).filter(q => q.compId === it.compId).pop();
          return `<section class="card idp"><div class="idp-h"><div>${prioPill(it.priority)} <b>${esc(it.en)}</b> <span class="ar sm">${it.ar || ''}</span> <span class="muted">· ${esc(it.stage)}</span></div><div class="nums"><span>Current <b>${f2(it.current)}</b></span><span>Target <b>${it.target}</b></span></div></div>
          ${it.actions.map((a, j) => `<label class="act"><input type="checkbox" data-i="${i}" data-j="${j}" ${a.done ? 'checked' : ''}><span class="mode m${a.mode}">${a.mode}%</span><span>${esc(a.text)}${a.clpd ? ' ' + pill('CLPD', 'clpd') : ''}<div class="muted sm">Evidence: ${esc(a.evidence)}</div></span></label>`).join('')}
          <div class="idp-f"><span>Mentor: <b>${esc(it.mentor || 'to be arranged')}</b></span><span>Due ${esc(it.due)}</span></div>
          <div class="pulse">${last ? `Manager check ${last.date}: demonstrated <b>${last.v}</b> ${last.v >= it.target ? pill('target demonstrated', 'met') : pill('not yet at target', 'conf')}` : '<span class="muted sm">The gap closes when your manager confirms the target level, not when training is completed.</span>'}
            ${!isSelf ? `<select data-pulse="${i}"><option value="">Record a check…</option>${[0.5, 1, 1.5, 2, 2.5, 3].map(x => `<option>${x}</option>`).join('')}</select>` : ''}</div></section>`; }).join('')}`;
    }
    if (v.team && !eid) html += `<h2>My team</h2><section class="card"><table class="t"><thead><tr><th>Name</th><th>Job title</th><th>Fit</th><th>Critical gaps</th><th>Plan</th></tr></thead><tbody>
      ${v.team.map(t => `<tr><td><a href="#/person/${t.id}">${esc(t.name)}</a></td><td>${esc(t.title || '')}</td><td>${pct(t.fit)}</td><td>${t.criticalGaps ?? '—'}</td><td>${t.plan ? pill(t.plan, t.plan === 'agreed' ? 'met' : 'conf') : ''}</td></tr>`).join('')}</tbody></table></section>`;
    body(html);
    const target = eid || ME.employeeId;
    if ($('#syng')) $('#syng').onclick = () => synthesis(target, $('#syn'));
    if ($('#agree')) $('#agree').onclick = async () => { try { await api('POST', `/api/people/${target}/idp`, { action: 'agree' }); pageMy(eid); } catch (e) { toast(e.message); } };
    document.querySelectorAll('[data-i]').forEach(cb => cb.onchange = async () => { try { await api('POST', `/api/people/${target}/idp`, { action: 'toggle', i: +cb.dataset.i, j: +cb.dataset.j, done: cb.checked }); } catch (e) { toast(e.message); cb.checked = !cb.checked; } });
    document.querySelectorAll('[data-pulse]').forEach(sel => sel.onchange = async () => { if (!sel.value) return;
      try { await api('POST', '/api/pulses', { employeeId: target, compId: v.idp.items[+sel.dataset.pulse].compId, v: +sel.value }); toast('Check recorded'); pageMy(eid); } catch (e) { toast(e.message); } });
  }

  /* ───────────── router ───────────── */
  let AI_ON = false;
  async function start() {
    const h = location.hash.replace(/^#\/?/, ''), [r, a] = h.split('/');
    if (r === 'r') return routeRater(a);
    if (r === 'password') return pagePassword(a);
    if (!tokenStore.get()) return pageLogin();
    try { const me = await api('GET', '/api/me'); ME = me.user; AI_ON = me.ai; } catch (e) { return pageLogin(); }
    if (['admin', 'hr'].includes(ME.role)) { if (!S) { $('#app').innerHTML = '<p style="padding:40px">Loading…</p>'; try { await loadState(); } catch (e) { $('#app').innerHTML = `<p style="padding:40px">${esc(e.message)}</p>`; return; } } }
    router();
  }
  function router() {
    document.querySelectorAll('.hrbar').forEach(x => x.remove());
    const h = location.hash.replace(/^#\/?/, ''), [r, a] = h.split('/');
    window.scrollTo(0, 0);
    if (r === 'r') return routeRater(a);
    if (r === 'password') return pagePassword(a);
    if (r === 'login' || !ME) return tokenStore.get() && !ME && r !== 'login' ? start() : pageLogin();
    if (!['admin', 'hr'].includes(ME.role)) return pageMy(r === 'person' ? a : null);
    if (!S) return start();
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
    if (r === 'finder') return pageFinder();
    if (r === 'intel') return pageIntel();
    if (r === 'admin') return pageAdmin();
    if (r === 'settings') return pageSettings();
    if (r === 'person') return pageMy(a);
    return pageOverview();
  }
  window.addEventListener('hashchange', () => { const r = location.hash.replace(/^#\/?/, '').split('/')[0]; (r === 'r' || r === 'password' || !ME) ? start() : router(); });
  window.addEventListener('beforeunload', e => { const now = S && synced.employees && JSON.stringify(snapshotOf(S)) !== JSON.stringify(synced); if (now) { e.preventDefault(); e.returnValue = ''; } });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
  document.addEventListener('click', e => {
    if (e.target.closest('[data-signout]')) signOut();
    else if (e.target.closest('[data-print]')) window.print();
    else if (e.target.id === 'modal' || e.target.closest('#modal-x')) closeModal();
  });
  start();
})();
