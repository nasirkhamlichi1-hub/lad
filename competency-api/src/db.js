'use strict';
const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

types.setTypeParser(1700, v => parseFloat(v));       // numeric → number
types.setTypeParser(1082, v => v);                     // date → 'YYYY-MM-DD'

const ssl = /sslmode=require|azure\.com/.test(process.env.DATABASE_URL || '') ? { rejectUnauthorized: false } : undefined;
const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl, max: 10, idleTimeoutMillis: 30000 });
pool.on('error', e => console.error(JSON.stringify({ level: 'error', msg: 'pg pool error', err: e.message })));

const q = (text, params) => pool.query(text, params).then(r => r.rows);
const one = (text, params) => q(text, params).then(r => r[0] || null);

async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('BEGIN'); const out = await fn({ q: (t, p) => c.query(t, p).then(r => r.rows) }); await c.query('COMMIT'); return out; }
  catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
  finally { c.release(); }
}

/* Versioned migrations, run once each, serialised across instances by an advisory lock. */
async function migrate() {
  const c = await pool.connect();
  try {
    await c.query('SELECT pg_advisory_lock(727001)');
    await c.query('CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await c.query('SELECT name FROM schema_migrations')).rows.map(r => r.name));
    const dir = path.join(__dirname, '..', 'migrations');
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.sql')).sort()) {
      if (done.has(f)) continue;
      await c.query('BEGIN');
      try { await c.query(fs.readFileSync(path.join(dir, f), 'utf8')); await c.query('INSERT INTO schema_migrations(name) VALUES ($1)', [f]); await c.query('COMMIT'); }
      catch (e) { await c.query('ROLLBACK'); throw new Error(`migration ${f} failed: ${e.message}`); }
      console.log(JSON.stringify({ level: 'info', msg: 'migrated', file: f }));
    }
  } finally { await c.query('SELECT pg_advisory_unlock(727001)').catch(() => {}); c.release(); }
}

module.exports = { pool, q, one, tx, migrate };
