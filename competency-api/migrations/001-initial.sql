-- Legal Competency Assessment & Development System — initial schema
CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS competencies (
  id text PRIMARY KEY, group_id text NOT NULL, en text NOT NULL, ar text NOT NULL DEFAULT '', def text NOT NULL DEFAULT '',
  levels jsonb NOT NULL DEFAULT '{"1":[],"2":[],"3":[]}', updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS sections (id text PRIMARY KEY, dept text NOT NULL DEFAULT '', en text NOT NULL, ar text NOT NULL DEFAULT '', focus jsonb NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS titles (id text PRIMARY KEY, en text NOT NULL, ar text NOT NULL DEFAULT '', rank int NOT NULL DEFAULT 1);

CREATE TABLE IF NOT EXISTS profiles (
  key text PRIMARY KEY, req jsonb NOT NULL DEFAULT '{}', critical jsonb NOT NULL DEFAULT '[]', version int NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS employees (
  id text PRIMARY KEY, name text NOT NULL, email text, section_id text, title_id text, manager_id text,
  active boolean NOT NULL DEFAULT true, updated_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS employees_email ON employees (lower(email));

CREATE TABLE IF NOT EXISTS users (
  id serial PRIMARY KEY, email text NOT NULL, name text NOT NULL DEFAULT '', password_hash text,
  role text NOT NULL CHECK (role IN ('admin','hr','head','employee')), employee_id text,
  active boolean NOT NULL DEFAULT true, failed_logins int NOT NULL DEFAULT 0, locked_until timestamptz,
  last_login timestamptz, created_at timestamptz NOT NULL DEFAULT now());
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (lower(email));

CREATE TABLE IF NOT EXISTS auth_tokens (
  token_hash text PRIMARY KEY, user_id int NOT NULL REFERENCES users(id) ON DELETE CASCADE, purpose text NOT NULL,
  expires_at timestamptz NOT NULL, used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS interventions (
  id text PRIMARY KEY, comp_id text NOT NULL, from_level int NOT NULL, to_level int NOT NULL, mode text NOT NULL,
  text text NOT NULL, evidence text NOT NULL DEFAULT '', days int NOT NULL DEFAULT 90, clpd boolean NOT NULL DEFAULT false, url text);

CREATE TABLE IF NOT EXISTS cycles (
  id text PRIMARY KEY, name text NOT NULL, created date NOT NULL DEFAULT current_date, deadline date,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved')), sections jsonb NOT NULL DEFAULT '[]',
  snapshot jsonb NOT NULL, approved_at date, approved_by text);

CREATE TABLE IF NOT EXISTS assignments (
  id text PRIMARY KEY, cycle_id text NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, employee_id text NOT NULL,
  rater_id text NOT NULL, role text NOT NULL CHECK (role IN ('manager','peer','self')), comps jsonb NOT NULL);
CREATE INDEX IF NOT EXISTS assignments_cycle ON assignments (cycle_id);
CREATE INDEX IF NOT EXISTS assignments_rater ON assignments (cycle_id, rater_id);

CREATE TABLE IF NOT EXISTS responses (
  assignment_id text PRIMARY KEY REFERENCES assignments(id) ON DELETE CASCADE, items jsonb NOT NULL DEFAULT '{}',
  submitted boolean NOT NULL DEFAULT false, submitted_at timestamptz, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS rater_links (
  token_hash text PRIMARY KEY, cycle_id text NOT NULL REFERENCES cycles(id) ON DELETE CASCADE, rater_id text NOT NULL,
  token_enc text NOT NULL, expires_at timestamptz NOT NULL, invited_at timestamptz, last_reminded timestamptz, last_used timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
CREATE INDEX IF NOT EXISTS rater_links_rater ON rater_links (cycle_id, rater_id);

CREATE TABLE IF NOT EXISTS idps (
  employee_id text PRIMARY KEY, cycle_id text, status text NOT NULL DEFAULT 'draft', doc jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now());

CREATE TABLE IF NOT EXISTS pulses (
  id serial PRIMARY KEY, employee_id text NOT NULL, comp_id text NOT NULL, v numeric NOT NULL, date date NOT NULL DEFAULT current_date,
  by_user int, note text);

CREATE TABLE IF NOT EXISTS audit (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), actor text NOT NULL, action text NOT NULL,
  entity text, entity_id text, detail jsonb);
CREATE INDEX IF NOT EXISTS audit_at ON audit (at DESC);

CREATE TABLE IF NOT EXISTS email_log (
  id bigserial PRIMARY KEY, at timestamptz NOT NULL DEFAULT now(), to_addr text NOT NULL, subject text NOT NULL,
  kind text, status text NOT NULL, error text);
