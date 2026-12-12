/*
  Routes for class sessions, attendance and monthly progress (M6).

  Teacher routes take the teacher from the signed session and only reach
  their own courses. Student routes take the student from the session and
  only reach active enrolments on published courses. Office routes sit behind
  the admin check in auth/admin-routes.ts. Anything outside the caller's reach
  answers 404, never 403.
*/
import { Hono } from 'hono'

import { MAX_REPEAT_WEEKS, cancelSession, courseAttendanceStudents, courseSessions, createSessions, editRights, fieldsOf, readMarks, saveRegister, sessionById, sessionFields, sessionRegister, studentMarks, studentTimetable, summary, attendanceByStudent, teacherAttendance, teacherCourseOptions, teacherSession, teacherSessions, updateSession } from './attendance'
import { auditStatement } from './auth/accounts'
import type { Caller } from './auth/identity'
import { studentFrom, teacherFrom } from './auth/identity'
import type { Env } from './env'
import { apiError, badJson, invalid } from './errors'
import { readBody, str } from './http'
import { performance } from './performance'
import { query, queryOne, type Db } from '../teacher/sql'

const DAY = 864e5
const iso = (ms: number) => new Date(ms).toISOString()

const noTeacher = () => apiError(401, 'Sign in to the teaching studio to continue.')
const noStudent = () => apiError(401, 'Sign in to the student portal to continue.')
const sessionNotFound = () => apiError(404, 'That session could not be found.')
const courseNotFound = () => apiError(404, 'That course could not be found.')
const studentNotFound = () => apiError(404, 'That student could not be found on this course.')

/** A window from the query string, defaulting to yesterday plus four weeks, at most 120 days. */
function windowFrom(fromRaw: string | undefined, toRaw: string | undefined): { from: string; to: string } | null {
  const now = Date.now()
  const from = fromRaw ? Date.parse(fromRaw) : now - DAY
  const to = toRaw ? Date.parse(toRaw) : from + 29 * DAY
  if (Number.isNaN(from) || Number.isNaN(to) || to <= from || to - from > 120 * DAY) return null
  return { from: iso(from), to: iso(to) }
}

async function courseTitle(db: Db, courseId: string) {
  return (await queryOne<{ title: string }>(db, `SELECT title FROM courses WHERE id = ?1`, courseId))?.title ?? null
}

/** A student with any enrolment, past or present, on the course: their history stays viewable. */
async function enrolledStudent(db: Db, courseId: string, studentId: string) {
  return queryOne<{ id: string; name: string }>(
    db,
    `SELECT s.id, s.name FROM course_enrolments e JOIN students s ON s.id = e.student_id WHERE e.course_id = ?1 AND e.student_id = ?2`,
    courseId,
    studentId,
  )
}

/* ------------------------------ teacher ---------------------------------- */

export const teacherAttendanceRoutes = new Hono<{ Bindings: Env }>()

teacherAttendanceRoutes.get('/sessions', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const window = windowFrom(c.req.query('from'), c.req.query('to'))
  if (!window) return invalid({ from: 'Choose a window of up to 120 days.' })
  const [items, courses] = await Promise.all([teacherSessions(c.env.DB, teacher.teacherId, window.from, window.to), teacherCourseOptions(c.env.DB, teacher.teacherId)])
  c.header('cache-control', 'no-store')
  return c.json({ ...window, items, courses })
})

teacherAttendanceRoutes.post('/sessions', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const courseId = str(body.courseId)
  const course = await queryOne<{ id: string; status: string }>(db, `SELECT id, status FROM courses WHERE id = ?1 AND instructor_id = ?2`, courseId, teacher.teacherId)
  const { values, errors } = sessionFields(body, null)
  if (!course) errors.courseId = 'Choose one of your courses.'
  else if (course.status === 'ARCHIVED') errors.courseId = 'This course is archived, so no sessions can be added.'
  const repeat = body.repeatWeeks === undefined ? 1 : Number(body.repeatWeeks)
  if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_REPEAT_WEEKS) errors.repeatWeeks = `Repeat for 1 to ${MAX_REPEAT_WEEKS} weeks.`
  if (Object.keys(errors).length) return invalid(errors)
  return c.json(await createSessions(db, teacher.teacherId, courseId, values, repeat), 201)
})

