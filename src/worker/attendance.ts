/*
  Class sessions and attendance (M6).

  A teacher schedules sessions on their own courses and takes the register.
  They may take or change it from the moment a session starts until
  TEACHER_REGISTER_DAYS after it ends. After that the office corrects it, and
  must give a reason. Every change to a saved mark is copied into
  attendance_corrections, in the same batch as the change and before it.

  Nothing here trusts the browser clock: register state, the edit window and
  every percentage are derived here.
*/
import {
  ATTENDANCE_STATUSES,
  SESSION_KINDS,
  TEACHER_REGISTER_DAYS,
  type AttendanceStatus,
  type AttendanceSummaryDTO,
  type ClassSessionDTO,
  type RegisterEntryDTO,
  type RegisterState,
  type SessionCreatedDTO,
  type SessionKind,
  type SessionRegisterDTO,
  type TeacherAttendanceDTO,
} from '../contracts/attendance'
import type { FieldErrors } from '../shared/validation'
import { newId, placeholders, query, queryOne, type Db } from '../teacher/sql'

const DAY = 864e5
const iso = (ms: number) => new Date(ms).toISOString()
const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

export const MAX_REPEAT_WEEKS = 26
const MAX_DURATION_MINUTES = 12 * 60
const SCHEDULE_RANGE_DAYS = 366

/* ------------------------------ sessions --------------------------------- */

type SessionRow = {
  id: string
  course_id: string
  course_title: string
  course_status: string
  instructor_id: string
  title: string
  kind: SessionKind
  starts_at: string
  ends_at: string
  location: string
  meeting_url: string | null
  series_id: string | null
  status: 'SCHEDULED' | 'CANCELLED'
  cancel_note: string
  register_taken_at: string | null
  present: number
  late: number
  absent: number
  excused: number
}

const SELECT_SESSION = `
  SELECT s.*, c.title AS course_title, c.status AS course_status, c.instructor_id,
         (SELECT COUNT(*) FROM attendance_marks m WHERE m.session_id = s.id AND m.status = 'PRESENT') AS present,
         (SELECT COUNT(*) FROM attendance_marks m WHERE m.session_id = s.id AND m.status = 'LATE') AS late,
         (SELECT COUNT(*) FROM attendance_marks m WHERE m.session_id = s.id AND m.status = 'ABSENT') AS absent,
         (SELECT COUNT(*) FROM attendance_marks m WHERE m.session_id = s.id AND m.status = 'EXCUSED') AS excused
    FROM class_sessions s JOIN courses c ON c.id = s.course_id`

export const editableUntil = (endsAt: string) => iso(Date.parse(endsAt) + TEACHER_REGISTER_DAYS * DAY)

export function registerState(row: Pick<SessionRow, 'status' | 'starts_at' | 'ends_at' | 'register_taken_at'>, now = Date.now()): RegisterState {
  if (row.status === 'CANCELLED') return 'CANCELLED'
  if (Date.parse(row.starts_at) > now) return 'NOT_STARTED'
  if (now > Date.parse(editableUntil(row.ends_at))) return 'LOCKED'
  return row.register_taken_at ? 'TAKEN' : 'DUE'
}

function toSession(row: SessionRow, now = Date.now()): ClassSessionDTO {
  return {
    id: row.id,
    courseId: row.course_id,
    courseTitle: row.course_title,
    title: row.title,
    kind: row.kind,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    location: row.location,
    meetingUrl: row.meeting_url,
    seriesId: row.series_id,
    status: row.status,
    cancelNote: row.cancel_note,
    registerState: registerState(row, now),
    registerTakenAt: row.register_taken_at,
    teacherEditableUntil: editableUntil(row.ends_at),
    counts: { PRESENT: row.present, LATE: row.late, ABSENT: row.absent, EXCUSED: row.excused },
  }
}

