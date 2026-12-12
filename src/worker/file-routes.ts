/*
  Routes for uploaded files (M8).

  Uploading: a teacher adds a file to one of their lectures, and a student
  attaches files to their own assignment attempt while it is still a draft,
  when the assignment takes files.

  Downloading: each workspace has its own route, and each decides access from
  the same rules as the rest of the API:
  - a teacher opens files on their own courses (lecture files, and files on
    handed-in attempts);
  - a student opens files on published lectures, currently open, of courses
    they are actively enrolled on, and the files on their own attempts;
  - the office opens any file.
  Anything else answers 404, whether or not the file exists.
*/
import { Hono } from 'hono'

import { MAX_FILES_PER_ATTEMPT } from '../contracts/files'
import type { LectureResourceDTO } from '../contracts/teaching'
import { auditStatement } from './auth/accounts'
import type { Caller } from './auth/identity'
import { studentFrom, teacherFrom } from './auth/identity'
import type { Env } from './env'
import { apiError } from './errors'
import { fileNotFound, liveAsset, purgeRemoved, readUpload, removeStatement, serveFile, storageMissing, storageSummary, storeFile, type AssetRow } from './files'
import { addLectureResource, lectureCourse } from '../teacher/lectures'
import { studentAssignment } from '../teacher/student-assignments'
import { queryOne, type Db } from '../teacher/sql'

const noTeacher = () => apiError(401, 'Sign in to the teaching studio to continue.')
const noStudent = () => apiError(401, 'Sign in to the student portal to continue.')
const uploadError = (status: 413 | 422, message: string) => apiError(status, message, { fieldErrors: { file: message } })

const RESOURCE_KIND: Record<string, LectureResourceDTO['kind']> = { PDF: 'PDF', SLIDES: 'SLIDES', SPREADSHEET: 'DATASET' }

/* ------------------------------ access ----------------------------------- */

async function teacherMayOpen(db: Db, teacherId: string, asset: AssetRow): Promise<boolean> {
  const sql =
    asset.purpose === 'LESSON_RESOURCE'
      ? `SELECT 1 AS ok FROM lesson_resources r JOIN lessons l ON l.id = r.lesson_id JOIN courses c ON c.id = l.course_id
          WHERE r.media_asset_id = ?1 AND c.instructor_id = ?2`
      : `SELECT 1 AS ok FROM submission_files f JOIN assignment_submissions s ON s.id = f.submission_id JOIN assignments a ON a.id = s.assignment_id
           JOIN courses c ON c.id = a.course_id
          WHERE f.media_asset_id = ?1 AND c.instructor_id = ?2 AND s.status = 'SUBMITTED'`
  return !!(await queryOne(db, sql, asset.id, teacherId))
}

async function studentMayOpen(db: Db, studentId: string, asset: AssetRow, now = new Date().toISOString()): Promise<boolean> {
  const sql =
    asset.purpose === 'LESSON_RESOURCE'
      ? `SELECT 1 AS ok FROM lesson_resources r JOIN lessons l ON l.id = r.lesson_id JOIN courses c ON c.id = l.course_id
           JOIN course_enrolments e ON e.course_id = c.id AND e.student_id = ?2 AND e.status = 'ACTIVE'
          WHERE r.media_asset_id = ?1 AND l.status = 'PUBLISHED' AND c.status = 'PUBLISHED'
            AND (l.available_from IS NULL OR l.available_from <= ?3) AND (l.available_until IS NULL OR l.available_until > ?3)`
      : `SELECT 1 AS ok FROM submission_files f JOIN assignment_submissions s ON s.id = f.submission_id JOIN assignments a ON a.id = s.assignment_id
           JOIN courses c ON c.id = a.course_id JOIN course_enrolments e ON e.course_id = c.id AND e.student_id = ?2 AND e.status = 'ACTIVE'
          WHERE f.media_asset_id = ?1 AND s.student_user_id = ?2 AND a.published_at IS NOT NULL AND c.status <> 'ARCHIVED'`
  const params = asset.purpose === 'LESSON_RESOURCE' ? [asset.id, studentId, now] : [asset.id, studentId]
  return !!(await queryOne(db, sql, ...params))
}

