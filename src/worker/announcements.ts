/*
  Announcements (M7): the store behind the teacher, office and student routes.

  Who reads what, decided here and nowhere else:
  - A course post reaches students with an ACTIVE enrolment on one of its
    courses (published courses only). A student withdrawn later keeps what was
    published while enrolled and stops receiving new posts.
  - An academy notice reaches every student with an active enrolment on a
    published course and, when the office chooses, every teacher.
  - Drafts and withdrawn announcements reach nobody.

  A read is the reader opening it, recorded once. Read counts only count
  readers who are in the audience now.
*/
import {
  ANNOUNCEMENT_BODY_MAX,
  ANNOUNCEMENT_TITLE_MAX,
  PIN_DAYS,
  type AnnouncementCourseDTO,
  type AnnouncementDetailDTO,
  type AnnouncementReaderDTO,
  type AnnouncementScope,
  type AnnouncementStatus,
  type ManagedAnnouncementDTO,
  type ReaderAnnouncementDTO,
} from '../contracts/announcements'
import type { FieldErrors } from '../shared/validation'
import { newId } from './auth/crypto'
import { placeholders, query, queryOne, type Db } from '../teacher/sql'

const DAY = 864e5
const iso = (ms: number) => new Date(ms).toISOString()
export const OFFICE_NAME = 'Academy office'

export type Actor = { role: 'TEACHER' | 'ADMIN'; id: string }

export type AnnouncementRow = {
  id: string
  scope: AnnouncementScope
  include_teachers: number
  title: string
  body: string
  status: AnnouncementStatus
  pin_requested: number
  pinned_until: string | null
  author_role: 'TEACHER' | 'ADMIN'
  author_id: string
  author_name: string | null
  published_at: string | null
  edited_at: string | null
  withdrawn_at: string | null
  created_at: string
  updated_at: string
}

const SELECT = `SELECT a.*, t.name AS author_name FROM announcements a LEFT JOIN teachers t ON a.author_role = 'TEACHER' AND t.id = a.author_id`

export const authorName = (row: Pick<AnnouncementRow, 'author_role' | 'author_name'>) => (row.author_role === 'ADMIN' ? OFFICE_NAME : (row.author_name ?? 'A teacher'))

const pinnedNow = (row: AnnouncementRow, now: number) => row.status === 'PUBLISHED' && !!row.pinned_until && Date.parse(row.pinned_until) > now

export async function announcementById(db: Db, id: string): Promise<AnnouncementRow | null> {
  return queryOne<AnnouncementRow>(db, `${SELECT} WHERE a.id = ?1`, id)
}

async function coursesOf(db: Db, ids: string[]): Promise<Map<string, AnnouncementCourseDTO[]>> {
  const map = new Map<string, AnnouncementCourseDTO[]>()
  if (!ids.length) return map
  const rows = await query<{ announcement_id: string; id: string; title: string }>(
    db,
    `SELECT ac.announcement_id, c.id, c.title FROM announcement_courses ac JOIN courses c ON c.id = ac.course_id
      WHERE ac.announcement_id IN (${placeholders(ids.length)}) ORDER BY c.title COLLATE NOCASE`,
    ...ids,
  )
  for (const r of rows) {
    const list = map.get(r.announcement_id) ?? []
    list.push({ id: r.id, title: r.title })
    map.set(r.announcement_id, list)
  }
  return map
}

/* ------------------------------ audience --------------------------------- */

const ACTIVE_STUDENTS = `SELECT DISTINCT e.student_id AS id FROM course_enrolments e JOIN courses c ON c.id = e.course_id WHERE e.status = 'ACTIVE' AND c.status = 'PUBLISHED'`

