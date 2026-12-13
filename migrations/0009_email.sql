-- FADEC migration 0009: email notifications (M9).
--
-- Additive only: two new tables. An email is first a row in email_outbox,
-- written by the route that causes it, then delivered by the sender. A
-- dedupe_key stops the same event emailing the same person twice. Password
-- link bodies carry a secret and are cleared once the row is finished.
-- email_preferences holds what a user chose not to receive. No row means
-- everything is on.
-- No semicolons inside comments: the test harness splits files on them.

CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  /* PASSWORD_LINK, ANNOUNCEMENT, MARK_RETURNED, APPLICATION_DECISION or TEST */
  kind TEXT NOT NULL,
  dedupe_key TEXT NOT NULL UNIQUE,
  to_email TEXT NOT NULL,
  to_user_id TEXT REFERENCES users(id),
  subject TEXT NOT NULL,
  /* Plain text. Empty once a sensitive body has been cleared. */
  body TEXT NOT NULL,
  sensitive INTEGER NOT NULL DEFAULT 0,
  /* QUEUED, SENDING, SENT, FAILED or SKIPPED */
  status TEXT NOT NULL DEFAULT 'QUEUED',
  attempts INTEGER NOT NULL DEFAULT 0,
  next_attempt_at TEXT NOT NULL,
  /* After this time the email is no longer useful, such as an expired password link. NULL never expires. */
  expires_at TEXT,
  claimed_at TEXT,
  note TEXT,
  provider_id TEXT,
  created_at TEXT NOT NULL,
  sent_at TEXT
);
CREATE INDEX IF NOT EXISTS email_outbox_due ON email_outbox(status, next_attempt_at);
CREATE INDEX IF NOT EXISTS email_outbox_by_sent ON email_outbox(sent_at);
CREATE INDEX IF NOT EXISTS email_outbox_by_created ON email_outbox(created_at);

CREATE TABLE IF NOT EXISTS email_preferences (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  announcements INTEGER NOT NULL DEFAULT 1,
  marks INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
