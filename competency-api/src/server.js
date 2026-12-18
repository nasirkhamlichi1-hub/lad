'use strict';
const path = require('path');
const fs = require('fs');
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { q, one, tx, migrate, pool } = require('./db');
const D = require('./domain');
const mail = require('./mail');
const ai = require('./ai');
const { E } = D;

const VERSION = (() => { try { return fs.readFileSync(path.join(__dirname, '..', 'VERSION'), 'utf8').trim(); } catch (e) { return 'dev'; } })();
const PORT = process.env.PORT || 8080;
const PROD = process.env.NODE_ENV === 'production';
const JWT_SECRET = process.env.JWT_SECRET || (PROD ? null : 'dev-secret-change-me');
if (!JWT_SECRET) { console.error('JWT_SECRET is required in production'); process.exit(1); }
const APP_URL = () => (process.env.APP_URL || `http://localhost:${PORT}/`).replace(/#.*$/, '');
const log = (level, msg, extra) => console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...extra }));

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: { directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", 'https://cdn.jsdelivr.net'], styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'https://legal.dubai.gov.ae'], connectSrc: ["'self'"], fontSrc: ["'self'"], frameAncestors: ["'none'"], formAction: ["'self'"] } },
  crossOriginEmbedderPolicy: false,
}));
app.use(compression());
const origins = (process.env.ALLOWED_ORIGINS || 'https://nasirkhamlichi1-hub.github.io,http://localhost:8765').split(',').map(s => s.trim()).filter(Boolean);
app.use('/api', cors({ origin: (o, cb) => cb(null, !o || origins.includes(o)), maxAge: 600 }));
app.use(express.json({ limit: '4mb' }));
app.use('/api', (req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

/* ───────── helpers ───────── */
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
const bad = (msg, status = 400) => Object.assign(new Error(msg), { status, expose: true });
const str = (v, max = 500) => { if (v == null) return ''; if (typeof v !== 'string' && typeof v !== 'number') throw bad('Invalid text'); const s = String(v).trim(); if (s.length > max) throw bad('Text too long'); return s; };
const idv = v => { const s = str(v, 64); if (!/^[A-Za-z0-9_.|-]+$/.test(s)) throw bad('Invalid id'); return s; };
const lvl = v => { const n = Number(v); if (![1, 2, 3].includes(n)) throw bad('Level must be 1, 2 or 3'); return n; };
const strArr = (a, max = 40, len = 300) => { if (!Array.isArray(a) || a.length > max) throw bad('Invalid list'); return a.map(x => str(x, len)).filter(Boolean); };

/* ───────── authentication ───────── */
const ROLE_RANK = { employee: 1, head: 2, hr: 3, admin: 4 };
function sign(u) { return jwt.sign({ sub: u.id, role: u.role, emp: u.employee_id || null, name: u.name, email: u.email }, JWT_SECRET, { expiresIn: '10h' }); }
async function auth(req, res, next) {
  const h = req.get('authorization') || '';
  const t = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!t) return res.status(401).json({ error: 'Sign in required' });
  try {
    const p = jwt.verify(t, JWT_SECRET);
    const u = await one('SELECT id,email,name,role,employee_id,active FROM users WHERE id=$1', [p.sub]);
    if (!u || !u.active) return res.status(401).json({ error: 'Account disabled' });
    req.user = u; req.actor = u.email; next();
  } catch (e) { res.status(401).json({ error: 'Session expired — please sign in again' }); }
}
const need = role => (req, res, next) => ROLE_RANK[req.user.role] >= ROLE_RANK[role] ? next() : res.status(403).json({ error: 'Not permitted' });
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);
const loginLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });
const raterLimit = rateLimit({ windowMs: 60 * 1000, limit: 240, standardHeaders: true, legacyHeaders: false });
const aiLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 120, standardHeaders: true, legacyHeaders: false });

async function sendAccountEmail(user, purpose) {
  const token = D.newToken();
  const hours = purpose === 'setup' ? 24 * 7 : 2;
  await q('INSERT INTO auth_tokens(token_hash,user_id,purpose,expires_at) VALUES ($1,$2,$3,now() + ($4 || \' hours\')::interval)', [D.hash(token), user.id, purpose, String(hours)]);
  const url = `${APP_URL()}#/password/${token}`;
  const r = await mail.send({ to: user.email, kind: purpose, subject: purpose === 'setup' ? 'Your Competency Assessment account' : 'Reset your password',
    title: purpose === 'setup' ? 'Set up your account' : 'Reset your password',
    paras: purpose === 'setup' ? [`Dear ${user.name || 'colleague'},`, 'An account has been created for you on the Legal Competency Assessment & Development System. Choose your password to sign in. The link works for 7 days.']
      : ['We received a request to reset your password. The link works for 2 hours. If you did not ask for this, ignore this email.'],
    cta: { label: purpose === 'setup' ? 'Set my password' : 'Reset password', url } });
  return { ...r, url };
}