/** Everyone the announcement is addressed to now, with when they opened it. */
export async function readersOf(db: Db, row: AnnouncementRow): Promise<AnnouncementReaderDTO[]> {
  if (row.status !== 'PUBLISHED') return []
  const students =
    row.scope === 'ACADEMY'
      ? await query<{ id: string; name: string; read_at: string | null }>(
          db,
          `SELECT s.id, s.name, r.read_at FROM students s
             LEFT JOIN announcement_reads r ON r.announcement_id = ?1 AND r.reader_kind = 'STUDENT' AND r.reader_id = s.id
            WHERE s.id IN (${ACTIVE_STUDENTS}) ORDER BY s.name COLLATE NOCASE`,
          row.id,
        )
      : await query<{ id: string; name: string; read_at: string | null }>(
          db,
          `SELECT s.id, s.name, r.read_at FROM students s
             LEFT JOIN announcement_reads r ON r.announcement_id = ?1 AND r.reader_kind = 'STUDENT' AND r.reader_id = s.id
            WHERE s.id IN (SELECT e.student_id FROM course_enrolments e JOIN courses c ON c.id = e.course_id
                            JOIN announcement_courses ac ON ac.course_id = e.course_id
                           WHERE ac.announcement_id = ?1 AND e.status = 'ACTIVE' AND c.status = 'PUBLISHED')
            ORDER BY s.name COLLATE NOCASE`,
          row.id,
        )
  const teachers =
    row.scope === 'ACADEMY' && row.include_teachers
      ? await query<{ id: string; name: string; read_at: string | null }>(
          db,
          `SELECT t.id, t.name, r.read_at FROM teachers t JOIN users u ON u.id = t.user_id
             LEFT JOIN announcement_reads r ON r.announcement_id = ?1 AND r.reader_kind = 'TEACHER' AND r.reader_id = t.id
            WHERE u.status = 'ACTIVE' ORDER BY t.name COLLATE NOCASE`,
          row.id,
        )
      : []
  return [
    ...students.map((s) => ({ kind: 'STUDENT' as const, id: s.id, name: s.name, readAt: s.read_at })),
    ...teachers.map((t) => ({ kind: 'TEACHER' as const, id: t.id, name: t.name, readAt: t.read_at })),
  ]
}

/* ------------------------------ managed view ----------------------------- */

function rights(row: AnnouncementRow, actor: Actor) {
  const open = row.status !== 'WITHDRAWN'
  const own = row.author_role === actor.role && row.author_id === actor.id
  // The office edits its own posts and can withdraw anyone's; a teacher only touches their own.
  return { canEdit: open && own, canWithdraw: open && (own || actor.role === 'ADMIN') }
}

export async function managedList(db: Db, rows: AnnouncementRow[], actor: Actor, now = Date.now()): Promise<ManagedAnnouncementDTO[]> {
  const courses = await coursesOf(db, rows.map((r) => r.id))
  const readers = await Promise.all(rows.map((r) => readersOf(db, r)))
  return rows.map((row, i) => ({
    id: row.id,
    scope: row.scope,
    status: row.status,
    title: row.title,
    body: row.body,
    courses: courses.get(row.id) ?? [],
    includesTeachers: row.scope === 'ACADEMY' && !!row.include_teachers,
    author: { role: row.author_role, name: authorName(row) },
    pinRequested: !!row.pin_requested,
    pinned: pinnedNow(row, now),
    pinnedUntil: row.status === 'PUBLISHED' ? row.pinned_until : null,
    publishedAt: row.published_at,
    editedAt: row.edited_at,
    withdrawnAt: row.withdrawn_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    audienceCount: readers[i].length,
    readCount: readers[i].filter((r) => r.readAt).length,
    ...rights(row, actor),
  }))
}

export async function announcementDetail(db: Db, row: AnnouncementRow, actor: Actor): Promise<AnnouncementDetailDTO> {
  const [[managed], readers, revisions] = await Promise.all([
    managedList(db, [row], actor),
    readersOf(db, row),
    query<{ title: string; body: string; replaced_at: string; actor_role: string; teacher_name: string | null }>(
      db,
      `SELECT r.title, r.body, r.replaced_at, r.actor_role, t.name AS teacher_name FROM announcement_revisions r
         LEFT JOIN teachers t ON r.actor_role = 'TEACHER' AND t.id = r.actor_id
        WHERE r.announcement_id = ?1 ORDER BY r.replaced_at DESC`,
      row.id,
    ),
  ])
  return {
    ...managed,
    readers,
    revisions: revisions.map((r) => ({ title: r.title, body: r.body, replacedAt: r.replaced_at, by: r.actor_role === 'ADMIN' ? OFFICE_NAME : (r.teacher_name ?? 'A teacher') })),
  }
}

export async function teacherOwn(db: Db, teacherId: string, id: string) {
  return queryOne<AnnouncementRow>(db, `${SELECT} WHERE a.id = ?1 AND a.author_role = 'TEACHER' AND a.author_id = ?2`, id, teacherId)
}

export async function teacherAuthored(db: Db, teacherId: string) {
  return query<AnnouncementRow>(db, `${SELECT} WHERE a.author_role = 'TEACHER' AND a.author_id = ?1 ORDER BY a.updated_at DESC, a.id DESC LIMIT 200`, teacherId)
}