/* ------------------------------ teacher ---------------------------------- */

export const teacherFileRoutes = new Hono<{ Bindings: Env }>()

teacherFileRoutes.post('/lectures/:lectureId/files', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const lectureId = c.req.param('lectureId')
  const courseId = await lectureCourse(db, teacher.teacherId, lectureId)
  if (!courseId) return apiError(404, 'That lecture is not in one of your courses.')
  if (!c.env.FILES) return storageMissing()
  const upload = await readUpload(c.req.raw)
  if ('error' in upload) return uploadError(upload.status, upload.error)
  const { file } = upload
  const given = c.req.query('title')?.trim() ?? ''
  const title = (given || file.name.replace(/\.[^.]+$/, '')).slice(0, 120)
  if (title.length < 2) return apiError(422, 'Give the file a title of 2–120 characters.', { fieldErrors: { title: 'Give the file a title of 2–120 characters.' } })
  const stored = await storeFile(db, c.env.FILES, file, { purpose: 'LESSON_RESOURCE', courseId, role: 'TEACHER', uploaderId: teacher.teacherId })
  const updated = await addLectureResource(db, teacher.teacherId, lectureId, { title, kind: RESOURCE_KIND[file.kind] ?? 'OTHER', externalUrl: null, sizeBytes: file.bytes.length }, stored)
  if (!updated) return apiError(404, 'That lecture is not in one of your courses.')
  return c.json(updated, 201)
})

teacherFileRoutes.get('/files/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  if (!c.env.FILES) return storageMissing()
  const asset = await liveAsset(c.env.DB, c.req.param('id'))
  if (!asset || !(await teacherMayOpen(c.env.DB, teacher.teacherId, asset))) return fileNotFound()
  return serveFile(c.env.FILES, asset)
})

/* ------------------------------ student ---------------------------------- */

export const studentFileRoutes = new Hono<{ Bindings: Env }>()

studentFileRoutes.get('/files/:id', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  if (!c.env.FILES) return storageMissing()
  const asset = await liveAsset(c.env.DB, c.req.param('id'))
  if (!asset || !(await studentMayOpen(c.env.DB, student.id, asset))) return fileNotFound()
  return serveFile(c.env.FILES, asset)
})

/** The student's own attempt, through an active enrolment, with what an upload needs to know. */
async function ownAttempt(db: Db, studentId: string, attemptId: string) {
  return queryOne<{ id: string; assignment_id: string; status: string; allow_file_upload: number; course_id: string }>(
    db,
    `SELECT s.id, s.assignment_id, s.status, a.allow_file_upload, a.course_id FROM assignment_submissions s
       JOIN assignments a ON a.id = s.assignment_id JOIN courses c ON c.id = a.course_id
       JOIN course_enrolments e ON e.course_id = c.id AND e.student_id = ?1 AND e.status = 'ACTIVE'
      WHERE s.id = ?2 AND s.student_user_id = ?1 AND a.published_at IS NOT NULL AND c.status <> 'ARCHIVED'`,
    studentId,
    attemptId,
  )
}

const attemptNotFound = () => apiError(404, 'That attempt could not be found.')

/** The attempt as the student sees it, files included. */
async function attemptView(db: Db, studentId: string, assignmentId: string, attemptId: string) {
  const detail = await studentAssignment(db, studentId, assignmentId)
  return detail?.attempts.find((a) => a.id === attemptId) ?? null
}