teacherAttendanceRoutes.get('/sessions/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const row = await teacherSession(c.env.DB, teacher.teacherId, c.req.param('id'))
  if (!row) return sessionNotFound()
  c.header('cache-control', 'no-store')
  return c.json(await sessionRegister(c.env.DB, row, { role: 'TEACHER', id: teacher.teacherId }))
})

teacherAttendanceRoutes.patch('/sessions/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const row = await teacherSession(db, teacher.teacherId, c.req.param('id'))
  if (!row) return sessionNotFound()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  if (row.status === 'CANCELLED') return apiError(409, 'This session was cancelled. Schedule a new one instead.')
  if (row.course_status === 'ARCHIVED') return apiError(409, 'This course is archived.')
  const timing = body.startsAt !== undefined || body.durationMinutes !== undefined
  if (timing && (row.register_taken_at || Date.parse(row.starts_at) <= Date.now())) {
    return apiError(409, 'This session has started, so its time can no longer change.')
  }
  const { values, errors } = sessionFields(body, fieldsOf(row))
  if (Object.keys(errors).length) return invalid(errors)
  return c.json(await updateSession(db, teacher.teacherId, row, values))
})

teacherAttendanceRoutes.post('/sessions/:id/cancel', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const row = await teacherSession(db, teacher.teacherId, c.req.param('id'))
  if (!row) return sessionNotFound()
  const body = (await readBody(c.req.raw)) ?? {}
  const note = str(body.note)
  if (note.length > 300) return invalid({ note: 'Keep the note to 300 characters.' })
  if (row.status === 'CANCELLED') return apiError(409, 'This session is already cancelled.')
  const cancelled = await cancelSession(db, row, note)
  if (!cancelled) return apiError(409, 'This session already has a register, so it cannot be cancelled.')
  return c.json(cancelled)
})

teacherAttendanceRoutes.put('/sessions/:id/register', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const row = await teacherSession(db, teacher.teacherId, c.req.param('id'))
  if (!row) return sessionNotFound()
  const viewer = { role: 'TEACHER' as const, id: teacher.teacherId }
  const rights = editRights(row, viewer)
  if (!rights.canEdit) return apiError(409, rights.lockedReason ?? 'This register cannot be changed.')
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const { marks, errors } = await readMarks(db, row, body)
  if (Object.keys(errors).length) return invalid(errors)
  await saveRegister(db, row, marks, viewer, '')
  return c.json(await sessionRegister(db, (await sessionById(db, row.id))!, viewer))
})

teacherAttendanceRoutes.get('/attendance', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  c.header('cache-control', 'no-store')
  return c.json(await teacherAttendance(c.env.DB, teacher.teacherId))
})

/** Class-wide figures for one or all of the teacher's courses, or one student's. */
teacherAttendanceRoutes.get('/performance', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const courseId = c.req.query('courseId') ?? ''
  const studentId = c.req.query('studentId') ?? ''
  const own = await query<{ id: string; title: string }>(db, `SELECT id, title FROM courses WHERE instructor_id = ?1`, teacher.teacherId)
  let courseIds = own.map((r) => r.id)
  let title: string | null = null
  if (courseId) {
    const course = own.find((r) => r.id === courseId)
    if (!course) return courseNotFound()
    courseIds = [course.id]
    title = course.title
  }
  let student: { id: string; name: string } | null = null
  if (studentId) {
    if (!courseId) return invalid({ studentId: 'Choose a course first.' })
    student = await enrolledStudent(db, courseId, studentId)
    if (!student) return studentNotFound()
  }
  c.header('cache-control', 'no-store')
  return c.json(await performance(db, { courseIds, studentId: student?.id }, { courseId: courseId || null, courseTitle: title, studentId: student?.id ?? null, studentName: student?.name ?? null }))
})

/* ------------------------------ student ---------------------------------- */

export const studentAttendanceRoutes = new Hono<{ Bindings: Env }>()

studentAttendanceRoutes.get('/timetable', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const now = Date.now()
  const from = iso(now - 7 * DAY)
  const to = iso(now + 42 * DAY)
  c.header('cache-control', 'no-store')
  return c.json({ from, to, items: await studentTimetable(c.env.DB, student.id, from, to) })
})

