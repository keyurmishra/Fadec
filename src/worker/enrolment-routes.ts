/*
  /api/admin course and enrolment routes (M4). Mounted inside the admin app,
  so its admin check runs first: no session answers 401, a non-admin 404.

  Courses are never deleted: archiving hides one from students and freezes it
  for the office, and restoring brings it back unpublished, for its teacher to
  publish again. Every change is written in one batch with its audit row.
*/
import { Hono } from 'hono'

import type { CourseStatus } from '../contracts/catalog'
import type { FieldErrors } from '../shared/validation'
import { auditStatement } from './auth/accounts'
import type { Caller } from './auth/identity'
import {
  adminCourse,
  adminCourseDetail,
  adminCourses,
  byCohort,
  byIds,
  categoriesInUse,
  courseInput,
  enrolCounts,
  enrolmentStatus,
  enrolStatements,
  existingStudentIds,
  instructorOptions,
  newCourseId,
  searchStudents,
  studentEnrolments,
  studentUserId,
  uniqueSlug,
  withdrawStatements,
} from './enrolment'
import type { Env } from './env'
import { apiError, badJson, invalid } from './errors'
import { readBody, str } from './http'

export const enrolmentAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

const iso = (ms: number) => new Date(ms).toISOString()
const COURSE_NOT_FOUND = 'That course could not be found.'
const ARCHIVED = 'This course is archived. Restore it first.'
/** Enrolling more at once than this is refused, so one request cannot run away with D1. */
const MAX_PER_REQUEST = 500

enrolmentAdmin.get('/courses', async (c) => {
  c.header('cache-control', 'no-store')
  const db = c.env.DB
  const [items, instructors, categories] = await Promise.all([adminCourses(db), instructorOptions(db), categoriesInUse(db)])
  return c.json({ items, instructors, categories })
})

enrolmentAdmin.post('/courses', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const { values, errors } = await courseInput(db, body, false)
  if (Object.keys(errors).length) return invalid(errors)

  const now = Date.now()
  const id = newCourseId()
  const slug = await uniqueSlug(db, values.title!)
  await db.batch([
    db
      .prepare(
        `INSERT INTO courses (id, slug, title, summary, category, level, status, instructor_id, thumbnail_url, assignment_count, completion_percent, position, created_at, updated_at, published_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'DRAFT', ?7, NULL, 0, 0,
                 (SELECT COALESCE(MAX(position), 0) + 1 FROM courses WHERE instructor_id = ?7), ?8, ?8, NULL)`,
      )
      .bind(id, slug, values.title, values.summary, values.category, values.level, values.instructorId, iso(now)),
    auditStatement(db, actor.user.id, 'COURSE_CREATED', null, `Instructor: ${(await instructorOptions(db)).find((o) => o.teacherId === values.instructorId)!.name}`, now, id),
  ])
  return c.json(await adminCourseDetail(db, id), 201)
})

enrolmentAdmin.get('/courses/:courseId', async (c) => {
  c.header('cache-control', 'no-store')
  const detail = await adminCourseDetail(c.env.DB, c.req.param('courseId'))
  return detail ? c.json(detail) : apiError(404, COURSE_NOT_FOUND)
})

enrolmentAdmin.patch('/courses/:courseId', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const course = await adminCourse(db, c.req.param('courseId'))
  if (!course) return apiError(404, COURSE_NOT_FOUND)
  if (course.status === 'ARCHIVED') return apiError(409, ARCHIVED)
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const { values, errors } = await courseInput(db, body, true)
  if (Object.keys(errors).length) return invalid(errors)

  const now = Date.now()
  const statements: D1PreparedStatement[] = []
  const changed: string[] = []
  const set = (column: string, value: unknown, label: string) => {
    statements.push(db.prepare(`UPDATE courses SET ${column} = ?2, updated_at = ?3 WHERE id = ?1`).bind(course.id, value, iso(now)))
    changed.push(label)
  }
  if (values.title !== undefined && values.title !== course.title) {
    set('title', values.title, 'title')
    set('slug', await uniqueSlug(db, values.title, course.id), 'address')
  }
  if (values.summary !== undefined && values.summary !== course.summary) set('summary', values.summary, 'summary')
  if (values.category !== undefined && values.category !== course.category) set('category', values.category, 'category')
  if (values.level !== undefined && values.level !== course.level) set('level', values.level, 'level')
  if (changed.length) statements.push(auditStatement(db, actor.user.id, 'COURSE_UPDATED', null, `Changed: ${changed.filter((x) => x !== 'address').join(', ')}`, now, course.id))

  if (values.instructorId !== undefined && values.instructorId !== course.instructor.teacherId) {
    const to = (await instructorOptions(db)).find((o) => o.teacherId === values.instructorId)!
    // Positioned last in the new teacher's studio list.
    statements.push(
      db
        .prepare(
          `UPDATE courses SET instructor_id = ?2, position = (SELECT COALESCE(MAX(position), 0) + 1 FROM courses WHERE instructor_id = ?2), updated_at = ?3 WHERE id = ?1`,
        )
        .bind(course.id, to.teacherId, iso(now)),
      auditStatement(db, actor.user.id, 'COURSE_REASSIGNED', null, `${course.instructor.name} → ${to.name}`, now + 1, course.id),
    )
  }
  if (statements.length) await db.batch(statements)
  return c.json(await adminCourseDetail(db, course.id))
})