studentFileRoutes.post('/attempts/:attemptId/files', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const db = c.env.DB
  const attempt = await ownAttempt(db, student.id, c.req.param('attemptId'))
  if (!attempt) return attemptNotFound()
  if (attempt.status !== 'IN_PROGRESS') return apiError(409, 'That attempt has already been handed in.')
  if (!attempt.allow_file_upload) return apiError(409, 'This assignment does not take files. Write your answer instead.')
  if (!c.env.FILES) return storageMissing()
  const count = await queryOne<{ n: number }>(
    db,
    `SELECT COUNT(*) AS n FROM submission_files f JOIN media_assets m ON m.id = f.media_asset_id WHERE f.submission_id = ?1 AND m.removed_at IS NULL`,
    attempt.id,
  )
  if ((count?.n ?? 0) >= MAX_FILES_PER_ATTEMPT) return uploadError(422, `You can attach up to ${MAX_FILES_PER_ATTEMPT} files. Remove one first.`)
  const upload = await readUpload(c.req.raw)
  if ('error' in upload) return uploadError(upload.status, upload.error)
  const stored = await storeFile(db, c.env.FILES, upload.file, { purpose: 'SUBMISSION', courseId: attempt.course_id, role: 'STUDENT', uploaderId: student.id })
  const now = new Date().toISOString()
  await db.batch([
    stored.insert,
    db
      .prepare(`INSERT INTO submission_files (submission_id, media_asset_id, position, added_at) VALUES (?1, ?2, (SELECT COALESCE(MAX(position), -1) + 1 FROM submission_files WHERE submission_id = ?1), ?3)`)
      .bind(attempt.id, stored.id, now),
    db.prepare(`UPDATE assignment_submissions SET updated_at = ?2 WHERE id = ?1`).bind(attempt.id, now),
  ])
  c.header('cache-control', 'no-store')
  return c.json(await attemptView(db, student.id, attempt.assignment_id, attempt.id), 201)
})

studentFileRoutes.delete('/attempts/:attemptId/files/:fileId', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const db = c.env.DB
  const attempt = await ownAttempt(db, student.id, c.req.param('attemptId'))
  if (!attempt) return attemptNotFound()
  const fileId = c.req.param('fileId')
  const linked = await queryOne(db, `SELECT 1 AS ok FROM submission_files WHERE submission_id = ?1 AND media_asset_id = ?2`, attempt.id, fileId)
  if (!linked) return fileNotFound()
  if (attempt.status !== 'IN_PROGRESS') return apiError(409, 'That attempt has already been handed in, so its files are fixed.')
  await db.batch([removeStatement(db, fileId), db.prepare(`DELETE FROM submission_files WHERE submission_id = ?1 AND media_asset_id = ?2`).bind(attempt.id, fileId)])
  c.header('cache-control', 'no-store')
  return c.json(await attemptView(db, student.id, attempt.assignment_id, attempt.id))
})

/* ------------------------------ office ----------------------------------- */

export const fileAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

fileAdmin.get('/storage', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json({ ...(await storageSummary(c.env.DB)), configured: !!c.env.FILES })
})

fileAdmin.get('/files/:id', async (c) => {
  if (!c.env.FILES) return storageMissing()
  const asset = await liveAsset(c.env.DB, c.req.param('id'))
  if (!asset) return fileNotFound()
  return serveFile(c.env.FILES, asset)
})

fileAdmin.post('/storage/purge', async (c) => {
  if (!c.env.FILES) return storageMissing()
  const admin = c.get('admin')
  const db = c.env.DB
  const result = await purgeRemoved(db, c.env.FILES, admin.user.id)
  if (result.purged) {
    const mb = (result.bytes / 1024 / 1024).toFixed(1)
    const names = result.names.slice(0, 5).join(', ') + (result.names.length > 5 ? ` and ${result.names.length - 5} more` : '')
    await db.batch([auditStatement(db, admin.user.id, 'FILES_PURGED', null, `${result.purged} file${result.purged === 1 ? '' : 's'} (${mb} MB): ${names}`)])
  }
  return c.json({ purged: result.purged, bytes: result.bytes })
})
