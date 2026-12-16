-- FADEC migration 0006: class sessions and attendance (M6).
--
-- Additive only. A class session belongs to one course. A cancelled session
-- is kept with status CANCELLED, never deleted. The register is one row per
-- student per session. Every change to a saved mark is copied into
-- attendance_corrections first, with who made it and, for the office, why.
-- No semicolons inside comments: the test harness splits files on them.

CREATE TABLE IF NOT EXISTS class_sessions (
  id TEXT PRIMARY KEY,
  course_id TEXT NOT NULL REFERENCES courses(id),
  title TEXT NOT NULL,
  /* GROUND_SCHOOL, BRIEFING, SIMULATOR or TUTORIAL */
  kind TEXT NOT NULL,
  starts_at TEXT NOT NULL,
  ends_at TEXT NOT NULL,
  location TEXT NOT NULL DEFAULT '',
  /* A plain https link to a meeting on a service the academy uses. NULL when none. */
  meeting_url TEXT,
  /* Sessions created together as a weekly series share this id. */
  series_id TEXT,
  /* SCHEDULED or CANCELLED */
  status TEXT NOT NULL DEFAULT 'SCHEDULED',
  cancel_note TEXT NOT NULL DEFAULT '',
  cancelled_at TEXT,
  register_taken_at TEXT,
  created_by_teacher_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS class_sessions_by_course ON class_sessions(course_id, starts_at);
CREATE INDEX IF NOT EXISTS class_sessions_by_start ON class_sessions(starts_at);

CREATE TABLE IF NOT EXISTS attendance_marks (
  session_id TEXT NOT NULL REFERENCES class_sessions(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  /* PRESENT, LATE, ABSENT or EXCUSED */
  status TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  marked_at TEXT NOT NULL,
  /* TEACHER (a teacher id) or ADMIN (a user id) */
  marked_by_role TEXT NOT NULL,
  marked_by_id TEXT NOT NULL,
  PRIMARY KEY (session_id, student_id)
);
CREATE INDEX IF NOT EXISTS attendance_marks_by_student ON attendance_marks(student_id);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES class_sessions(id),
  student_id TEXT NOT NULL REFERENCES students(id),
  previous_status TEXT NOT NULL,
  new_status TEXT NOT NULL,
  previous_note TEXT NOT NULL DEFAULT '',
  new_note TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  /* Required when the office corrects a mark. */
  reason TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS attendance_corrections_by_session ON attendance_corrections(session_id, at);