studentAttendanceRoutes.get('/progress', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const db = c.env.DB
  const courses = await query<{ id: string; title: string }>(
    db,
    `SELECT c.id, c.title FROM course_enrolments e JOIN courses c ON c.id = e.course_id
      WHERE e.student_id = ?1 AND e.status = 'ACTIVE' AND c.status = 'PUBLISHED' ORDER BY c.title COLLATE NOCASE`,
    student.id,
  )
  const ids = courses.map((r) => r.id)
  const [overall, marks, perCourse, recent] = await Promise.all([
    performance(db, { courseIds: ids, studentId: student.id }, { courseId: null, courseTitle: null, studentId: student.id, studentName: student.name }),
    attendanceByStudent(db, ids, student.id),
    Promise.all(courses.map((r) => performance(db, { courseIds: [r.id], studentId: student.id }, { courseId: r.id, courseTitle: r.title, studentId: student.id, studentName: student.name }))),
    Promise.all(courses.map((r) => studentMarks(db, student.id, r.id))),
  ])
  c.header('cache-control', 'no-store')
  return c.json({
    overall,
    courses: courses.map((r, i) => ({
      courseId: r.id,
      title: r.title,
      attendance: summary(marks.find((m) => m.course_id === r.id) ?? { present: 0, late: 0, absent: 0, excused: 0 }),
      performance: perCourse[i],
      recent: recent[i],
    })),
  })
})

/* ------------------------------ office ----------------------------------- */

export const attendanceAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

attendanceAdmin.get('/courses/:id/attendance', async (c) => {
  const db = c.env.DB
  const courseId = c.req.param('id')
  const title = await courseTitle(db, courseId)
  if (title === null) return courseNotFound()
  const [sessions, students, perf] = await Promise.all([
    courseSessions(db, courseId),
    courseAttendanceStudents(db, courseId),
    performance(db, { courseIds: [courseId] }, { courseId, courseTitle: title, studentId: null, studentName: null }),
  ])
  c.header('cache-control', 'no-store')
  return c.json({ sessions, students, performance: perf })
})

attendanceAdmin.get('/courses/:id/performance', async (c) => {
  const db = c.env.DB
  const courseId = c.req.param('id')
  const title = await courseTitle(db, courseId)
  if (title === null) return courseNotFound()
  const studentId = c.req.query('studentId') ?? ''
  const student = studentId ? await enrolledStudent(db, courseId, studentId) : null
  if (studentId && !student) return studentNotFound()
  c.header('cache-control', 'no-store')
  return c.json(await performance(db, { courseIds: [courseId], studentId: student?.id }, { courseId, courseTitle: title, studentId: student?.id ?? null, studentName: student?.name ?? null }))
})

attendanceAdmin.get('/sessions/:id', async (c) => {
  const admin = c.get('admin')
  const row = await sessionById(c.env.DB, c.req.param('id'))
  if (!row) return sessionNotFound()
  c.header('cache-control', 'no-store')
  return c.json(await sessionRegister(c.env.DB, row, { role: 'ADMIN', id: admin.user.id }))
})

attendanceAdmin.put('/sessions/:id/register', async (c) => {
  const admin = c.get('admin')
  const db = c.env.DB
  const row = await sessionById(db, c.req.param('id'))
  if (!row) return sessionNotFound()
  const viewer = { role: 'ADMIN' as const, id: admin.user.id }
  const rights = editRights(row, viewer)
  if (!rights.canEdit) return apiError(409, rights.lockedReason ?? 'This register cannot be changed.')
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const reason = str(body.reason)
  const { marks, errors } = await readMarks(db, row, body)
  if (reason.length < 5 || reason.length > 300) errors.reason = 'Give a reason of 5–300 characters. It is kept with the correction.'
  if (Object.keys(errors).length) return invalid(errors)
  const changed = await saveRegister(db, row, marks, viewer, reason)
  await db.batch([auditStatement(db, admin.user.id, 'ATTENDANCE_CORRECTED', null, `${row.title} (${row.starts_at.slice(0, 10)}): ${changed} mark${changed === 1 ? '' : 's'} changed. ${reason}`, Date.now(), row.course_id)])
  return c.json(await sessionRegister(db, (await sessionById(db, row.id))!, viewer))
})