export async function sessionById(db: Db, id: string): Promise<SessionRow | null> {
  return queryOne<SessionRow>(db, `${SELECT_SESSION} WHERE s.id = ?1`, id)
}

/** The session, only when it is on one of this teacher's courses. */
export async function teacherSession(db: Db, teacherId: string, id: string): Promise<SessionRow | null> {
  const row = await sessionById(db, id)
  return row && row.instructor_id === teacherId ? row : null
}

export async function teacherSessions(db: Db, teacherId: string, from: string, to: string): Promise<ClassSessionDTO[]> {
  const rows = await query<SessionRow>(db, `${SELECT_SESSION} WHERE c.instructor_id = ?1 AND s.starts_at >= ?2 AND s.starts_at < ?3 ORDER BY s.starts_at, s.id`, teacherId, from, to)
  const now = Date.now()
  return rows.map((r) => toSession(r, now))
}

export async function teacherCourseOptions(db: Db, teacherId: string) {
  const rows = await query<{ id: string; title: string; status: string }>(db, `SELECT id, title, status FROM courses WHERE instructor_id = ?1 ORDER BY position, id`, teacherId)
  return rows.map((r) => ({ id: r.id, title: r.title, archived: r.status === 'ARCHIVED' }))
}

/** A plain https link, or an error message. Used for meeting links. */
export function httpsLink(raw: string): { ok: true; url: string } | { ok: false; error: string } {
  if (raw.length > 500) return { ok: false, error: 'Links are limited to 500 characters.' }
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return { ok: false, error: 'Enter a full link that starts with https://' }
  }
  if (url.protocol !== 'https:') return { ok: false, error: 'Links must start with https://' }
  if (url.username || url.password) return { ok: false, error: 'Links cannot carry a user name or password.' }
  return { ok: true, url: url.toString() }
}

type SessionFields = { title: string; kind: SessionKind; startsAt: string; endsAt: string; location: string; meetingUrl: string | null }

/**
 * Validates the editable fields. With `partial`, only fields present in the
 * body are checked and `current` fills the rest.
 */
export function sessionFields(body: Record<string, unknown>, current: SessionFields | null): { values: SessionFields; errors: FieldErrors } {
  const errors: FieldErrors = {}
  const has = (k: string) => current === null || body[k] !== undefined
  const values: SessionFields = current ? { ...current } : { title: '', kind: 'GROUND_SCHOOL', startsAt: '', endsAt: '', location: '', meetingUrl: null }

  if (has('title')) {
    const title = text(body.title)
    if (title.length < 2 || title.length > 120) errors.title = 'Give the session a title of 2–120 characters.'
    else values.title = title
  }
  if (has('kind')) {
    const kind = SESSION_KINDS.find((k) => k === body.kind)
    if (!kind) errors.kind = 'Choose the type of session.'
    else values.kind = kind
  }
  let duration = Math.round((Date.parse(values.endsAt) - Date.parse(values.startsAt)) / 60000)
  if (has('durationMinutes')) {
    const minutes = Number(body.durationMinutes)
    if (!Number.isInteger(minutes) || minutes < 15 || minutes > MAX_DURATION_MINUTES) errors.durationMinutes = 'Enter a length between 15 minutes and 12 hours.'
    else duration = minutes
  }
  if (has('startsAt')) {
    const ms = typeof body.startsAt === 'string' ? Date.parse(body.startsAt) : NaN
    if (Number.isNaN(ms)) errors.startsAt = 'Enter a valid start date and time.'
    else if (Math.abs(ms - Date.now()) > SCHEDULE_RANGE_DAYS * DAY) errors.startsAt = 'Choose a date within a year of today.'
    else values.startsAt = iso(ms)
  }
  if (!errors.startsAt && !errors.durationMinutes && values.startsAt) values.endsAt = iso(Date.parse(values.startsAt) + duration * 60000)
  if (has('location')) {
    const location = text(body.location ?? '')
    if (location.length > 120) errors.location = 'Keep the place to 120 characters.'
    else values.location = location
  }
  if (has('meetingUrl')) {
    const link = text(body.meetingUrl ?? '')
    if (!link) values.meetingUrl = null
    else {
      const checked = httpsLink(link)
      if (!checked.ok) errors.meetingUrl = checked.error
      else values.meetingUrl = checked.url
    }
  }
  return { values, errors }
}

