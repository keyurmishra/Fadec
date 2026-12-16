-- FADEC migration 0004: enrolment history and course actions in the admin
-- audit log (M4, courses and enrolment).
--
-- Additive only. course_enrolments keeps its primary key and status: an
-- enrolment is withdrawn by setting status to WITHDRAWN, never deleted, so
-- submissions, marks and quiz attempts keep the enrolment they belong to.
-- No semicolons inside comments: the test harness splits files on them.

/* When the current status was set. NULL on rows written before M4. */
ALTER TABLE course_enrolments ADD COLUMN status_changed_at TEXT;

/* Course actions in the admin log name their course here. */
ALTER TABLE admin_actions ADD COLUMN target_course_id TEXT;

/* Every enrolment change: ENROLLED, WITHDRAWN or REENROLLED, by whom. */
CREATE TABLE IF NOT EXISTS enrolment_events (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  at TEXT NOT NULL,
  actor_user_id TEXT REFERENCES users(id),
  kind TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS enrolment_events_by_course ON enrolment_events(course_id, at);
CREATE INDEX IF NOT EXISTS enrolment_events_by_student ON enrolment_events(student_id, at);

/* Students are searched and grouped by cohort when enrolling. */
CREATE INDEX IF NOT EXISTS students_by_cohort ON students(cohort);