export async function allAnnouncements(db: Db) {
  return query<AnnouncementRow>(db, `${SELECT} ORDER BY a.updated_at DESC, a.id DESC LIMIT 300`)
}

/* ------------------------------ reader view ------------------------------ */

const ORDER_READER = `ORDER BY CASE WHEN a.pinned_until > ?9 THEN 0 ELSE 1 END, a.published_at DESC, a.id DESC`

/** Published announcements a student may read: academy notices and their courses' posts. */
const STUDENT_VISIBLE = `a.status = 'PUBLISHED' AND (a.scope = 'ACADEMY' OR EXISTS (
    SELECT 1 FROM announcement_courses ac JOIN course_enrolments e ON e.course_id = ac.course_id JOIN courses c ON c.id = ac.course_id
     WHERE ac.announcement_id = a.id AND e.student_id = ?1 AND c.status = 'PUBLISHED'
       AND (e.status = 'ACTIVE' OR (e.status_changed_at IS NOT NULL AND a.published_at <= e.status_changed_at))))`

/** Published announcements for a teacher to read: academy notices for teachers and office posts on their courses. */
const TEACHER_VISIBLE = `a.status = 'PUBLISHED' AND ((a.scope = 'ACADEMY' AND a.include_teachers = 1) OR (a.author_role = 'ADMIN' AND EXISTS (
    SELECT 1 FROM announcement_courses ac JOIN courses c ON c.id = ac.course_id WHERE ac.announcement_id = a.id AND c.instructor_id = ?1)))`

type ReaderRow = AnnouncementRow & { read_at: string | null }

async function readerList(db: Db, rows: ReaderRow[], now: number): Promise<ReaderAnnouncementDTO[]> {
  const courses = await coursesOf(db, rows.map((r) => r.id))
  return rows.map((row) => ({
    id: row.id,
    scope: row.scope,
    title: row.title,
    body: row.body,
    courses: courses.get(row.id) ?? [],
    authorName: authorName(row),
    pinned: pinnedNow(row, now),
    publishedAt: row.published_at!,
    editedAt: row.edited_at,
    readAt: row.read_at,
  }))
}

function readerQuery(kind: 'STUDENT' | 'TEACHER', extra = '') {
  return `SELECT a.*, t.name AS author_name, r.read_at FROM announcements a
            LEFT JOIN teachers t ON a.author_role = 'TEACHER' AND t.id = a.author_id
            LEFT JOIN announcement_reads r ON r.announcement_id = a.id AND r.reader_kind = '${kind}' AND r.reader_id = ?1
           WHERE ${kind === 'STUDENT' ? STUDENT_VISIBLE : TEACHER_VISIBLE} ${extra}`
}

export async function studentAnnouncements(db: Db, studentId: string, courseId: string | null, now = Date.now()) {
  const rows = courseId
    ? await query<ReaderRow>(db, `${readerQuery('STUDENT', `AND EXISTS (SELECT 1 FROM announcement_courses x WHERE x.announcement_id = a.id AND x.course_id = ?2)`)} ${ORDER_READER} LIMIT 200`, studentId, courseId, ...pad(6), iso(now))
    : await query<ReaderRow>(db, `${readerQuery('STUDENT')} ${ORDER_READER} LIMIT 200`, studentId, ...pad(7), iso(now))
  return readerList(db, rows, now)
}

export async function studentUnread(db: Db, studentId: string): Promise<number> {
  return (await queryOne<{ n: number }>(db, `SELECT COUNT(*) AS n FROM (${readerQuery('STUDENT')}) WHERE read_at IS NULL`, studentId))?.n ?? 0
}

export async function studentVisible(db: Db, studentId: string, id: string) {
  return queryOne<ReaderRow>(db, `${readerQuery('STUDENT', 'AND a.id = ?2')}`, studentId, id)
}

export async function teacherInbox(db: Db, teacherId: string, now = Date.now()) {
  const rows = await query<ReaderRow>(db, `${readerQuery('TEACHER')} ${ORDER_READER} LIMIT 100`, teacherId, ...pad(7), iso(now))
  return readerList(db, rows, now)
}

export async function teacherVisible(db: Db, teacherId: string, id: string) {
  return queryOne<ReaderRow>(db, `${readerQuery('TEACHER', 'AND a.id = ?2')}`, teacherId, id)
}