export const fieldsOf = (row: SessionRow): SessionFields => ({
  title: row.title,
  kind: row.kind,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  location: row.location,
  meetingUrl: row.meeting_url,
})

/** The teacher's other live sessions that overlap any of the given windows. */
async function clashesFor(db: Db, teacherId: string, windows: Array<{ startsAt: string; endsAt: string }>, exclude: string[]): Promise<SessionCreatedDTO['clashes']> {
  if (!windows.length) return []
  const first = windows[0].startsAt
  const last = windows.at(-1)!.endsAt
  const rows = await query<{ id: string; title: string; course_title: string; starts_at: string; ends_at: string }>(
    db,
    `SELECT s.id, s.title, c.title AS course_title, s.starts_at, s.ends_at FROM class_sessions s JOIN courses c ON c.id = s.course_id
      WHERE c.instructor_id = ?1 AND s.status = 'SCHEDULED' AND s.starts_at < ?3 AND s.ends_at > ?2`,
    teacherId,
    first,
    last,
  )
  return rows
    .filter((r) => !exclude.includes(r.id) && windows.some((w) => r.starts_at < w.endsAt && r.ends_at > w.startsAt))
    .map((r) => ({ id: r.id, title: r.title, courseTitle: r.course_title, startsAt: r.starts_at }))
}

export async function createSessions(db: Db, teacherId: string, courseId: string, fields: SessionFields, repeatWeeks: number): Promise<SessionCreatedDTO> {
  const now = iso(Date.now())
  const seriesId = repeatWeeks > 1 ? newId('ser') : null
  const length = Date.parse(fields.endsAt) - Date.parse(fields.startsAt)
  const planned = Array.from({ length: repeatWeeks }, (_, i) => {
    const start = Date.parse(fields.startsAt) + i * 7 * DAY
    return { id: newId(`cls-${courseId}`), startsAt: iso(start), endsAt: iso(start + length) }
  })
  const clashes = await clashesFor(db, teacherId, planned, [])
  await db.batch(
    planned.map((p) =>
      db
        .prepare(
          `INSERT INTO class_sessions (id, course_id, title, kind, starts_at, ends_at, location, meeting_url, series_id, status, created_by_teacher_id, created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, 'SCHEDULED', ?10, ?11, ?11)`,
        )
        .bind(p.id, courseId, fields.title, fields.kind, p.startsAt, p.endsAt, fields.location, fields.meetingUrl, seriesId, teacherId, now),
    ),
  )
  const rows = await query<SessionRow>(db, `${SELECT_SESSION} WHERE s.id IN (${placeholders(planned.length)}) ORDER BY s.starts_at`, ...planned.map((p) => p.id))
  return { sessions: rows.map((r) => toSession(r)), clashes }
}

export async function updateSession(db: Db, teacherId: string, row: SessionRow, fields: SessionFields): Promise<SessionCreatedDTO> {
  await db
    .prepare(`UPDATE class_sessions SET title = ?2, kind = ?3, starts_at = ?4, ends_at = ?5, location = ?6, meeting_url = ?7, updated_at = ?8 WHERE id = ?1 AND status = 'SCHEDULED'`)
    .bind(row.id, fields.title, fields.kind, fields.startsAt, fields.endsAt, fields.location, fields.meetingUrl, iso(Date.now()))
    .run()
  const fresh = (await sessionById(db, row.id))!
  return { sessions: [toSession(fresh)], clashes: await clashesFor(db, teacherId, [{ startsAt: fields.startsAt, endsAt: fields.endsAt }], [row.id]) }
}

