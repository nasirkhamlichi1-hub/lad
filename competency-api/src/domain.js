'use strict';
/* Domain logic shared by routes and the seed: reading state, creating cycles, computing results. */
const crypto = require('crypto');
const E = require('./engine');
const { q, one } = require('./db');

const uid = p => p + crypto.randomBytes(6).toString('base64url');
const today = () => new Date().toISOString().slice(0, 10);
const hash = t => crypto.createHash('sha256').update(t).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');

const defaultPolicy = () => ({
  sourceWeights: { manager: 0.6, peer: 0.35, self: 0.05 }, minPeers: 2, requireManager: true,
  fitMethod: 'A', groupWeights: { G1: 0.4, G2: 0.2, G3: 0.2, G4: 0.2 },
  scale: [0.5, 1, 1.5, 2, 2.5, 3], hrEmail: '', reassessMonths: 12, idpApproval: true, showReqToRaters: false,
  reminders: { enabled: true, daysBefore: [7, 3, 1] },
});

async function setting(key, fallback) { const r = await one('SELECT value FROM settings WHERE key=$1', [key]); return r ? r.value : fallback; }
const putSetting = (key, value) => q('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', [key, JSON.stringify(value)]);

/* Rebuild a cycle in the shape the engine expects. */
async function loadCycle(id) {
  const c = await one('SELECT * FROM cycles WHERE id=$1', [id]); if (!c) return null;
  return hydrate(c, await q('SELECT * FROM assignments WHERE cycle_id=$1', [id]),
    await q('SELECT r.* FROM responses r JOIN assignments a ON a.id=r.assignment_id WHERE a.cycle_id=$1', [id]));
}
function hydrate(c, asg, resp) {
  return { id: c.id, name: c.name, created: c.created, deadline: c.deadline, status: c.status, sections: c.sections, snapshot: c.snapshot,
    approvedAt: c.approved_at, approvedBy: c.approved_by,
    assignments: asg.map(a => ({ id: a.id, employeeId: a.employee_id, raterId: a.rater_id, role: a.role, comps: a.comps })),
    responses: Object.fromEntries(resp.map(r => [r.assignment_id, { submitted: r.submitted, at: r.submitted_at, items: r.items }])) };
}
async function loadCycles() {
  const cs = await q('SELECT * FROM cycles ORDER BY created, id');
  const asg = await q('SELECT * FROM assignments'), resp = await q('SELECT * FROM responses');
  const byC = {}; asg.forEach(a => (byC[a.cycle_id] = byC[a.cycle_id] || []).push(a));
  const aC = Object.fromEntries(asg.map(a => [a.id, a.cycle_id])), rByC = {};
  resp.forEach(r => (rByC[aC[r.assignment_id]] = rByC[aC[r.assignment_id]] || []).push(r));
  return cs.map(c => hydrate(c, byC[c.id] || [], rByC[c.id] || []));
}

/* The full HR working state — same shape the front end has always used. */
async function loadState() {
  const [competencies, sections, titles, profiles, employees, interventions, idps, pulses, cycles] = await Promise.all([
    q('SELECT * FROM competencies ORDER BY id'), q('SELECT * FROM sections ORDER BY id'), q('SELECT * FROM titles ORDER BY rank'),
    q('SELECT * FROM profiles'), q('SELECT * FROM employees WHERE active ORDER BY name'), q('SELECT * FROM interventions ORDER BY id'),
    q('SELECT * FROM idps'), q('SELECT * FROM pulses ORDER BY id'), loadCycles()]);
  const courses = await q('SELECT * FROM courses ORDER BY provider, title');
  return {
    groups: await setting('groups', []), policy: await setting('policy', defaultPolicy()),
    competencies: competencies.map(c => ({ id: c.id, group: c.group_id, en: c.en, ar: c.ar, def: c.def, levels: c.levels })),
    sections: sections.map(s => ({ id: s.id, dept: s.dept, en: s.en, ar: s.ar, focus: s.focus })),
    titles: titles.map(t => ({ id: t.id, en: t.en, ar: t.ar, rank: t.rank })),
    profiles: Object.fromEntries(profiles.map(p => [p.key, { req: p.req, critical: p.critical, version: p.version }])),
    employees: employees.map(e => ({ id: e.id, name: e.name, email: e.email || '', sectionId: e.section_id, titleId: e.title_id, managerId: e.manager_id })),
    interventions: interventions.map(i => ({ id: i.id, compId: i.comp_id, from: i.from_level, to: i.to_level, mode: i.mode, text: i.text, evidence: i.evidence, days: i.days, clpd: i.clpd, url: i.url })),
    idps: Object.fromEntries(idps.map(p => [p.employee_id, { ...p.doc, empId: p.employee_id, cycleId: p.cycle_id, status: p.status }])),
    pulses: pulses.map(p => ({ id: p.id, empId: p.employee_id, compId: p.comp_id, v: p.v, date: p.date, note: p.note })),
    courses: courses.map(c => ({ id: c.id, provider: c.provider, title: c.title, url: c.url || '', compIds: c.comp_ids, from: c.from_level, to: c.to_level, duration: c.duration, language: c.language })),
    cycles, demo: await setting('demo', false),
  };
}

