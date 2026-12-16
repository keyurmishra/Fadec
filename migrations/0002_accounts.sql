-- FADEC migration 0002: accounts, roles, sessions, password links, sign-in
-- attempts and the admin audit log (M2, real sign-in).
--
-- Additive only: new tables, plus a nullable user_id column on teachers and
-- students that links a teaching profile or student record to its account.
-- Existing ids are unchanged, so nothing that references them moves.
-- No semicolons inside comments: the test harness splits files on them.

/* One person who can sign in. password_hash stays NULL until the person uses
   their one-time set-up link. Email is stored lower-case. */
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE',
  password_changed_at TEXT,
  last_sign_in_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

/* Roles granted to an account: ACADEMY_ADMIN, TEACHER or STUDENT. */
CREATE TABLE IF NOT EXISTS user_roles (
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  granted_by TEXT,
  PRIMARY KEY (user_id, role)
);

ALTER TABLE teachers ADD COLUMN user_id TEXT REFERENCES users(id);
CREATE UNIQUE INDEX IF NOT EXISTS teachers_by_user ON teachers(user_id);

ALTER TABLE students ADD COLUMN user_id TEXT REFERENCES users(id);
CREATE UNIQUE INDEX IF NOT EXISTS students_by_user ON students(user_id);

/* A signed-in browser. Only the SHA-256 of the cookie token is stored, so a
   copy of this table cannot be replayed as a session. */
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  active_workspace TEXT NOT NULL,
  device_label TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  last_seen_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS sessions_by_user ON sessions(user_id, revoked_at);

/* One-time set-up and reset links. Only the hash of the token is stored. */
CREATE TABLE IF NOT EXISTS password_links (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL REFERENCES users(id),
  purpose TEXT NOT NULL,
  created_by TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS password_links_by_user ON password_links(user_id);

/* Failed sign-ins and other rate-limited requests, kept for a day. kind names
   the limit (signin-email, signin-ip, link-ip, form-ip) and key what it counts. */
CREATE TABLE IF NOT EXISTS rate_limit_events (
  kind TEXT NOT NULL,
  key TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limit_lookup ON rate_limit_events(kind, key, at);
CREATE INDEX IF NOT EXISTS rate_limit_by_time ON rate_limit_events(at);

/* Who did what to which account, written in the same batch as the change. */
CREATE TABLE IF NOT EXISTS admin_actions (
  id TEXT PRIMARY KEY,
  at TEXT NOT NULL,
  actor_user_id TEXT NOT NULL REFERENCES users(id),
  action TEXT NOT NULL,
  target_user_id TEXT REFERENCES users(id),
  detail TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS admin_actions_by_time ON admin_actions(at);
