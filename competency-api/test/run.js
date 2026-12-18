'use strict';
/* End-to-end API test against a real PostgreSQL database (DATABASE_URL). */
process.env.JWT_SECRET = 'test-secret'; process.env.APP_URL = 'http://test/';
const assert = require('assert');
const { app, bootstrap, sendAccountEmail } = require('../src/server');
const { q, one, pool } = require('../src/db');
const D = require('../src/domain');
let base, ok = 0;
const t = async (name, fn) => { try { await fn(); ok++; console.log('  ✓', name); } catch (e) { console.error('  ✗', name, '\n   ', e.message); process.exitCode = 1; } };
async function call(method, p, body, token) {
  const r = await fetch(base + p, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({})); return { status: r.status, body: j };
}
(async () => {
  for (const s of ['DROP SCHEMA public CASCADE', 'CREATE SCHEMA public']) await q(s);
  process.env.SEED_ON_EMPTY = 'demo'; process.env.BOOTSTRAP_ADMIN_EMAIL = 'admin@test.ae';
  await bootstrap();
  const srv = app.listen(0); base = `http://127.0.0.1:${srv.address().port}`;
  let admin, hrTok, rTok, empTok;

  await t('health', async () => { const r = await call('GET', '/api/health'); assert.equal(r.status, 200); assert.equal(r.body.db, true); });
  await t('state needs sign-in', async () => assert.equal((await call('GET', '/api/state')).status, 401));
  await t('admin sets password from setup link and signs in', async () => {
    const u = await one("SELECT * FROM users WHERE email='admin@test.ae'"); const { url } = await sendAccountEmail(u, 'setup');
    const token = url.split('#/password/')[1];
    assert.equal((await call('POST', '/api/auth/password', { token, password: 'short' })).status, 400);
    const r = await call('POST', '/api/auth/password', { token, password: 'Str0ngPassword!' }); assert.equal(r.status, 200); admin = r.body.token;
    assert.equal((await call('POST', '/api/auth/password', { token, password: 'Str0ngPassword!2' })).status, 400, 'token single use');
    const l = await call('POST', '/api/auth/login', { email: 'ADMIN@test.ae', password: 'Str0ngPassword!' }); assert.equal(l.status, 200); hrTok = l.body.token;
    assert.equal((await call('POST', '/api/auth/login', { email: 'admin@test.ae', password: 'wrong' })).status, 401);
  });
  let st;
  await t('HR state loads with demo data', async () => { const r = await call('GET', '/api/state', null, hrTok); assert.equal(r.status, 200); st = r.body; assert.equal(st.competencies.length, 32); assert.equal(st.cycles.length, 2); assert.equal(Object.keys(st.profiles).length, 98); });
  await t('sync validates and saves', async () => {
    const bad = await call('POST', '/api/sync', { ops: [{ collection: 'profiles', id: 'S01|T1', value: { req: { C01: 7 } } }] }, hrTok); assert.equal(bad.status, 400);
    const badW = await call('POST', '/api/sync', { ops: [{ collection: 'policy', value: { ...st.policy, sourceWeights: { manager: .5, peer: .3, self: .1 } } }] }, hrTok); assert.equal(badW.status, 400);
    const r = await call('POST', '/api/sync', { ops: [{ collection: 'employees', id: 'E900', value: { name: 'New Person', email: 'new@test.ae', sectionId: 'S01', titleId: 'T2', managerId: 'E003' } }] }, hrTok); assert.equal(r.status, 200);
    assert.ok((await one("SELECT * FROM employees WHERE id='E900'")));
  });
  let cy, link;
  await t('create cycle freezes profiles and assigns raters', async () => {
    const r = await call('POST', '/api/cycles', { name: 'Test cycle', sections: ['S01'], deadline: '2030-01-31' }, hrTok); assert.equal(r.status, 200); cy = r.body.id;
    const c = await D.loadCycle(cy); assert.ok(c.snapshot.profiles.E900); assert.ok(c.assignments.some(a => a.employeeId === 'E900' && a.role === 'manager' && a.raterId === 'E003'));
    await q("UPDATE profiles SET req='{\"C01\":3}' WHERE key='S01|T2'"); const c2 = await D.loadCycle(cy); assert.notDeepEqual(c2.snapshot.profiles.E900.req, { C01: 3 }, 'snapshot unaffected by later edits');
  });
  await t('rater link: same link reused, invite reports failures without email', async () => {
    const r = await call('POST', `/api/cycles/${cy}/link`, { raterId: 'E003' }, hrTok); link = r.body.url.split('#/r/')[1];
    const r2 = await call('POST', `/api/cycles/${cy}/link`, { raterId: 'E003' }, hrTok); assert.equal(r2.body.url.split('#/r/')[1], link);
    const inv = await call('POST', `/api/cycles/${cy}/invite`, { raterIds: ['E003'] }, hrTok); assert.equal(inv.body.sent, 0); assert.equal(inv.body.failed.length, 1); assert.ok(inv.body.failed[0].url.includes(link));
  });
  await t('rater answers, autosaves, cannot submit incomplete, then submits', async () => {
    const p = await call('GET', '/api/rate/' + link); assert.equal(p.status, 200);
    const it = p.body.i.find(x => x.e === 'New Person'); assert.ok(it); assert.equal(it.comps[0][1], null, 'required level hidden');
    assert.equal((await call('PUT', `/api/rate/${link}/answer`, { a: it.a, k: it.comps[0][0], v: 7 })).status, 400);
    assert.equal((await call('POST', `/api/rate/${link}/submit`, { a: it.a })).status, 400);
    for (const [k] of it.comps) assert.equal((await call('PUT', `/api/rate/${link}/answer`, { a: it.a, k, v: 2, note: 'Drafted the reply to the court in March' })).status, 200);
    await call('PUT', `/api/rate/${link}/answer`, { a: it.a, k: it.comps[1][0], v: null });
    assert.equal((await call('POST', `/api/rate/${link}/submit`, { a: it.a })).status, 200);
    assert.equal((await call('PUT', `/api/rate/${link}/answer`, { a: it.a, k: it.comps[0][0], v: 3 })).status, 400, 'locked after submit');
    const other = (await D.loadCycle(cy)).assignments.find(a => a.raterId !== 'E003');
    assert.equal((await call('PUT', `/api/rate/${link}/answer`, { a: other.id, k: other.comps[0], v: 2 })).status, 403, 'cannot answer others');
    assert.equal((await call('GET', '/api/rate/nonsense-token')).status, 404);
  });
  await t('employee account: sees only own results, not others or HR data', async () => {
    const u = await one("INSERT INTO users(email,name,role,employee_id) VALUES ('emp@test.ae','E','employee','E005') RETURNING *");
    const { url } = await sendAccountEmail(u, 'setup'); empTok = (await call('POST', '/api/auth/password', { token: url.split('/password/')[1], password: 'Employee123x' })).body.token;
    const my = await call('GET', '/api/my', null, empTok); assert.equal(my.status, 200); assert.ok(my.body.cycle && my.body.cycle.approved, 'only approved cycle visible');
    assert.ok(my.body.rows.every(r => !r.src || r.src.peer === null || r.src.peerCount >= 2));
    assert.equal((await call('GET', '/api/state', null, empTok)).status, 403);
    assert.equal((await call('GET', '/api/people/E006', null, empTok)).status, 403);
    assert.equal((await call('POST', '/api/sync', { ops: [] }, empTok)).status, 403);
  });
  await t('section head sees team', async () => {
    const u = await one("INSERT INTO users(email,name,role,employee_id,password_hash) VALUES ('head@test.ae','H','head','E001',$1) RETURNING *", [require('bcryptjs').hashSync('Head12345678', 4)]);
    const tok = (await call('POST', '/api/auth/login', { email: 'head@test.ae', password: 'Head12345678' })).body.token;
    const my = await call('GET', '/api/my', null, tok); assert.ok(my.body.team.length >= 10);
    assert.equal((await call('GET', '/api/people/E006', null, tok)).status, 200);
    assert.equal((await call('GET', '/api/people/E020', null, tok)).status, 403, 'other section blocked');
  });
  await t('approve cycle locks rater edits; audit recorded', async () => {
    assert.equal((await call('POST', `/api/cycles/${cy}/approve`, {}, hrTok)).status, 200);
    const p = await call('GET', '/api/rate/' + link); const open = p.body.i.find(x => !x.submitted);
    if (open) assert.equal((await call('PUT', `/api/rate/${link}/answer`, { a: open.a, k: open.comps[0][0], v: 2 })).status, 400);
    const a = await call('GET', '/api/audit', null, hrTok); assert.ok(a.body.some(x => x.action === 'approve'));
    assert.equal((await call('DELETE', `/api/cycles/${cy}`, null, admin)).status, 400);
  });
  await t('lockout after repeated failures', async () => {
    for (let i = 0; i < 8; i++) await call('POST', '/api/auth/login', { email: 'emp@test.ae', password: 'nope' });
    assert.equal((await call('POST', '/api/auth/login', { email: 'emp@test.ae', password: 'Employee123x' })).status, 429);
  });
  srv.close(); await pool.end();
  console.log(`\n${ok} passed${process.exitCode ? ', some FAILED' : ''}`);
})().catch(e => { console.error(e); process.exit(1); });
