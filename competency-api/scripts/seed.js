'use strict';
/* Seeds the dictionary, structure, job matrix and development library; with {demo:true} also
 * illustrative staff and two simulated cycles so every screen has something to show. */
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const { q, tx, migrate, pool } = require('../src/db');
const D = require('../src/domain');

function loadSeed() {
  const ctx = { window: {} }; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'src', 'seed-data.js'), 'utf8'), ctx);
  return JSON.parse(JSON.stringify(ctx.window.SEED));
}
function rng(seed) { return function () { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const gauss = R => Math.sqrt(-2 * Math.log(R() + 1e-9)) * Math.cos(2 * Math.PI * R());
const snap = v => Math.min(3, Math.max(0.5, Math.round(v * 2) / 2));

async function seed({ demo }) {
  const S = loadSeed();
  await tx(async t => {
    await t.q("INSERT INTO settings(key,value) VALUES ('groups',$1),('policy',$2),('demo',$3) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value", [JSON.stringify(S.groups), JSON.stringify(D.defaultPolicy()), JSON.stringify(!!demo)]);
    for (const c of S.competencies) await t.q('INSERT INTO competencies(id,group_id,en,ar,def,levels) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [c.id, c.group, c.en, c.ar, c.def, JSON.stringify(c.levels)]);
    for (const s of S.sections) await t.q('INSERT INTO sections(id,dept,en,focus) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING', [s.id, s.dept, s.en, JSON.stringify(s.focus)]);
    for (const x of S.titles) await t.q('INSERT INTO titles(id,en,rank) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [x.id, x.en, x.rank]);
    for (const [k, p] of Object.entries(S.profiles)) await t.q('INSERT INTO profiles(key,req,critical) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING', [k, JSON.stringify(p.req), JSON.stringify(p.critical)]);
    for (const i of S.interventions) await t.q('INSERT INTO interventions(id,comp_id,from_level,to_level,mode,text,evidence,days,clpd) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT DO NOTHING', [i.id, i.compId, i.from, i.to, i.mode, i.text, i.evidence, i.days, !!i.clpd]);
    // Starter catalogue: a LinkedIn Learning search for each competency and a CLPD programme entry for the legal ones.
    // Replace with specific approved courses in Development library → Courses.
    const LEGAL = new Set(['C01','C02','C03','C04','C05','C06','C07','C08','C12','C15']);
    for (const c of S.competencies) {
      await t.q('INSERT INTO courses(id,provider,title,url,comp_ids,from_level,to_level,duration) VALUES ($1,$2,$3,$4,$5,1,3,$6) ON CONFLICT DO NOTHING',
        ['LI-' + c.id, 'LinkedIn Learning', 'Courses on ' + c.en, 'https://www.linkedin.com/learning/search?keywords=' + encodeURIComponent(c.en), JSON.stringify([c.id]), 'Self-paced']);
      if (LEGAL.has(c.id)) await t.q('INSERT INTO courses(id,provider,title,url,comp_ids,from_level,to_level,duration) VALUES ($1,$2,$3,$4,$5,1,3,$6) ON CONFLICT DO NOTHING',
        ['CLPD-' + c.id, 'CLPD', c.en + ' — CLPD programme', 'https://training.legal.dubai.gov.ae/', JSON.stringify([c.id]), '2 hours']);
    }
    if (demo) for (const e of S.employees) await t.q('INSERT INTO employees(id,name,email,section_id,title_id,manager_id) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT DO NOTHING', [e.id, e.name, e.email, e.sectionId, e.titleId, e.managerId]);
  });
  if (!demo) return;
  const secs = ['S01', 'S02', 'S08'], R = rng(42), ability = {}, bias = {};
  S.employees.forEach(e => { bias[e.id] = R() < 0.12 ? (R() < 0.5 ? 0.6 : -0.6) : 0; });
  const base = await D.createCycle({ name: 'Baseline Assessment 2025', sections: secs, created: '2025-11-02', deadline: '2025-11-30' });
  const cur = await D.createCycle({ name: 'Legal Competency Assessment 2026', sections: secs, created: '2026-11-20', deadline: '2027-01-15' });
  for (const [ci, c] of [base, cur].entries()) for (const a of c.assignments) {
    if (ci === 1 && a.role !== 'manager' && R() < 0.08) continue;
    const items = {};
    for (const cid of a.comps) {
      const key = a.employeeId + cid, req = c.snapshot.profiles[a.employeeId].req[cid];
      if (ability[key] == null) ability[key] = req + gauss(R) * 0.55 - 0.45;
      if (a.role === 'peer' && R() < 0.06) { items[cid] = { v: null, note: '' }; continue; }
      items[cid] = { v: snap(ability[key] + (ci ? 0.3 : 0) + bias[a.raterId] + (a.role === 'self' ? 0.45 : 0) + gauss(R) * 0.28), note: '' };
    }
    await q('INSERT INTO responses(assignment_id,items,submitted,submitted_at) VALUES ($1,$2,true,$3)', [a.id, JSON.stringify(items), c.created]);
  }
  await q("UPDATE cycles SET status='approved', approved_at='2025-12-15', approved_by='demo' WHERE id=$1", [base.id]);
  console.log('seeded demo data');
}
module.exports = { seed, loadSeed };
if (require.main === module) migrate().then(() => seed({ demo: process.argv.includes('--demo') })).then(() => pool.end()).catch(e => { console.error(e); process.exit(1); });