/** Record that a reader opened it (the first time only), and answer the reader's view. */
export async function markRead(db: Db, kind: 'STUDENT' | 'TEACHER', readerId: string, row: ReaderRow, now = Date.now()): Promise<ReaderAnnouncementDTO> {
  await db
    .prepare(`INSERT OR IGNORE INTO announcement_reads (announcement_id, reader_kind, reader_id, read_at) VALUES (?1, ?2, ?3, ?4)`)
    .bind(row.id, kind, readerId, iso(now))
    .run()
  const [item] = await readerList(db, [{ ...row, read_at: row.read_at ?? iso(now) }], now)
  return item
}

/** Unused numbered parameters between the ones a query uses and ?9 (the clock). */
const pad = (n: number) => Array.from({ length: n }, () => null)

/* ------------------------------ writing ---------------------------------- */

export type CourseOption = { id: string; title: string; status: string }

export type AnnouncementValues = {
  title: string
  body: string
  scope: AnnouncementScope
  courseIds: string[]
  includeTeachers: boolean
  pinned: boolean
  publish: boolean
}

/**
 * Read and check the fields. `courses` are the courses the caller may post to.
 * `current` is the stored announcement when editing, null when creating.
 */
export function announcementFields(
  body: Record<string, unknown>,
  options: { courses: CourseOption[]; office: boolean; current: (AnnouncementRow & { course_ids: string[] }) | null },
): { values: AnnouncementValues; errors: FieldErrors } {
  const { current } = options
  const errors: FieldErrors = {}
  const text = (key: string, fallback: string) => (body[key] === undefined ? fallback : typeof body[key] === 'string' ? (body[key] as string).trim() : '')
  const title = text('title', current?.title ?? '')
  const content = text('body', current?.body ?? '')
  if (title.length < 2 || title.length > ANNOUNCEMENT_TITLE_MAX) errors.title = `Give a title of 2–${ANNOUNCEMENT_TITLE_MAX} characters.`
  if (content.length < 1) errors.body = 'Write the announcement.'
  else if (content.length > ANNOUNCEMENT_BODY_MAX) errors.body = `Keep it to ${ANNOUNCEMENT_BODY_MAX.toLocaleString('en-GB')} characters.`

  let scope: AnnouncementScope = current?.scope ?? 'COURSE'
  if (body.scope !== undefined) {
    if (body.scope !== 'COURSE' && body.scope !== 'ACADEMY') errors.scope = 'Choose a course post or an academy notice.'
    else if (body.scope === 'ACADEMY' && !options.office) errors.scope = 'Only the academy office posts academy notices.'
    else if (current && current.status !== 'DRAFT' && body.scope !== current.scope) errors.scope = 'Who it goes to cannot change after publishing.'
    else scope = body.scope
  }

  let courseIds = current?.course_ids ?? []
  if (body.courseIds !== undefined) {
    const raw = Array.isArray(body.courseIds) ? body.courseIds.filter((x): x is string => typeof x === 'string') : null
    const unique = raw ? [...new Set(raw)] : null
    if (!unique) errors.courseIds = 'Choose the courses it goes to.'
    else if (current && current.status !== 'DRAFT' && (unique.length !== courseIds.length || unique.some((id) => !courseIds.includes(id)))) {
      errors.courseIds = 'The courses cannot change after publishing. Withdraw it and post a new one.'
    } else courseIds = unique
  }
  if (scope === 'COURSE' && !errors.courseIds) {
    // Only check courses when they are being set: a published post keeps its courses even if one is later archived.
    const setting = !current || current.status === 'DRAFT'
    if (!courseIds.length) errors.courseIds = 'Choose at least one course.'
    else if (setting) {
      for (const id of courseIds) {
        const course = options.courses.find((c) => c.id === id)
        if (!course) errors.courseIds = options.office ? 'One of those courses does not exist.' : 'Choose from your own courses.'
        else if (course.status !== 'PUBLISHED') errors.courseIds = `${course.title} is not published, so its students cannot see announcements yet.`
        if (errors.courseIds) break
      }
    }
  }
  if (scope === 'ACADEMY') courseIds = []

  const includeTeachers = scope === 'ACADEMY' && (body.includeTeachers === undefined ? !!current?.include_teachers : body.includeTeachers === true)
  if (scope === 'ACADEMY' && current && current.status !== 'DRAFT' && includeTeachers !== !!current.include_teachers) {
    errors.includeTeachers = 'Who it goes to cannot change after publishing.'
  }
  const pinned = body.pinned === undefined ? (current ? (current.status === 'DRAFT' ? !!current.pin_requested : pinnedNow(current, Date.now())) : false) : body.pinned === true
  const publish = body.publish === true
  return { values: { title, body: content, scope, courseIds, includeTeachers, pinned, publish }, errors }
}

