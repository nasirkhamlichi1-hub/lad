-- Course catalogue: LinkedIn Learning, CLPD and any other provider, linked to competencies.
CREATE TABLE IF NOT EXISTS courses (
  id text PRIMARY KEY, provider text NOT NULL, title text NOT NULL, url text, comp_ids jsonb NOT NULL DEFAULT '[]',
  from_level int NOT NULL DEFAULT 1, to_level int NOT NULL DEFAULT 3, duration text NOT NULL DEFAULT '', language text NOT NULL DEFAULT 'EN',
  updated_at timestamptz NOT NULL DEFAULT now());