/** Cancels a session that has no register. Null when it was taken or cancelled meanwhile. */
export async function cancelSession(db: Db, row: SessionRow, note: string): Promise<ClassSessionDTO | null> {
  const now = iso(Date.now())
  const changed = await db
    .prepare(
      `UPDATE class_sessions SET status = 'CANCELLED', cancel_note = ?2, cancelled_at = ?3, updated_at = ?3
        WHERE id = ?1 AND status = 'SCHEDULED' AND register_taken_at IS NULL AND NOT EXISTS (SELECT 1 FROM attendance_marks m WHERE m.session_id = ?1)`,
    )
    .bind(row.id, note, now)
    .run()
  if (!changed.meta.changes) return null
  return toSession((await sessionById(db, row.id))!)
}

/* ------------------------------ register --------------------------------- */

export type Viewer = { role: 'TEACHER'; id: string } | { role: 'ADMIN'; id: string }

/** Whether this viewer may save the register now, and why not. */
export function editRights(row: SessionRow, viewer: Viewer, now = Date.now()): { canEdit: boolean; lockedReason: string | null } {
  const state = registerState(row, now)
  if (state === 'CANCELLED') return { canEdit: false, lockedReason: 'This session was cancelled, so it has no register.' }
  if (state === 'NOT_STARTED') return { canEdit: false, lockedReason: 'The register opens when the session starts.' }
  if (row.course_status === 'ARCHIVED') return { canEdit: false, lockedReason: 'This course is archived.' }
  if (viewer.role === 'TEACHER' && state === 'LOCKED') {
    return { canEdit: false, lockedReason: `Teachers can change a register for ${TEACHER_REGISTER_DAYS} days after the session. Ask the academy office to correct it.` }
  }
  return { canEdit: true, lockedReason: null }
}

type EntryRow = {
  student_id: string
  student_no: string | null
  name: string
  active: number
  status: AttendanceStatus | null
  note: string | null
  marked_at: string | null
  marked_by: string | null
}

/** Active students on the course now, plus anyone already marked on this session. */
async function registerEntries(db: Db, row: SessionRow): Promise<RegisterEntryDTO[]> {
  const rows = await query<EntryRow>(
    db,
    `SELECT st.id AS student_id, st.student_no, st.name,
            EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?2 AND e.student_id = st.id AND e.status = 'ACTIVE') AS active,
            m.status, m.note, m.marked_at,
            CASE m.marked_by_role WHEN 'TEACHER' THEN (SELECT name FROM teachers WHERE id = m.marked_by_id)
                                  WHEN 'ADMIN' THEN (SELECT name || ' (office)' FROM users WHERE id = m.marked_by_id) END AS marked_by
       FROM students st
       LEFT JOIN attendance_marks m ON m.session_id = ?1 AND m.student_id = st.id
      WHERE m.student_id IS NOT NULL
         OR EXISTS (SELECT 1 FROM course_enrolments e WHERE e.course_id = ?2 AND e.student_id = st.id AND e.status = 'ACTIVE')
      ORDER BY st.name COLLATE NOCASE, st.id`,
    row.id,
    row.course_id,
  )
  return rows.map((r) => ({
    studentId: r.student_id,
    studentNo: r.student_no,
    name: r.name,
    activeEnrolment: !!r.active,
    status: r.status,
    note: r.note ?? '',
    markedAt: r.marked_at,
    markedBy: r.marked_by,
  }))
}

