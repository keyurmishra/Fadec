-- FADEC migration 0003: applications from the public site, their review
-- history, open-day RSVPs and newsletter sign-ups (M3, admissions).
--
-- Additive only: four new tables. Nothing existing changes.
-- No semicolons inside comments: the test harness splits files on them.

/* One application from the Apply form. Every answer is kept as submitted.
   status is PENDING, UNDER_REVIEW, ACCEPTED or REJECTED. late is 1 when it
   arrived after the intake's deadline. user_id is the account made from it,
   once the admin has made one. */
CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  programme TEXT NOT NULL,
  cohort TEXT NOT NULL,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL,
  country TEXT NOT NULL,
  dob TEXT NOT NULL,
  medical_class TEXT NOT NULL,
  licence_held TEXT NOT NULL,
  logged_hours INTEGER NOT NULL,
  experience TEXT NOT NULL,
  statement TEXT NOT NULL,
  funding TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  late INTEGER NOT NULL DEFAULT 0,
  submitted_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  user_id TEXT REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS applications_by_status ON applications(status, submitted_at);
CREATE INDEX IF NOT EXISTS applications_by_email ON applications(email, cohort);
CREATE UNIQUE INDEX IF NOT EXISTS applications_by_user ON applications(user_id);

/* The history of one application: its submission, each status change, staff
   notes and the account made from it. actor_user_id is NULL for the
   applicant's own submission. */
CREATE TABLE IF NOT EXISTS application_events (
  id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL REFERENCES applications(id),
  at TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  kind TEXT NOT NULL,
  from_status TEXT,
  to_status TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS application_events_by_application ON application_events(application_id, at);

/* A place saved at an event on the public Events page. event_id is an id
   from the site's event list. One row per email per event. */
CREATE TABLE IF NOT EXISTS event_rsvps (
  id TEXT PRIMARY KEY,
  ref TEXT NOT NULL UNIQUE,
  event_id TEXT NOT NULL,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE (event_id, email)
);

/* Newsletter sign-ups from the site footer. Nothing is sent to them yet. */
CREATE TABLE IF NOT EXISTS newsletter_subscribers (
  email TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
);