app.post('/api/auth/login', loginLimit, wrap(async (req, res) => {
  const email = str(req.body.email, 200).toLowerCase(), password = String(req.body.password || '');
  const u = await one('SELECT * FROM users WHERE lower(email)=$1', [email]);
  const fail = () => res.status(401).json({ error: 'Email or password is incorrect' });
  if (!u || !u.active || !u.password_hash) { await bcrypt.compare(password, DUMMY_HASH); return fail(); }
  if (u.locked_until && new Date(u.locked_until) > new Date()) return res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes or reset your password.' });
  if (!(await bcrypt.compare(password, u.password_hash))) {
    await q('UPDATE users SET failed_logins=failed_logins+1, locked_until=CASE WHEN failed_logins>=7 THEN now()+interval \'15 minutes\' END WHERE id=$1', [u.id]);
    return fail();
  }
  await q('UPDATE users SET failed_logins=0, locked_until=NULL, last_login=now() WHERE id=$1', [u.id]);
  await D.audit(u.email, 'login');
  res.json({ token: sign(u), user: { id: u.id, email: u.email, name: u.name, role: u.role, employeeId: u.employee_id } });
}));
app.post('/api/auth/forgot', loginLimit, wrap(async (req, res) => {
  const u = await one('SELECT * FROM users WHERE lower(email)=$1 AND active', [str(req.body.email, 200).toLowerCase()]);
  if (u) await sendAccountEmail(u, 'reset');
  res.json({ ok: true, message: 'If that address has an account, a reset link is on its way.' });
}));
app.post('/api/auth/password', loginLimit, wrap(async (req, res) => {
  const token = str(req.body.token, 200), pw = String(req.body.password || '');
  if (pw.length < 10 || !/[A-Za-z]/.test(pw) || !/[0-9]/.test(pw)) throw bad('Use at least 10 characters with letters and numbers');
  const t = await one('SELECT * FROM auth_tokens WHERE token_hash=$1 AND used_at IS NULL AND expires_at > now()', [D.hash(token)]);
  if (!t) throw bad('This link has expired or was already used. Ask for a new one.');
  await q('UPDATE users SET password_hash=$1, failed_logins=0, locked_until=NULL WHERE id=$2', [await bcrypt.hash(pw, 11), t.user_id]);
  await q('UPDATE auth_tokens SET used_at=now() WHERE user_id=$1 AND used_at IS NULL', [t.user_id]);
  const u = await one('SELECT * FROM users WHERE id=$1', [t.user_id]);
  await D.audit(u.email, 'password-set');
  res.json({ token: sign(u), user: { id: u.id, email: u.email, name: u.name, role: u.role, employeeId: u.employee_id } });
}));
app.get('/api/me', auth, (req, res) => res.json({ user: { id: req.user.id, email: req.user.email, name: req.user.name, role: req.user.role, employeeId: req.user.employee_id }, ai: ai.enabled(), email: mail.mode() }));

app.get('/api/health', wrap(async (req, res) => {
  let db = false; try { await q('SELECT 1'); db = true; } catch (e) {}
  res.status(db ? 200 : 503).json({ ok: db, db, email: mail.mode(), ai: ai.enabled(), version: VERSION });
}));

/* ───────── HR: full state + sync ───────── */
app.get('/api/state', auth, need('hr'), wrap(async (req, res) => res.json(await D.loadState())));

