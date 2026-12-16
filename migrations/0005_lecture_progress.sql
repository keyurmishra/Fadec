-- FADEC migration 0005: lectures in the student portal (M5).
--
-- Additive only. A lecture gains a video link, and a new table records what
-- each student has done with each lecture: when it was first and last opened,
-- and when the student marked it complete. Only the student's own requests
-- write to lecture_progress. FADEC cannot see inside an embedded video, so no
-- watch time or percentage watched is stored.
-- No semicolons inside comments: the test harness splits files on them.

/* A link to the lecture video on a service the academy already uses. NULL when none. */
ALTER TABLE lessons ADD COLUMN video_url TEXT;

CREATE TABLE IF NOT EXISTS lecture_progress (
  student_id TEXT NOT NULL REFERENCES students(id),
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  first_opened_at TEXT NOT NULL,
  last_opened_at TEXT NOT NULL,
  /* Set when the student marks the lecture complete, cleared when they undo it. */
  completed_at TEXT,
  PRIMARY KEY (student_id, lesson_id)
);
CREATE INDEX IF NOT EXISTS lecture_progress_by_lesson ON lecture_progress(lesson_id);
