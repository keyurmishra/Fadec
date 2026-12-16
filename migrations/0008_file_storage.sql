-- FADEC migration 0008: file storage (M8).
--
-- Additive only. The bytes live in the R2 bucket bound as FILES, under a key
-- FADEC generates (never the uploaded name). Each stored file has one row in
-- media_assets. A lecture resource points at its file through
-- lesson_resources.media_asset_id, and an assignment attempt lists its files
-- in submission_files. Removing a file only sets removed_at: the bytes stay
-- until the office purges them, which sets purged_at and deletes the object.
-- No semicolons inside comments: the test harness splits files on them.

CREATE TABLE IF NOT EXISTS media_assets (
  id TEXT PRIMARY KEY,
  storage_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  content_type TEXT NOT NULL,
  /* PDF, SLIDES, SPREADSHEET, DOCUMENT, IMAGE, ARCHIVE or TEXT, from the checked file type */
  kind TEXT NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  /* LESSON_RESOURCE or SUBMISSION */
  purpose TEXT NOT NULL,
  /* The course the file belongs to, for storage figures and access checks */
  course_id TEXT NOT NULL REFERENCES courses(id),
  /* TEACHER or STUDENT, and the teacher or student record id */
  uploaded_by_role TEXT NOT NULL,
  uploaded_by_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  removed_at TEXT,
  purged_at TEXT,
  purged_by_user_id TEXT
);
CREATE INDEX IF NOT EXISTS media_assets_by_course ON media_assets(course_id, purpose);
CREATE INDEX IF NOT EXISTS media_assets_removed ON media_assets(removed_at, purged_at);

ALTER TABLE lesson_resources ADD COLUMN media_asset_id TEXT REFERENCES media_assets(id);

CREATE TABLE IF NOT EXISTS submission_files (
  submission_id TEXT NOT NULL REFERENCES assignment_submissions(id),
  media_asset_id TEXT NOT NULL REFERENCES media_assets(id),
  position INTEGER NOT NULL,
  added_at TEXT NOT NULL,
  PRIMARY KEY (submission_id, media_asset_id)
);
CREATE INDEX IF NOT EXISTS submission_files_by_asset ON submission_files(media_asset_id);