const COLLECTIONS = {
  competencies: {
    up: (x, r) => r('INSERT INTO competencies(id,group_id,en,ar,def,levels,updated_at) VALUES ($1,$2,$3,$4,$5,$6,now()) ON CONFLICT (id) DO UPDATE SET group_id=$2,en=$3,ar=$4,def=$5,levels=$6,updated_at=now()',
      [idv(x.id), idv(x.group), str(x.en, 200) || (() => { throw bad('Competency name is required'); })(), str(x.ar, 200), str(x.def, 2000),
        JSON.stringify({ 1: strArr(x.levels?.[1] || []), 2: strArr(x.levels?.[2] || []), 3: strArr(x.levels?.[3] || []) })]),
    del: (id, r) => r('DELETE FROM competencies WHERE id=$1', [idv(id)]) },
  sections: {
    up: (x, r) => r('INSERT INTO sections(id,dept,en,ar,focus) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (id) DO UPDATE SET dept=$2,en=$3,ar=$4,focus=$5',
      [idv(x.id), str(x.dept, 200), str(x.en, 200), str(x.ar, 200), JSON.stringify((x.focus || []).map(idv))]),
    del: (id, r) => r('DELETE FROM sections WHERE id=$1', [idv(id)]) },
  titles: {
    up: (x, r) => r('INSERT INTO titles(id,en,ar,rank) VALUES ($1,$2,$3,$4) ON CONFLICT (id) DO UPDATE SET en=$2,ar=$3,rank=$4', [idv(x.id), str(x.en, 200), str(x.ar, 200), Math.max(1, Math.min(50, +x.rank || 1))]),
    del: (id, r) => r('DELETE FROM titles WHERE id=$1', [idv(id)]) },
  profiles: {
    up: (x, r) => { const req = {}; for (const [k, v] of Object.entries(x.req || {})) req[idv(k)] = lvl(v);
      return r('INSERT INTO profiles(key,req,critical,version,updated_at) VALUES ($1,$2,$3,$4,now()) ON CONFLICT (key) DO UPDATE SET req=$2,critical=$3,version=profiles.version+1,updated_at=now()',
        [idv(x.id), JSON.stringify(req), JSON.stringify((x.critical || []).map(idv).filter(c => req[c])), +x.version || 1]); },
    del: (id, r) => r('DELETE FROM profiles WHERE key=$1', [idv(id)]) },
  employees: {
    up: (x, r) => { const email = str(x.email, 200); if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Invalid email: ' + email);
      return r('INSERT INTO employees(id,name,email,section_id,title_id,manager_id,active,updated_at) VALUES ($1,$2,$3,$4,$5,$6,true,now()) ON CONFLICT (id) DO UPDATE SET name=$2,email=$3,section_id=$4,title_id=$5,manager_id=$6,active=true,updated_at=now()',
        [idv(x.id), str(x.name, 200) || (() => { throw bad('Employee name is required'); })(), email || null, x.sectionId ? idv(x.sectionId) : null, x.titleId ? idv(x.titleId) : null, x.managerId ? idv(x.managerId) : null]); },
    del: (id, r) => r('UPDATE employees SET active=false, updated_at=now() WHERE id=$1', [idv(id)]) },
  interventions: {
    up: (x, r) => { if (!['70', '20', '10'].includes(String(x.mode))) throw bad('Invalid intervention type');
      return r('INSERT INTO interventions(id,comp_id,from_level,to_level,mode,text,evidence,days,clpd,url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (id) DO UPDATE SET comp_id=$2,from_level=$3,to_level=$4,mode=$5,text=$6,evidence=$7,days=$8,clpd=$9,url=$10',
        [idv(x.id), idv(x.compId), lvl(x.from), lvl(x.to), String(x.mode), str(x.text, 1000) || (() => { throw bad('Activity text is required'); })(), str(x.evidence, 500), Math.max(1, Math.min(730, +x.days || 90)), !!x.clpd, x.url ? str(x.url, 500) : null]); },
    del: (id, r) => r('DELETE FROM interventions WHERE id=$1', [idv(id)]) },
  courses: {
    up: (x, r) => { const url = x.url ? str(x.url, 600) : ''; if (url && !/^https:\/\//.test(url)) throw bad('Course links must start with https://');
      return r('INSERT INTO courses(id,provider,title,url,comp_ids,from_level,to_level,duration,language,updated_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,now()) ON CONFLICT (id) DO UPDATE SET provider=$2,title=$3,url=$4,comp_ids=$5,from_level=$6,to_level=$7,duration=$8,language=$9,updated_at=now()',
        [idv(x.id), str(x.provider, 80) || 'Other', str(x.title, 300) || (() => { throw bad('Course title is required'); })(), url || null, JSON.stringify((x.compIds || []).map(idv)), lvl(x.from || 1), lvl(x.to || 3), str(x.duration, 40), str(x.language, 10) || 'EN']); },
    del: (id, r) => r('DELETE FROM courses WHERE id=$1', [idv(id)]) },
  idps: {
    up: (x, r) => { if (!['draft', 'agreed'].includes(x.status)) throw bad('Invalid plan status');
      const doc = { created: str(x.created, 20), agreedAt: x.agreedAt ? str(x.agreedAt, 20) : null, agreedByEmployee: !!x.agreedByEmployee, agreedByManager: !!x.agreedByManager,
        items: (x.items || []).slice(0, 12).map(it => ({ compId: idv(it.compId), current: +it.current || 0, target: lvl(it.target), priority: +it.priority || null, stage: str(it.stage, 20),
          mentorId: it.mentorId ? idv(it.mentorId) : null, due: str(it.due, 20), narrative: str(it.narrative, 2000),
          actions: (it.actions || []).slice(0, 12).map(a => ({ mode: str(a.mode, 4), text: str(a.text, 1000), evidence: str(a.evidence, 500), clpd: !!a.clpd, done: !!a.done })) })) };
      return r('INSERT INTO idps(employee_id,cycle_id,status,doc,updated_at) VALUES ($1,$2,$3,$4,now()) ON CONFLICT (employee_id) DO UPDATE SET cycle_id=$2,status=$3,doc=$4,updated_at=now()',
        [idv(x.id), x.cycleId ? idv(x.cycleId) : null, x.status, JSON.stringify(doc)]); },
    del: (id, r) => r('DELETE FROM idps WHERE employee_id=$1', [idv(id)]) },
};
app.post('/api/sync', auth, need('hr'), wrap(async (req, res) => {
  const ops = Array.isArray(req.body.ops) ? req.body.ops : [];
  if (ops.length > 3000) throw bad('Too many changes in one request');
  await tx(async t => {
    for (const op of ops) {
      if (op.collection === 'policy') {
        const p = op.value || {}, w = p.sourceWeights || {};
        if (Math.abs((+w.manager || 0) + (+w.peer || 0) + (+w.self || 0) - 1) > 0.001) throw bad('Rater weights must add up to 100%');
        await t.q('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', ['policy', JSON.stringify({ ...D.defaultPolicy(), ...p })]);
        continue;
      }
      if (op.collection === 'groups') { await t.q('INSERT INTO settings(key,value) VALUES ($1,$2) ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=now()', ['groups', JSON.stringify((op.value || []).map(g => ({ id: idv(g.id), en: str(g.en, 200), ar: str(g.ar, 200) })))]); continue; }
      const C = COLLECTIONS[op.collection]; if (!C) throw bad('Unknown collection ' + op.collection);
      if (op.delete) await C.del(op.id, t.q); else await C.up({ ...op.value, id: op.id }, t.q);
    }
  });
  const summary = {}; ops.forEach(o => summary[o.collection] = (summary[o.collection] || 0) + 1);
  if (ops.length) await D.audit(req.actor, 'update', 'config', null, summary);
  res.json({ ok: true, applied: ops.length });
}));

/* ───────── HR: cycles ───────── */
const cycleOr404 = async id => { const c = await D.loadCycle(idv(id)); if (!c) throw bad('Cycle not found', 404); return c; };
app.post('/api/cycles', auth, need('hr'), wrap(async (req, res) => {
  const sections = (req.body.sections || []).map(idv); if (!sections.length) throw bad('Choose at least one section');
  const deadline = req.body.deadline ? str(req.body.deadline, 10) : null; if (deadline && !/^\d{4}-\d{2}-\d{2}$/.test(deadline)) throw bad('Invalid deadline');
  const c = await tx(t => D.createCycle({ name: str(req.body.name, 200) || 'Assessment', sections, deadline }, t.q));
  await D.audit(req.actor, 'create', 'cycle', c.id, { name: c.name, sections, assignments: c.assignments.length });
  res.json({ id: c.id });
}));
app.delete('/api/cycles/:id', auth, need('admin'), wrap(async (req, res) => {
  const c = await cycleOr404(req.params.id); if (c.status === 'approved') throw bad('Approved cycles are part of the record and cannot be deleted');
  await q('DELETE FROM cycles WHERE id=$1', [c.id]); await D.audit(req.actor, 'delete', 'cycle', c.id, { name: c.name }); res.json({ ok: true });
}));
app.post('/api/cycles/:id/assignments', auth, need('hr'), wrap(async (req, res) => {
  const c = await cycleOr404(req.params.id); if (c.status === 'approved') throw bad('Cycle is approved');
  const employeeId = idv(req.body.employeeId), raterId = idv(req.body.raterId), role = ['manager', 'peer', 'self'].includes(req.body.role) ? req.body.role : 'peer';
  const p = c.snapshot.profiles[employeeId]; if (!p) throw bad('Employee is not in this cycle');
  if (c.assignments.some(a => a.employeeId === employeeId && a.raterId === raterId)) throw bad('Already assigned');
  const id = D.uid('A');
  await q('INSERT INTO assignments(id,cycle_id,employee_id,rater_id,role,comps) VALUES ($1,$2,$3,$4,$5,$6)', [id, c.id, employeeId, raterId, role, JSON.stringify(Object.keys(p.req))]);
  await D.audit(req.actor, 'assign', 'cycle', c.id, { employeeId, raterId, role }); res.json({ id });
}));
app.delete('/api/assignments/:id', auth, need('hr'), wrap(async (req, res) => {
  const a = await one('SELECT a.*, r.submitted FROM assignments a LEFT JOIN responses r ON r.assignment_id=a.id WHERE a.id=$1', [idv(req.params.id)]);
  if (!a) throw bad('Not found', 404); if (a.submitted) throw bad('Submitted assessments cannot be removed');
  await q('DELETE FROM assignments WHERE id=$1', [a.id]); await D.audit(req.actor, 'unassign', 'cycle', a.cycle_id, { assignment: a.id }); res.json({ ok: true });
}));
app.post('/api/cycles/:id/link', auth, need('hr'), wrap(async (req, res) => {
  const c = await cycleOr404(req.params.id), rid = idv(req.body.raterId);
  if (!c.assignments.some(a => a.raterId === rid)) throw bad('That person has no assessments in this cycle');
  const token = await D.raterLink(c.id, rid, c.deadline, req.body.renew !== true);
  await D.audit(req.actor, req.body.renew ? 'renew-link' : 'view-link', 'cycle', c.id, { raterId: rid });
  res.json({ url: `${APP_URL()}#/r/${token}` });
}));

async function inviteRaters(c, raterIds, kind) {
  const emps = Object.fromEntries((await q('SELECT id,name,email FROM employees')).map(e => [e.id, e]));
  const out = { sent: 0, failed: [] };
  for (const rid of raterIds) {
    const mine = c.assignments.filter(a => a.raterId === rid), open = mine.filter(a => !(c.responses[a.id] && c.responses[a.id].submitted));
    if (!open.length) continue;
    const e = emps[rid] || { name: rid }; const token = await D.raterLink(c.id, rid, c.deadline);
    const url = `${APP_URL()}#/r/${token}`;
    const r = await mail.send({ to: e.email, kind, subject: (kind === 'reminder' ? 'Reminder: ' : '') + c.name,
      title: kind === 'reminder' ? 'A reminder about your assessments' : 'You are invited to take part',
      paras: [`Dear ${e.name},`, kind === 'reminder'
        ? `You still have ${open.length} assessment${open.length > 1 ? 's' : ''} to complete for ${c.name}${c.deadline ? ', due ' + c.deadline : ''}.`
        : `You have ${open.length} assessment${open.length > 1 ? 's' : ''} to complete for ${c.name}${c.deadline ? ' by ' + c.deadline : ''}. It takes about 4 minutes per person.`,
        'Your answers save as you go, and other raters cannot see them. Rate only what you have observed.'],
      cta: { label: 'Open my assessments', url } });
    await q(`UPDATE rater_links SET ${kind === 'reminder' ? 'last_reminded' : 'invited_at'}=now() WHERE cycle_id=$1 AND rater_id=$2`, [c.id, rid]);
    if (r.ok) out.sent++; else out.failed.push({ raterId: rid, name: e.name, email: e.email || '', error: r.error, url });
  }
  return out;
}
app.post('/api/cycles/:id/invite', auth, need('hr'), wrap(async (req, res) => {
  const c = await cycleOr404(req.params.id); if (c.status === 'approved') throw bad('Cycle is approved');
  const ids = Array.isArray(req.body.raterIds) && req.body.raterIds.length ? req.body.raterIds.map(idv) : [...new Set(c.assignments.map(a => a.raterId))];
  const out = await inviteRaters(c, ids, req.body.reminder ? 'reminder' : 'invite');
  await D.audit(req.actor, req.body.reminder ? 'remind' : 'invite', 'cycle', c.id, { sent: out.sent, failed: out.failed.length });
  res.json(out);
}));
app.post('/api/cycles/:id/approve', auth, need('hr'), wrap(async (req, res) => {
  const c = await cycleOr404(req.params.id);
  await q("UPDATE cycles SET status='approved', approved_at=current_date, approved_by=$2 WHERE id=$1", [c.id, req.actor]);
  await D.audit(req.actor, 'approve', 'cycle', c.id, { name: c.name }); res.json({ ok: true });
}));
app.post('/api/pulses', auth, need('head'), wrap(async (req, res) => {
  const eid = idv(req.body.employeeId);
  await canSee(req.user, eid);
  const v = Number(req.body.v); if (!(v >= 0.5 && v <= 3)) throw bad('Invalid level');
  await q('INSERT INTO pulses(employee_id,comp_id,v,by_user,note) VALUES ($1,$2,$3,$4,$5)', [eid, idv(req.body.compId), v, req.user.id, str(req.body.note, 1000)]);
  await D.audit(req.actor, 'pulse', 'employee', eid, { compId: req.body.compId, v }); res.json({ ok: true });
}));

/* ───────── rater portal (token links; no account needed) ───────── */
async function raterCtx(token) {
  const l = await one('SELECT * FROM rater_links WHERE token_hash=$1', [D.hash(String(token || ''))]);
  if (!l) throw bad('This link is not valid. Please use the latest link from your email.', 404);
  if (new Date(l.expires_at) < new Date()) throw bad('This link has expired. Please contact HR.', 410);
  const c = await D.loadCycle(l.cycle_id);
  await q('UPDATE rater_links SET last_used=now() WHERE token_hash=$1', [l.token_hash]);
  return { l, c, mine: c.assignments.filter(a => a.raterId === l.rater_id) };
}
app.get('/api/rate/:token', raterLimit, wrap(async (req, res) => {
  const { l, c, mine } = await raterCtx(req.params.token);
  const st = await D.loadState(), emp = Object.fromEntries(st.employees.map(e => [e.id, e]));
  const title = id => (st.titles.find(t => t.id === id) || {}).en || '', sec = id => (st.sections.find(s => s.id === id) || {}).en || '';
  const ids = [...new Set(mine.flatMap(a => a.comps))], pol = c.snapshot.policy;
  res.json({ c: { id: c.id, name: c.name, deadline: c.deadline, closed: c.status === 'approved' }, r: { id: l.rater_id, name: (emp[l.rater_id] || {}).name || '' },
    scale: pol.scale, ai: ai.enabled(), hr: pol.hrEmail,
    g: Object.fromEntries(st.groups.map(g => [g.id, [g.en, g.ar]])),
    k: Object.fromEntries(ids.map(id => { const x = st.competencies.find(k => k.id === id) || { en: id, ar: '', def: '', levels: { 1: [], 2: [], 3: [] }, group: '' }; return [id, [x.en, x.ar, x.def, x.levels[1], x.levels[2], x.levels[3], x.group]]; })),
    i: mine.map(a => { const e = emp[a.employeeId] || { name: '(former employee)' }, r = c.responses[a.id];
      return { a: a.id, e: e.name, t: title(e.titleId), s: sec(e.sectionId), role: a.role, submitted: !!(r && r.submitted),
        answers: r ? r.items : {}, comps: a.comps.map(k => [k, pol.showReqToRaters ? c.snapshot.profiles[a.employeeId].req[k] : null]) }; }) });
}));
app.put('/api/rate/:token/answer', raterLimit, wrap(async (req, res) => {
  const { c, mine } = await raterCtx(req.params.token);
  if (c.status === 'approved') throw bad('This assessment cycle is closed');
  const a = mine.find(x => x.id === req.body.a); if (!a) throw bad('Not your assessment', 403);
  const k = idv(req.body.k); if (!a.comps.includes(k)) throw bad('Competency not in this assessment');
  const cur = await one('SELECT * FROM responses WHERE assignment_id=$1', [a.id]);
  if (cur && cur.submitted) throw bad('Already submitted');
  const items = cur ? cur.items : {}, prev = items[k] || {};
  const item = { ...prev };
  if ('v' in req.body) { const v = req.body.v; if (v !== null && !c.snapshot.policy.scale.includes(Number(v))) throw bad('Invalid rating'); item.v = v === null ? null : Number(v); }
  if ('note' in req.body) item.note = str(req.body.note, 3000);
  items[k] = item;
  await q('INSERT INTO responses(assignment_id,items,updated_at) VALUES ($1,$2,now()) ON CONFLICT (assignment_id) DO UPDATE SET items=$2, updated_at=now()', [a.id, JSON.stringify(items)]);
  res.json({ ok: true });
}));
app.post('/api/rate/:token/submit', raterLimit, wrap(async (req, res) => {
  const { l, c, mine } = await raterCtx(req.params.token);
  if (c.status === 'approved') throw bad('This assessment cycle is closed');
  const a = mine.find(x => x.id === req.body.a); if (!a) throw bad('Not your assessment', 403);
  const cur = await one('SELECT * FROM responses WHERE assignment_id=$1', [a.id]);
  const missing = a.comps.filter(k => !cur || !cur.items[k] || !('v' in cur.items[k]));
  if (missing.length) throw bad(`${missing.length} competenc${missing.length > 1 ? 'ies are' : 'y is'} still unrated`);
  await q('UPDATE responses SET submitted=true, submitted_at=now() WHERE assignment_id=$1', [a.id]);
  await D.audit('rater:' + l.rater_id, 'submit', 'assignment', a.id, { cycle: c.id }); res.json({ ok: true });
}));
app.post('/api/rate/:token/coach', aiLimit, wrap(async (req, res) => {
  const { mine, c } = await raterCtx(req.params.token);
  const a = mine.find(x => x.id === req.body.a); if (!a) throw bad('Not your assessment', 403);
  const k = (await D.loadState()).competencies.find(x => x.id === req.body.k); if (!k) throw bad('Unknown competency');
  const comment = str(req.body.comment, 3000); if (comment.length < 8) throw bad('Write a sentence or two first');
  res.json(await ai.coach({ competency: k.en, levels: k.levels, rating: req.body.rating ?? null, comment, role: a.role }));
}));

/* ───────── employee & section-head views (computed server-side) ───────── */
async function canSee(user, eid) {
  if (ROLE_RANK[user.role] >= ROLE_RANK.hr) return true;
  if (user.employee_id === eid) return true;
  if (user.role === 'head') {
    const me = await one('SELECT * FROM employees WHERE id=$1', [user.employee_id]), e = await one('SELECT * FROM employees WHERE id=$1', [eid]);
    if (me && e && (e.manager_id === me.id || e.section_id === me.section_id)) return true;
  }
  throw bad('Not permitted', 403);
}
async function personView(eid, viewer) {
  const st = await D.loadState();
  const e = st.employees.find(x => x.id === eid); if (!e) throw bad('Employee not found', 404);
  const approved = st.cycles.filter(c => c.status === 'approved' && c.snapshot.profiles[eid]);
  const isHR = ROLE_RANK[viewer.role] >= ROLE_RANK.hr;
  const usable = isHR ? st.cycles.filter(c => c.snapshot.profiles[eid]) : approved;
  const c = usable[usable.length - 1];
  const comp = id => st.competencies.find(k => k.id === id) || { en: id, ar: '', group: '' };
  const base = { employee: { id: e.id, name: e.name, title: (st.titles.find(t => t.id === e.titleId) || {}).en, section: (st.sections.find(s => s.id === e.sectionId) || {}).en },
    groups: st.groups, ai: ai.enabled() };
  if (!c) return { ...base, cycle: null };
  const R = D.results(c, st.competencies), x = R[eid], pol = c.snapshot.policy;
  const rows = x.score.rows.map(r => { const L = x.levels[r.compId] || {}, k = comp(r.compId);
    return { ...r, en: k.en, ar: k.ar, group: k.group, def: k.def, levels: k.levels, courses: r.shortage > 0 ? D.recommend(st.courses, r.compId, r.actual, r.req) : [], src: L.src ? { manager: L.src.manager, self: L.src.self, peer: (L.peer || []).length >= pol.minPeers ? L.src.peer : null, peerCount: (L.peer || []).length } : null }; });
  const rank = (st.titles.find(t => t.id === e.titleId) || {}).rank || 0;
  const readiness = st.titles.filter(t => t.rank >= rank).sort((a, b) => a.rank - b.rank).map(t => { const p = st.profiles[e.sectionId + '|' + t.id]; if (!p) return null;
    const s = E.scoreProfile(x.levels, p, Object.fromEntries(st.competencies.map(k => [k.id, k.group])), pol);
    return { title: t.en, current: t.id === e.titleId, fit: s.fit, unassessed: s.total - s.assessed }; }).filter(Boolean);
  const history = usable.map(cy => { const rr = D.results(cy, st.competencies)[eid]; return { name: cy.name, fit: rr ? rr.score.fit : null }; });
  const idp = st.idps[eid] || null;
  if (idp) idp.items.forEach(it => { it.mentor = it.mentorId ? (st.employees.find(m => m.id === it.mentorId) || {}).name : null; it.en = comp(it.compId).en; it.ar = comp(it.compId).ar; });
  return { ...base, cycle: { id: c.id, name: c.name, approved: c.status === 'approved' }, score: { fit: x.score.fit, assessed: x.score.assessed, total: x.score.total, gaps: x.score.gaps, criticalGaps: x.score.criticalGaps },
    rows, readiness, history, idp, pulses: st.pulses.filter(p => p.empId === eid) };
}
app.get('/api/my', auth, wrap(async (req, res) => {
  if (!req.user.employee_id) return res.json({ employee: null });
  const v = await personView(req.user.employee_id, req.user);
  if (req.user.role === 'head' || ROLE_RANK[req.user.role] >= ROLE_RANK.hr) {
    const me = await one('SELECT * FROM employees WHERE id=$1', [req.user.employee_id]);
    const team = await q('SELECT id,name,title_id FROM employees WHERE active AND id<>$1 AND (manager_id=$1 OR section_id=$2) ORDER BY name', [me.id, me.section_id]);
    const st = await D.loadState(); const c = st.cycles.filter(x => x.status === 'approved').pop();
    const R = c ? D.results(c, st.competencies) : {};
    v.team = team.map(t => ({ id: t.id, name: t.name, title: (st.titles.find(x => x.id === t.title_id) || {}).en, fit: R[t.id] ? R[t.id].score.fit : null, criticalGaps: R[t.id] ? R[t.id].score.criticalGaps : null, plan: st.idps[t.id] ? st.idps[t.id].status : null }));
  }
  res.json(v);
}));
app.get('/api/people/:id', auth, wrap(async (req, res) => { const eid = idv(req.params.id); await canSee(req.user, eid); res.json(await personView(eid, req.user)); }));
app.post('/api/people/:id/idp', auth, wrap(async (req, res) => {
  const eid = idv(req.params.id); await canSee(req.user, eid);
  const row = await one('SELECT * FROM idps WHERE employee_id=$1', [eid]); if (!row) throw bad('No plan yet', 404);
  const doc = row.doc, isSelf = req.user.employee_id === eid;
  if (req.body.action === 'agree') { if (isSelf) doc.agreedByEmployee = true; else doc.agreedByManager = true; }
  else if (req.body.action === 'toggle') { const it = doc.items[+req.body.i], a = it && it.actions[+req.body.j]; if (!a) throw bad('Not found'); a.done = !!req.body.done; }
  else throw bad('Unknown action');
  let status = row.status;
  if (doc.agreedByEmployee && doc.agreedByManager && status === 'draft') { status = 'agreed'; doc.agreedAt = D.today(); }
  await q('UPDATE idps SET doc=$2, status=$3, updated_at=now() WHERE employee_id=$1', [eid, JSON.stringify(doc), status]);
  await D.audit(req.actor, 'idp-' + req.body.action, 'employee', eid); res.json({ ok: true, status });
}));

/* ───────── AI ───────── */
app.post('/api/ai/synthesis/:id', auth, aiLimit, wrap(async (req, res) => {
  const eid = idv(req.params.id); await canSee(req.user, eid);
  const st = await D.loadState(); const usable = st.cycles.filter(c => c.snapshot.profiles[eid] && (c.status === 'approved' || ROLE_RANK[req.user.role] >= ROLE_RANK.hr));
  const c = usable.pop(); if (!c) throw bad('No results yet');
  const x = D.results(c, st.competencies)[eid], e = st.employees.find(y => y.id === eid);
  const notes = {}; c.assignments.filter(a => a.employeeId === eid).forEach(a => { const r = c.responses[a.id]; if (r && r.submitted) Object.entries(r.items).forEach(([k, v]) => { if (v.note) (notes[k] = notes[k] || []).push(v.note); }); });
  const rows = x.score.rows.map(r => ({ competency: (st.competencies.find(k => k.id === r.compId) || {}).en, required: r.req, assessed: r.status === 'assessed' ? +r.actual.toFixed(2) : 'unassessed', comments: notes[r.compId] || [] }));
  res.json(await ai.synthesise({ name: e.name, title: (st.titles.find(t => t.id === e.titleId) || {}).en, rows }));
}));
app.post('/api/ai/ask', auth, need('hr'), aiLimit, wrap(async (req, res) => {
  const question = str(req.body.question, 500); if (question.length < 5) throw bad('Ask a question');
  const st = await D.loadState(); const c = st.cycles.find(x => x.id === req.body.cycleId) || st.cycles[st.cycles.length - 1]; if (!c) throw bad('No cycle yet');
  const R = D.results(c, st.competencies), comp = id => (st.competencies.find(k => k.id === id) || {}).en;
  const data = { cycle: c.name, approved: c.status === 'approved', people: Object.entries(R).map(([eid, x]) => { const e = st.employees.find(y => y.id === eid) || {};
    return { name: e.name, section: (st.sections.find(s => s.id === e.sectionId) || {}).en, title: (st.titles.find(t => t.id === e.titleId) || {}).en, fit: x.score.fit && +x.score.fit.toFixed(3),
      gaps: x.score.rows.filter(r => r.shortage > 0).map(r => ({ c: comp(r.compId), req: r.req, act: +r.actual.toFixed(2), critical: r.critical })),
      strengths: x.score.rows.filter(r => r.status === 'assessed' && r.actual >= 2.75).map(r => comp(r.compId)), unassessed: x.score.total - x.score.assessed }; }) };
  const answer = await ai.analyst({ question, data });
  await D.audit(req.actor, 'ai-ask', 'cycle', c.id, { question }); res.json({ answer });
}));

/* ───────── admin: users, audit, email log, demo ───────── */
app.get('/api/users', auth, need('admin'), wrap(async (req, res) => res.json(await q('SELECT id,email,name,role,employee_id,active,last_login,(password_hash IS NOT NULL) AS has_password,created_at FROM users ORDER BY role DESC, name'))));
app.post('/api/users', auth, need('admin'), wrap(async (req, res) => {
  const email = str(req.body.email, 200).toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Invalid email');
  const role = req.body.role; if (!ROLE_RANK[role]) throw bad('Invalid role');
  if (await one('SELECT 1 FROM users WHERE lower(email)=$1', [email])) throw bad('That email already has an account');
  const u = await one('INSERT INTO users(email,name,role,employee_id) VALUES ($1,$2,$3,$4) RETURNING *', [email, str(req.body.name, 200), role, req.body.employeeId ? idv(req.body.employeeId) : null]);
  const r = await sendAccountEmail(u, 'setup'); await D.audit(req.actor, 'create-user', 'user', String(u.id), { email, role });
  res.json({ id: u.id, emailed: r.ok, setupUrl: r.ok ? undefined : r.url });
}));
app.put('/api/users/:id', auth, need('admin'), wrap(async (req, res) => {
  const id = +req.params.id; if (id === req.user.id && req.body.active === false) throw bad('You cannot disable your own account');
  const role = req.body.role && ROLE_RANK[req.body.role] ? req.body.role : null;
  await q('UPDATE users SET role=COALESCE($2,role), active=COALESCE($3,active), employee_id=COALESCE($4,employee_id) WHERE id=$1', [id, role, typeof req.body.active === 'boolean' ? req.body.active : null, req.body.employeeId ? idv(req.body.employeeId) : null]);
  await D.audit(req.actor, 'update-user', 'user', String(id), req.body); res.json({ ok: true });
}));
app.post('/api/users/:id/invite', auth, need('admin'), wrap(async (req, res) => {
  const u = await one('SELECT * FROM users WHERE id=$1', [+req.params.id]); if (!u) throw bad('Not found', 404);
  const r = await sendAccountEmail(u, u.password_hash ? 'reset' : 'setup'); res.json({ emailed: r.ok, setupUrl: r.ok ? undefined : r.url });
}));
app.post('/api/users/provision', auth, need('admin'), wrap(async (req, res) => {
  const emps = await q('SELECT e.*, t.rank FROM employees e LEFT JOIN titles t ON t.id=e.title_id WHERE e.active AND e.email IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE lower(u.email)=lower(e.email))');
  const maxRank = {}; (await q('SELECT e.section_id, max(t.rank) m FROM employees e JOIN titles t ON t.id=e.title_id WHERE e.active GROUP BY e.section_id')).forEach(r => maxRank[r.section_id] = r.m);
  let n = 0, emailed = 0;
  for (const e of emps) {
    const role = e.rank && e.rank === maxRank[e.section_id] ? 'head' : 'employee';
    const u = await one('INSERT INTO users(email,name,role,employee_id) VALUES ($1,$2,$3,$4) RETURNING *', [e.email.toLowerCase(), e.name, role, e.id]); n++;
    if (req.body.send) { const r = await sendAccountEmail(u, 'setup'); if (r.ok) emailed++; }
  }
  await D.audit(req.actor, 'provision-users', 'user', null, { created: n, emailed }); res.json({ created: n, emailed });
}));
app.get('/api/audit', auth, need('hr'), wrap(async (req, res) => res.json(await q('SELECT * FROM audit ORDER BY id DESC LIMIT $1', [Math.min(1000, +req.query.limit || 200)]))));
app.get('/api/email-log', auth, need('hr'), wrap(async (req, res) => res.json(await q('SELECT * FROM email_log ORDER BY id DESC LIMIT 200'))));
app.post('/api/admin/clear-demo', auth, need('admin'), wrap(async (req, res) => {
  await tx(async t => { for (const s of ['DELETE FROM cycles', 'DELETE FROM idps', 'DELETE FROM pulses', 'UPDATE employees SET active=false']) await t.q(s);
    await t.q("INSERT INTO settings(key,value) VALUES ('demo','false') ON CONFLICT (key) DO UPDATE SET value='false'"); });
  await D.audit(req.actor, 'clear-demo'); res.json({ ok: true });
}));

/* ───────── front end (same origin) ───────── */
const WEB = [path.join(__dirname, '..', 'public'), path.join(__dirname, '..', '..', 'competency')].find(p => fs.existsSync(path.join(p, 'index.html')));
if (WEB) {
  app.get('/config.js', (req, res) => res.type('js').set('Cache-Control', 'no-store').send(`window.LCAD_API='';`));
  app.use(express.static(WEB, { index: 'index.html', maxAge: '5m', setHeaders: (res, p) => { if (p.endsWith('.html')) res.set('Cache-Control', 'no-store'); } }));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || (err.type === 'entity.parse.failed' ? 400 : 500);
  if (status >= 500) log('error', err.message, { path: req.path, stack: err.stack });
  res.status(status).json({ error: status >= 500 && !err.expose ? 'Something went wrong. Please try again.' : err.message });
});