/** Archive or restore. A restored course comes back unpublished (or draft, if it never was published). */
enrolmentAdmin.post('/courses/:courseId/archive', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const course = await adminCourse(db, c.req.param('courseId'))
  if (!course) return apiError(404, COURSE_NOT_FOUND)
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  if (typeof body.archived !== 'boolean') return invalid({ archived: 'Say whether to archive or restore the course.' })
  const archive = body.archived
  if (archive === (course.status === 'ARCHIVED')) return c.json(await adminCourseDetail(db, course.id))

  const now = Date.now()
  const to: CourseStatus = archive ? 'ARCHIVED' : course.publishedAt ? 'UNPUBLISHED' : 'DRAFT'
  await db.batch([
    db.prepare(`UPDATE courses SET status = ?3, updated_at = ?4 WHERE id = ?1 AND status = ?2`).bind(course.id, course.status, to, iso(now)),
    auditStatement(db, actor.user.id, archive ? 'COURSE_ARCHIVED' : 'COURSE_RESTORED', null, archive ? `Was ${course.status.toLowerCase()}` : `Now ${to.toLowerCase()}`, now, course.id),
  ])
  return c.json(await adminCourseDetail(db, course.id))
})

/** Enrol chosen students or a whole cohort. Active ones are left alone, withdrawn ones re-enrolled. */
enrolmentAdmin.post('/courses/:courseId/enrolments', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const course = await adminCourse(db, c.req.param('courseId'))
  if (!course) return apiError(404, COURSE_NOT_FOUND)
  if (course.status === 'ARCHIVED') return apiError(409, ARCHIVED)
  const body = await readBody(c.req.raw)
  if (!body) return badJson()

  const errors: FieldErrors = {}
  const ids = Array.isArray(body.studentIds) ? [...new Set(body.studentIds.filter((x): x is string => typeof x === 'string'))] : null
  const cohort = str(body.cohort)
  let target
  if (ids && cohort) errors.studentIds = 'Choose students or a cohort, not both.'
  else if (ids) {
    if (!ids.length) errors.studentIds = 'Choose at least one student.'
    else if (ids.length > MAX_PER_REQUEST) errors.studentIds = `Enrol at most ${MAX_PER_REQUEST} students at a time.`
    else {
      const known = await existingStudentIds(db, ids)
      const unknown = ids.filter((id) => !known.has(id))
      if (unknown.length) errors.studentIds = `${unknown.length === 1 ? 'One chosen student no longer exists' : `${unknown.length} chosen students no longer exist`}. Search again.`
      else target = byIds(ids)
    }
  } else if (cohort) target = byCohort(cohort)
  else errors.studentIds = 'Choose at least one student, or a cohort.'
  if (Object.keys(errors).length) return invalid(errors)

  const counts = await enrolCounts(db, course.id, target!)
  if (cohort && counts.total === 0) return invalid({ cohort: 'No students are in that cohort.' })
  if (counts.total > MAX_PER_REQUEST) return invalid({ cohort: `That cohort has more than ${MAX_PER_REQUEST} students. Enrol them in smaller groups.` })

  const now = Date.now()
  const changes = counts.enrolled + counts.reenrolled
  if (changes) {
    const what = [counts.enrolled && `${counts.enrolled} enrolled`, counts.reenrolled && `${counts.reenrolled} re-enrolled`].filter(Boolean).join(', ')
    await db.batch([
      ...enrolStatements(db, course.id, target!, actor.user.id, now),
      auditStatement(db, actor.user.id, 'STUDENTS_ENROLLED', null, cohort ? `${what} from cohort ${cohort}` : what, now, course.id),
    ])
  }
  return c.json({ enrolled: counts.enrolled, reenrolled: counts.reenrolled, alreadyActive: counts.alreadyActive, detail: await adminCourseDetail(db, course.id) })
})

/** Withdraw one student. Their submissions, marks and attempts stay; they lose access at once. */
enrolmentAdmin.post('/courses/:courseId/enrolments/:studentId/withdraw', async (c) => {
  const actor = c.get('admin')
  const db = c.env.DB
  const course = await adminCourse(db, c.req.param('courseId'))
  if (!course) return apiError(404, COURSE_NOT_FOUND)
  const studentId = c.req.param('studentId')
  const current = await enrolmentStatus(db, course.id, studentId)
  if (!current) return apiError(404, 'That student is not enrolled on this course.')
  if (current.status !== 'ACTIVE') return apiError(409, 'That student is already withdrawn.')
  const body = (await readBody(c.req.raw)) ?? {}
  const note = str(body.note)
  if (note.length > 500) return invalid({ note: 'Keep the reason under 500 characters.' })

  const now = Date.now()
  await db.batch([
    ...withdrawStatements(db, course.id, studentId, actor.user.id, note, now),
    auditStatement(db, actor.user.id, 'STUDENT_WITHDRAWN', await studentUserId(db, studentId), note, now, course.id),
  ])
  return c.json(await adminCourseDetail(db, course.id))
})

enrolmentAdmin.get('/students', async (c) => {
  c.header('cache-control', 'no-store')
  return c.json({ items: await searchStudents(c.env.DB, c.req.query('q') ?? '') })
})

enrolmentAdmin.get('/students/:studentId/enrolments', async (c) => {
  c.header('cache-control', 'no-store')
  const result = await studentEnrolments(c.env.DB, c.req.param('studentId'))
  return result ? c.json(result) : apiError(404, 'That student could not be found.')
})