export async function courseIdsOf(db: Db, id: string) {
  return (await query<{ course_id: string }>(db, `SELECT course_id FROM announcement_courses WHERE announcement_id = ?1`, id)).map((r) => r.course_id)
}

export async function createAnnouncement(db: Db, actor: Actor, values: AnnouncementValues, now = Date.now()): Promise<AnnouncementRow> {
  const id = newId('ann')
  const at = iso(now)
  await db.batch([
    db
      .prepare(
        `INSERT INTO announcements (id, scope, include_teachers, title, body, status, pin_requested, pinned_until, author_role, author_id, published_at, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)`,
      )
      .bind(
        id,
        values.scope,
        values.includeTeachers ? 1 : 0,
        values.title,
        values.body,
        values.publish ? 'PUBLISHED' : 'DRAFT',
        values.pinned ? 1 : 0,
        values.publish && values.pinned ? iso(now + PIN_DAYS * DAY) : null,
        actor.role,
        actor.id,
        values.publish ? at : null,
        at,
      ),
    ...values.courseIds.map((courseId) => db.prepare(`INSERT INTO announcement_courses (announcement_id, course_id) VALUES (?1, ?2)`).bind(id, courseId)),
  ])
  return (await announcementById(db, id))!
}

/** Save changes, publishing a draft when asked. An edit to a published post keeps the earlier version. */
export async function updateAnnouncement(db: Db, actor: Actor, row: AnnouncementRow, values: AnnouncementValues, now = Date.now()): Promise<AnnouncementRow> {
  const at = iso(now)
  const wasDraft = row.status === 'DRAFT'
  const publishing = wasDraft && values.publish
  const status: AnnouncementStatus = wasDraft ? (values.publish ? 'PUBLISHED' : 'DRAFT') : row.status
  let pinnedUntil: string | null = row.pinned_until
  if (status === 'DRAFT') pinnedUntil = null
  else if (!values.pinned) pinnedUntil = null
  else if (publishing || !pinnedNow(row, now)) pinnedUntil = iso(now + PIN_DAYS * DAY)
  const textChanged = values.title !== row.title || values.body !== row.body
  const statements = []
  if (!wasDraft && textChanged) {
    statements.push(
      db
        .prepare(`INSERT INTO announcement_revisions (id, announcement_id, title, body, replaced_at, actor_role, actor_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`)
        .bind(newId('anr'), row.id, row.title, row.body, at, actor.role, actor.id),
    )
  }
  statements.push(
    db
      .prepare(
        `UPDATE announcements SET scope = ?2, include_teachers = ?3, title = ?4, body = ?5, status = ?6, pin_requested = ?7, pinned_until = ?8,
                published_at = COALESCE(published_at, ?9), edited_at = ?10, updated_at = ?11 WHERE id = ?1`,
      )
      .bind(
        row.id,
        values.scope,
        values.includeTeachers ? 1 : 0,
        values.title,
        values.body,
        status,
        values.pinned ? 1 : 0,
        pinnedUntil,
        publishing ? at : null,
        !wasDraft && textChanged ? at : row.edited_at,
        at,
      ),
  )
  if (wasDraft) {
    statements.push(db.prepare(`DELETE FROM announcement_courses WHERE announcement_id = ?1`).bind(row.id))
    for (const courseId of values.courseIds) statements.push(db.prepare(`INSERT INTO announcement_courses (announcement_id, course_id) VALUES (?1, ?2)`).bind(row.id, courseId))
  }
  await db.batch(statements)
  return (await announcementById(db, row.id))!
}

export async function withdrawAnnouncement(db: Db, actor: Actor, row: AnnouncementRow, now = Date.now()): Promise<AnnouncementRow> {
  await db
    .prepare(`UPDATE announcements SET status = 'WITHDRAWN', withdrawn_at = ?2, withdrawn_by_role = ?3, withdrawn_by_id = ?4, pinned_until = NULL, updated_at = ?2 WHERE id = ?1 AND status <> 'WITHDRAWN'`)
    .bind(row.id, iso(now), actor.role, actor.id)
    .run()
  return (await announcementById(db, row.id))!
}

export async function teacherCourses(db: Db, teacherId: string): Promise<CourseOption[]> {
  return query<CourseOption>(db, `SELECT id, title, status FROM courses WHERE instructor_id = ?1 ORDER BY title COLLATE NOCASE`, teacherId)
}

export async function everyCourse(db: Db): Promise<CourseOption[]> {
  return query<CourseOption>(db, `SELECT id, title, status FROM courses ORDER BY title COLLATE NOCASE`)
}