/* ───────── automatic reminders: hourly check, once a day per rater ───────── */
async function reminderSweep() {
  try {
    const cycles = await q("SELECT id, deadline, snapshot FROM cycles WHERE status='open' AND deadline IS NOT NULL");
    for (const row of cycles) {
      const pol = row.snapshot.policy || {}, rem = pol.reminders || { enabled: true, daysBefore: [7, 3, 1] };
      if (!rem.enabled) continue;
      const days = Math.ceil((Date.parse(row.deadline) - Date.now()) / 864e5);
      if (!rem.daysBefore.includes(days) && !(days <= 0 && days > -3)) continue;
      const c = await D.loadCycle(row.id);
      const due = (await q("SELECT rater_id FROM rater_links WHERE cycle_id=$1 AND invited_at IS NOT NULL AND (last_reminded IS NULL OR last_reminded < now() - interval '20 hours')", [c.id])).map(r => r.rater_id);
      if (!due.length) continue;
      const out = await inviteRaters(c, due, 'reminder');
      if (out.sent || out.failed.length) await D.audit('system', 'auto-remind', 'cycle', c.id, { days, sent: out.sent, failed: out.failed.length });
    }
  } catch (e) { log('error', 'reminder sweep failed', { err: e.message }); }
}

async function bootstrap() {
  await migrate();
  if (process.env.SEED_ON_EMPTY && !(await one('SELECT 1 FROM competencies LIMIT 1'))) await require('../scripts/seed').seed({ demo: process.env.SEED_ON_EMPTY === 'demo' });
  const admin = process.env.BOOTSTRAP_ADMIN_EMAIL;
  if (admin && !(await one("SELECT 1 FROM users WHERE role='admin'"))) {
    const u = await one("INSERT INTO users(email,name,role) VALUES ($1,$2,'admin') RETURNING *", [admin.toLowerCase(), process.env.BOOTSTRAP_ADMIN_NAME || 'Administrator']);
    const r = await sendAccountEmail(u, 'setup');
    log('info', 'bootstrap admin created', { email: admin, emailed: r.ok, setupUrl: r.ok ? undefined : r.url });
  }
}
if (require.main === module) {
  mail.init();
  bootstrap().then(() => {
    app.listen(PORT, () => log('info', 'listening', { port: PORT, email: mail.mode(), ai: ai.enabled(), web: !!WEB }));
    setInterval(reminderSweep, 60 * 60 * 1000); setTimeout(reminderSweep, 60 * 1000);
  }).catch(e => { log('error', 'startup failed', { err: e.message }); process.exit(1); });
  process.on('SIGTERM', () => pool.end().finally(() => process.exit(0)));
}
module.exports = { app, bootstrap, sendAccountEmail };
