-- FADEC migration 0007: announcements (M7).
--
-- Additive only. An announcement is a course post (to one or more courses)
-- or an academy notice from the office. It is a DRAFT until published, and a
-- withdrawn announcement keeps its row with status WITHDRAWN, never deleted.
-- Each edit after publishing keeps the earlier title and body in
-- announcement_revisions. A read is recorded when a reader opens it.
-- No semicolons inside comments: the test harness splits files on them.

CREATE TABLE IF NOT EXISTS announcements (
  id TEXT PRIMARY KEY,
  /* COURSE or ACADEMY */
  scope TEXT NOT NULL,
  /* Academy notices only: 1 when teachers receive it as well as students. */
  include_teachers INTEGER NOT NULL DEFAULT 0,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  /* DRAFT, PUBLISHED or WITHDRAWN */
  status TEXT NOT NULL DEFAULT 'DRAFT',
  /* 1 when the author asked for a pin. The pin ends at pinned_until. */
  pin_requested INTEGER NOT NULL DEFAULT 0,
  pinned_until TEXT,
  /* TEACHER or ADMIN, and the teacher id or the office user id */
  author_role TEXT NOT NULL,
  author_id TEXT NOT NULL,
  published_at TEXT,
  edited_at TEXT,
  withdrawn_at TEXT,
  withdrawn_by_role TEXT,
  withdrawn_by_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS announcements_by_status ON announcements(status, published_at);
CREATE INDEX IF NOT EXISTS announcements_by_author ON announcements(author_role, author_id, updated_at);

CREATE TABLE IF NOT EXISTS announcement_courses (
  announcement_id TEXT NOT NULL REFERENCES announcements(id),
  course_id TEXT NOT NULL REFERENCES courses(id),
  PRIMARY KEY (announcement_id, course_id)
);
CREATE INDEX IF NOT EXISTS announcement_courses_by_course ON announcement_courses(course_id);

CREATE TABLE IF NOT EXISTS announcement_revisions (
  id TEXT PRIMARY KEY,
  announcement_id TEXT NOT NULL REFERENCES announcements(id),
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  /* When this earlier version was replaced, and by whom */
  replaced_at TEXT NOT NULL,
  actor_role TEXT NOT NULL,
  actor_id TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS announcement_revisions_by_announcement ON announcement_revisions(announcement_id, replaced_at);

CREATE TABLE IF NOT EXISTS announcement_reads (
  announcement_id TEXT NOT NULL REFERENCES announcements(id),
  /* STUDENT or TEACHER, and the student or teacher record id */
  reader_kind TEXT NOT NULL,
  reader_id TEXT NOT NULL,
  read_at TEXT NOT NULL,
  PRIMARY KEY (announcement_id, reader_kind, reader_id)
);
CREATE INDEX IF NOT EXISTS announcement_reads_by_reader ON announcement_reads(reader_kind, reader_id);