/* Create a cycle: freeze profiles + policy, assign manager, up to three closest-grade peers, and self. */
async function createCycle({ name, sections, deadline, created }, run = q) {
  const policy = await setting('policy', defaultPolicy());
  const emps = await q('SELECT * FROM employees WHERE active'), titles = await q('SELECT * FROM titles'), profiles = await q('SELECT * FROM profiles');
  const rank = Object.fromEntries(titles.map(t => [t.id, t.rank])), prof = Object.fromEntries(profiles.map(p => [p.key, p]));
  const heads = sections.map(sid => emps.filter(e => e.section_id === sid).sort((a, b) => rank[b.title_id] - rank[a.title_id])[0]).filter(Boolean);
  const c = { id: uid('CY'), name, created: created || today(), deadline: deadline || null, sections, snapshot: { policy, profiles: {}, frozenAt: today() } };
  const asg = [];
  emps.filter(e => sections.includes(e.section_id)).forEach(e => {
    const key = e.section_id + '|' + e.title_id, p = prof[key];
    if (!p || !Object.keys(p.req).length) return;
    c.snapshot.profiles[e.id] = { key, req: p.req, critical: p.critical, version: p.version };
    const comps = Object.keys(p.req);
    let mgr = e.manager_id; if (!mgr) { const h = heads.find(h => h.id !== e.id); mgr = h && h.id; }
    const peers = emps.filter(o => o.section_id === e.section_id && o.id !== e.id && o.id !== mgr && o.manager_id !== e.id)
      .sort((a, b) => Math.abs(rank[a.title_id] - rank[e.title_id]) - Math.abs(rank[b.title_id] - rank[e.title_id])).slice(0, 3);
    const add = (raterId, role) => raterId && asg.push({ id: uid('A'), employeeId: e.id, raterId, role, comps });
    add(mgr, 'manager'); peers.forEach(p2 => add(p2.id, 'peer')); add(e.id, 'self');
  });
  await run('INSERT INTO cycles(id,name,created,deadline,sections,snapshot) VALUES ($1,$2,$3,$4,$5,$6)',
    [c.id, c.name, c.created, c.deadline, JSON.stringify(sections), JSON.stringify(c.snapshot)]);
  for (const a of asg) await run('INSERT INTO assignments(id,cycle_id,employee_id,rater_id,role,comps) VALUES ($1,$2,$3,$4,$5,$6)', [a.id, c.id, a.employeeId, a.raterId, a.role, JSON.stringify(a.comps)]);
  return { ...c, assignments: asg };
}

/* Results for a cycle (engine runs server-side, so restricted users only ever receive computed figures). */
function results(c, competencies) {
  const groupOf = Object.fromEntries(competencies.map(k => [k.id, k.group]));
  const out = {};
  for (const eid of Object.keys(c.snapshot.profiles)) {
    const levels = E.employeeLevels(c, eid);
    out[eid] = { levels, score: E.scoreProfile(levels, c.snapshot.profiles[eid], groupOf, c.snapshot.policy) };
  }
  return out;
}

/* Rater link: one per rater per cycle. Only the hash is stored; the raw token exists in the email only. */
/* Tokens are stored hashed (for lookup) and encrypted (so reminders can resend the same link). */
const linkKey = () => crypto.createHash('sha256').update('rater-link:' + (process.env.JWT_SECRET || 'dev')).digest();
function enc(t) { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', linkKey(), iv); const x = Buffer.concat([c.update(t, 'utf8'), c.final()]); return [iv, c.getAuthTag(), x].map(b => b.toString('base64url')).join('.'); }
function dec(s) { const [iv, tag, x] = s.split('.').map(b => Buffer.from(b, 'base64url')); const d = crypto.createDecipheriv('aes-256-gcm', linkKey(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(x), d.final()]).toString('utf8'); }
async function existingLink(cycleId, raterId) {
  const r = await one('SELECT token_enc FROM rater_links WHERE cycle_id=$1 AND rater_id=$2 AND expires_at > now()', [cycleId, raterId]);
  try { return r ? dec(r.token_enc) : null; } catch (e) { return null; }
}
async function raterLink(cycleId, raterId, deadline, reuse = true) {
  if (reuse) { const t = await existingLink(cycleId, raterId); if (t) return t; }
  const token = newToken();
  const exp = new Date(deadline ? Date.parse(deadline) + 30 * 864e5 : Date.now() + 90 * 864e5);
  await q('DELETE FROM rater_links WHERE cycle_id=$1 AND rater_id=$2', [cycleId, raterId]);
  await q('INSERT INTO rater_links(token_hash,cycle_id,rater_id,token_enc,expires_at) VALUES ($1,$2,$3,$4,$5)', [hash(token), cycleId, raterId, enc(token), exp]);
  return token;
}

async function audit(actor, action, entity, entityId, detail) {
  await q('INSERT INTO audit(actor,action,entity,entity_id,detail) VALUES ($1,$2,$3,$4,$5)', [actor, action, entity, entityId, detail ? JSON.stringify(detail) : null]).catch(() => {});
}

/* Courses for one competency gap: CLPD first (the Department's own programme), then others, best level match first. */
function recommend(courses, compId, actual, req) {
  const step = Math.min(3, Math.max(1, Math.floor((actual || 0) + 1e-9) + 1));
  return courses.filter(c => (c.compIds || []).includes(compId) && c.to >= Math.min(req, step) && c.from <= step)
    .sort((a, b) => (b.provider === 'CLPD') - (a.provider === 'CLPD') || Math.abs(a.to - req) - Math.abs(b.to - req)).slice(0, 4);
}

module.exports = { recommend, uid, today, hash, newToken, defaultPolicy, setting, putSetting, loadCycle, loadCycles, loadState, createCycle, results, raterLink, audit, E };