export async function sessionRegister(db: Db, row: SessionRow, viewer: Viewer): Promise<SessionRegisterDTO> {
  const [entries, corrections] = await Promise.all([
    registerEntries(db, row),
    query<{ id: string; student_name: string; previous_status: AttendanceStatus; new_status: AttendanceStatus; at: string; by: string | null; reason: string }>(
      db,
      `SELECT a.id, st.name AS student_name, a.previous_status, a.new_status, a.at, a.reason,
              CASE a.actor_role WHEN 'TEACHER' THEN (SELECT name FROM teachers WHERE id = a.actor_id)
                                WHEN 'ADMIN' THEN (SELECT name || ' (office)' FROM users WHERE id = a.actor_id) END AS by
         FROM attendance_corrections a JOIN students st ON st.id = a.student_id
        WHERE a.session_id = ?1 ORDER BY a.at DESC, a.id`,
      row.id,
    ),
  ])
  return {
    session: toSession(row),
    ...editRights(row, viewer),
    entries,
    corrections: corrections.map((c) => ({ id: c.id, studentName: c.student_name, previousStatus: c.previous_status, newStatus: c.new_status, at: c.at, by: c.by ?? 'Unknown', reason: c.reason })),
  }
}

type Mark = { studentId: string; status: AttendanceStatus; note: string }

/** Checks a register body against who is on the register. */
export async function readMarks(db: Db, row: SessionRow, body: Record<string, unknown>): Promise<{ marks: Mark[]; errors: FieldErrors }> {
  const errors: FieldErrors = {}
  if (!Array.isArray(body.marks)) return { marks: [], errors: { marks: 'Send a mark for each student.' } }
  const entries = await registerEntries(db, row)
  const onRegister = new Map(entries.map((e) => [e.studentId, e]))
  const marks: Mark[] = []
  const seen = new Set<string>()
  for (const raw of body.marks as unknown[]) {
    const m = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
    const studentId = typeof m.studentId === 'string' ? m.studentId : ''
    const status = ATTENDANCE_STATUSES.find((s) => s === m.status)
    const note = text(m.note ?? '')
    if (!onRegister.has(studentId) || seen.has(studentId)) {
      errors.marks = 'One or more students are not on this register.'
      continue
    }
    if (!status) {
      errors[`marks.${studentId}`] = 'Choose Present, Late, Absent or Excused.'
      continue
    }
    if (note.length > 300) {
      errors[`marks.${studentId}`] = 'Keep the note to 300 characters.'
      continue
    }
    seen.add(studentId)
    marks.push({ studentId, status, note })
  }
  const missing = entries.filter((e) => e.activeEnrolment && !seen.has(e.studentId))
  if (missing.length && !errors.marks) errors.marks = `Mark every student: ${missing.map((e) => e.name).join(', ')} ${missing.length === 1 ? 'has' : 'have'} no mark.`
  return { marks, errors }
}

/**
 * Saves the register in one batch. A changed mark is copied into
 * attendance_corrections before it is overwritten. Returns how many existing
 * marks changed.
 */
export async function saveRegister(db: Db, row: SessionRow, marks: Mark[], viewer: Viewer, reason: string): Promise<number> {
  const now = iso(Date.now())
  const before = await query<{ student_id: string; status: string; note: string }>(db, `SELECT student_id, status, note FROM attendance_marks WHERE session_id = ?1`, row.id)
  const previous = new Map(before.map((b) => [b.student_id, b]))
  const changed = marks.filter((m) => {
    const p = previous.get(m.studentId)
    return p && (p.status !== m.status || p.note !== m.note)
  })

  const statements = [
    ...changed.map((m) =>
      db
        .prepare(
          `INSERT INTO attendance_corrections (id, session_id, student_id, previous_status, new_status, previous_note, new_note, at, actor_role, actor_id, reason)
           SELECT ?1, session_id, student_id, status, ?4, note, ?5, ?6, ?7, ?8, ?9 FROM attendance_marks
            WHERE session_id = ?2 AND student_id = ?3 AND (status <> ?4 OR note <> ?5)`,
        )
        .bind(newId('att'), row.id, m.studentId, m.status, m.note, now, viewer.role, viewer.id, reason),
    ),
    ...marks.map((m) =>
      db
        .prepare(
          `INSERT INTO attendance_marks (session_id, student_id, status, note, marked_at, marked_by_role, marked_by_id) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
           ON CONFLICT (session_id, student_id) DO UPDATE SET status = excluded.status, note = excluded.note, marked_at = excluded.marked_at,
             marked_by_role = excluded.marked_by_role, marked_by_id = excluded.marked_by_id
           WHERE attendance_marks.status <> excluded.status OR attendance_marks.note <> excluded.note`,
        )
        .bind(row.id, m.studentId, m.status, m.note, now, viewer.role, viewer.id),
    ),
    db.prepare(`UPDATE class_sessions SET register_taken_at = COALESCE(register_taken_at, ?2), updated_at = ?2 WHERE id = ?1`).bind(row.id, now),
  ]
  await db.batch(statements)
  return changed.length
}

