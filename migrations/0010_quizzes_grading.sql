-- FADEC migration 0010: quizzes and grading (M10).
--
-- Additive only. A quiz may name a subject and one lecture of its course.
-- Numerical questions keep their key in three nullable columns. MANUAL
-- release records when the teacher released results in released_at.
-- An attempt remembers whether its result email was queued, and when a
-- teacher last changed its marks. Overrides and key corrections each keep a
-- history row. The question bank holds reusable questions under a subject.
-- No semicolons inside comments: the test harness splits files on them.

ALTER TABLE quizzes ADD COLUMN subject_id TEXT REFERENCES subjects(id);
ALTER TABLE quizzes ADD COLUMN lecture_id TEXT REFERENCES lessons(id);
ALTER TABLE quizzes ADD COLUMN released_at TEXT;
CREATE INDEX IF NOT EXISTS quizzes_by_lecture ON quizzes(lecture_id);

ALTER TABLE quiz_questions ADD COLUMN numeric_value REAL;
ALTER TABLE quiz_questions ADD COLUMN numeric_tolerance REAL;
ALTER TABLE quiz_questions ADD COLUMN unit TEXT;

ALTER TABLE quiz_attempts ADD COLUMN result_notified_at TEXT;
ALTER TABLE quiz_attempts ADD COLUMN regraded_at TEXT;

/* Results already handed in before this migration were shown in the portal
   and are not emailed after the fact. */
UPDATE quiz_attempts SET result_notified_at = COALESCE(submitted_at, updated_at) WHERE status = 'SUBMITTED';

/* Set when a teacher overrides a score the key gave. A corrected key never
   replaces an overridden score. */
ALTER TABLE quiz_answers ADD COLUMN override_reason TEXT;

CREATE TABLE IF NOT EXISTS quiz_answer_overrides (
  id TEXT PRIMARY KEY,
  attempt_id TEXT NOT NULL REFERENCES quiz_attempts(id),
  question_id TEXT NOT NULL,
  previous_points INTEGER,
  new_points INTEGER NOT NULL,
  reason TEXT NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS overrides_by_attempt ON quiz_answer_overrides(attempt_id, created_at);

CREATE TABLE IF NOT EXISTS quiz_key_changes (
  id TEXT PRIMARY KEY,
  quiz_id TEXT NOT NULL REFERENCES quizzes(id),
  question_id TEXT NOT NULL,
  previous_key_json TEXT NOT NULL,
  new_key_json TEXT NOT NULL,
  reason TEXT NOT NULL,
  changed_attempts INTEGER NOT NULL,
  teacher_id TEXT NOT NULL REFERENCES teachers(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS key_changes_by_quiz ON quiz_key_changes(quiz_id, created_at);

CREATE TABLE IF NOT EXISTS question_bank (
  id TEXT PRIMARY KEY,
  subject_id TEXT NOT NULL REFERENCES subjects(id),
  topic TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL,
  prompt TEXT NOT NULL,
  points INTEGER NOT NULL DEFAULT 1,
  options_json TEXT NOT NULL DEFAULT '[]',
  correct_json TEXT NOT NULL DEFAULT '[]',
  numeric_value REAL,
  numeric_tolerance REAL,
  unit TEXT,
  model_answer TEXT NOT NULL DEFAULT '',
  author_teacher_id TEXT NOT NULL REFERENCES teachers(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS bank_by_subject ON question_bank(subject_id, topic, updated_at);
