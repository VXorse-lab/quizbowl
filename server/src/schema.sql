CREATE TABLE IF NOT EXISTS questions (
  id          BIGSERIAL PRIMARY KEY,
  fingerprint TEXT UNIQUE NOT NULL,          -- md5(question || answer): makes re-imports idempotent
  category    TEXT NOT NULL DEFAULT '',
  subcategory TEXT NOT NULL DEFAULT '',
  difficulty  TEXT NOT NULL DEFAULT '',
  question    TEXT NOT NULL,
  answer      TEXT NOT NULL,
  tournament  TEXT NOT NULL DEFAULT '',
  year        INT,
  round       TEXT NOT NULL DEFAULT '',
  num         TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS questions_cat_sub_idx ON questions (category, subcategory);
CREATE INDEX IF NOT EXISTS questions_diff_idx    ON questions (difficulty);

CREATE TABLE IF NOT EXISTS reports (
  id          BIGSERIAL PRIMARY KEY,
  question_id BIGINT REFERENCES questions(id) ON DELETE CASCADE,
  reason      TEXT NOT NULL,
  detail      TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