/* ------------------------------ figures ---------------------------------- */

export const percentOf = (present: number, late: number, absent: number) => {
  const counted = present + late + absent
  return counted ? Math.round(((present + late) / counted) * 100) : null
}

export const summary = (r: { present: number; late: number; absent: number; excused: number }): AttendanceSummaryDTO => ({
  present: r.present,
  late: r.late,
  absent: r.absent,
  excused: r.excused,
  percent: percentOf(r.present, r.late, r.absent),
})

/** Marks that count: held sessions with a register. */
const COUNTED = `s.status = 'SCHEDULED' AND s.register_taken_at IS NOT NULL`

/** Per student and course: counts of each mark over held sessions with a register. */
export async function attendanceByStudent(db: Db, courseIds: string[], studentId?: string) {
  if (!courseIds.length) return []
  return query<{ course_id: string; student_id: string; present: number; late: number; absent: number; excused: number }>(
    db,
    `SELECT s.course_id, m.student_id,
            SUM(m.status = 'PRESENT') AS present, SUM(m.status = 'LATE') AS late,
            SUM(m.status = 'ABSENT') AS absent, SUM(m.status = 'EXCUSED') AS excused
       FROM attendance_marks m JOIN class_sessions s ON s.id = m.session_id
      WHERE ${COUNTED} AND s.course_id IN (${placeholders(courseIds.length)}) ${studentId ? 'AND m.student_id = ?' : ''}
      GROUP BY s.course_id, m.student_id`,
    ...courseIds,
    ...(studentId ? [studentId] : []),
  )
}

async function heldCounts(db: Db, courseIds: string[]) {
  if (!courseIds.length) return new Map<string, number>()
  const rows = await query<{ course_id: string; n: number }>(
    db,
    `SELECT s.course_id, COUNT(*) AS n FROM class_sessions s WHERE ${COUNTED} AND s.course_id IN (${placeholders(courseIds.length)}) GROUP BY s.course_id`,
    ...courseIds,
  )
  return new Map(rows.map((r) => [r.course_id, r.n]))
}

/** Roster rows for a set of courses: active students with their attendance. */
async function courseStudents(db: Db, courseIds: string[]) {
  if (!courseIds.length) return []
  const [students, marks] = await Promise.all([
    query<{ course_id: string; student_id: string; student_no: string | null; name: string }>(
      db,
      `SELECT e.course_id, s.id AS student_id, s.student_no, s.name FROM course_enrolments e JOIN students s ON s.id = e.student_id
        WHERE e.status = 'ACTIVE' AND e.course_id IN (${placeholders(courseIds.length)}) ORDER BY s.name COLLATE NOCASE`,
      ...courseIds,
    ),
    attendanceByStudent(db, courseIds),
  ])
  const key = (c: string, s: string) => `${c}|${s}`
  const byKey = new Map(marks.map((m) => [key(m.course_id, m.student_id), m]))
  return students.map((s) => ({
    courseId: s.course_id,
    studentId: s.student_id,
    studentNo: s.student_no,
    name: s.name,
    ...summary(byKey.get(key(s.course_id, s.student_id)) ?? { present: 0, late: 0, absent: 0, excused: 0 }),
  }))
}

export async function teacherAttendance(db: Db, teacherId: string): Promise<TeacherAttendanceDTO> {
  const now = Date.now()
  const courses = await query<{ id: string; title: string }>(db, `SELECT id, title FROM courses WHERE instructor_id = ?1 ORDER BY position, id`, teacherId)
  const ids = courses.map((c) => c.id)
  const [pending, held, students] = await Promise.all([
    query<SessionRow>(
      db,
      `${SELECT_SESSION} WHERE c.instructor_id = ?1 AND s.status = 'SCHEDULED' AND s.register_taken_at IS NULL AND s.starts_at <= ?2 ORDER BY s.starts_at DESC`,
      teacherId,
      iso(now),
    ),
    heldCounts(db, ids),
    courseStudents(db, ids),
  ])
  const due = pending.filter((r) => registerState(r, now) === 'DUE')
  return {
    registersDue: due.map((r) => toSession(r, now)),
    registersMissed: pending.length - due.length,
    courses: courses.map((c) => ({
      courseId: c.id,
      title: c.title,
      sessionsHeld: held.get(c.id) ?? 0,
      students: students.filter((s) => s.courseId === c.id).map(({ courseId: _c, ...rest }) => rest),
    })),
  }
}

/** Attendance % per active student on each course, for the roster. */
export async function rosterAttendance(db: Db, courseIds: string[]): Promise<Map<string, number | null>> {
  const rows = await attendanceByStudent(db, courseIds)
  return new Map(rows.map((r) => [`${r.course_id}|${r.student_id}`, percentOf(r.present, r.late, r.absent)]))
}

/** Recent sessions on one course, newest first, for the office. */
export async function courseSessions(db: Db, courseId: string, limit = 60): Promise<ClassSessionDTO[]> {
  const rows = await query<SessionRow>(db, `${SELECT_SESSION} WHERE s.course_id = ?1 ORDER BY s.starts_at DESC LIMIT ?2`, courseId, limit)
  const now = Date.now()
  return rows.map((r) => toSession(r, now))
}

export async function courseAttendanceStudents(db: Db, courseId: string) {
  return (await courseStudents(db, [courseId])).map(({ courseId: _c, ...rest }) => rest)
}

/* ------------------------------ student ---------------------------------- */

/** Sessions on the student's active, published courses in a window, with their own mark. */
export async function studentTimetable(db: Db, studentId: string, from: string, to: string) {
  const rows = await query<SessionRow & { my_status: AttendanceStatus | null }>(
    db,
    `${SELECT_SESSION}
       JOIN course_enrolments e ON e.course_id = c.id AND e.student_id = ?1 AND e.status = 'ACTIVE'
       LEFT JOIN attendance_marks mine ON mine.session_id = s.id AND mine.student_id = ?1
      WHERE c.status = 'PUBLISHED' AND s.starts_at >= ?2 AND s.starts_at < ?3
      ORDER BY s.starts_at, s.id`.replace('SELECT s.*,', 'SELECT s.*, mine.status AS my_status,'),
    studentId,
    from,
    to,
  )
  return rows.map((r) => {
    const { registerState: _r, teacherEditableUntil: _t, counts: _c, registerTakenAt: _g, ...rest } = toSession(r)
    return { ...rest, myStatus: r.my_status }
  })
}

/** The student's own marks on one course, newest first. Held sessions with a register only. */
export async function studentMarks(db: Db, studentId: string, courseId: string, limit = 20) {
  return query<{ sessionId: string; title: string; startsAt: string; status: AttendanceStatus; note: string }>(
    db,
    `SELECT s.id AS sessionId, s.title, s.starts_at AS startsAt, m.status, m.note
       FROM attendance_marks m JOIN class_sessions s ON s.id = m.session_id
      WHERE m.student_id = ?1 AND s.course_id = ?2 AND ${COUNTED}
      ORDER BY s.starts_at DESC LIMIT ?3`,
    studentId,
    courseId,
    limit,
  )
}
