/*
  Routes for announcements (M7).

  Teacher routes take the teacher from the signed session: a teacher manages
  only what they wrote, posts only to their own published courses, and reads
  the office's notices meant for them. Student routes take the student from
  the session. Office routes sit behind the admin check in
  auth/admin-routes.ts. Anything outside the caller's reach answers 404.
*/
import { Hono } from 'hono'

import { auditStatement } from './auth/accounts'
import type { Caller } from './auth/identity'
import { studentFrom, teacherFrom } from './auth/identity'
import {
  allAnnouncements,
  announcementById,
  announcementDetail,
  authorName,
  announcementFields,
  courseIdsOf,
  createAnnouncement,
  everyCourse,
  managedList,
  markRead,
  studentAnnouncements,
  studentUnread,
  studentVisible,
  teacherAuthored,
  teacherCourses,
  teacherInbox,
  teacherOwn,
  teacherVisible,
  updateAnnouncement,
  withdrawAnnouncement,
  type Actor,
  type AnnouncementRow,
  type CourseOption,
} from './announcements'
import { deliverSoon, emailSettings } from './email'
import type { Env } from './env'
import { announcementEmails } from './notifications'
import { apiError, badJson, invalid } from './errors'
import { readBody } from './http'
import { queryOne, type Db } from '../teacher/sql'

const noTeacher = () => apiError(401, 'Sign in to the teaching studio to continue.')
const noStudent = () => apiError(401, 'Sign in to the student portal to continue.')
const notFound = () => apiError(404, 'That announcement could not be found.')
const withdrawnConflict = () => apiError(409, 'This announcement was withdrawn. Post a new one instead.')

const options = (courses: CourseOption[]) => courses.map((c) => ({ id: c.id, title: c.title, archived: c.status === 'ARCHIVED' }))

type Ctx = { env: Env; executionCtx: { waitUntil(promise: Promise<unknown>): void }; req: { url: string } }

async function save(c: Ctx, db: Db, actor: Actor, row: AnnouncementRow | null, body: Record<string, unknown>, courses: CourseOption[]) {
  const current = row ? { ...row, course_ids: await courseIdsOf(db, row.id) } : null
  const { values, errors } = announcementFields(body, { courses, office: actor.role === 'ADMIN', current })
  if (Object.keys(errors).length) return { errors }
  const saved = row ? await updateAnnouncement(db, actor, row, values) : await createAnnouncement(db, actor, values)
  const publishedNow = saved.status === 'PUBLISHED' && row?.status !== 'PUBLISHED'
  if (publishedNow) {
    // Emailed once, on publishing. Later edits are not emailed again.
    const emails = await announcementEmails(db, emailSettings(c.env).mode, { ...saved, author: authorName(saved) }, new URL(c.req.url).origin)
    if (emails.length) {
      await db.batch(emails)
      deliverSoon(c)
    }
  }
  return { saved, publishedNow }
}

/* ------------------------------ teacher ---------------------------------- */

export const teacherAnnouncementRoutes = new Hono<{ Bindings: Env }>()

teacherAnnouncementRoutes.get('/announcements', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const actor: Actor = { role: 'TEACHER', id: teacher.teacherId }
  const [rows, fromOffice, courses] = await Promise.all([teacherAuthored(db, teacher.teacherId), teacherInbox(db, teacher.teacherId), teacherCourses(db, teacher.teacherId)])
  c.header('cache-control', 'no-store')
  return c.json({ mine: await managedList(db, rows, actor), fromOffice, unreadFromOffice: fromOffice.filter((a) => !a.readAt).length, courses: options(courses) })
})

teacherAnnouncementRoutes.post('/announcements', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const actor: Actor = { role: 'TEACHER', id: teacher.teacherId }
  const result = await save(c, db, actor, null, body, await teacherCourses(db, teacher.teacherId))
  if ('errors' in result) return invalid(result.errors!)
  return c.json(await announcementDetail(db, result.saved!, actor), 201)
})

teacherAnnouncementRoutes.get('/announcements/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const row = await teacherOwn(c.env.DB, teacher.teacherId, c.req.param('id'))
  if (!row) return notFound()
  c.header('cache-control', 'no-store')
  return c.json(await announcementDetail(c.env.DB, row, { role: 'TEACHER', id: teacher.teacherId }))
})

teacherAnnouncementRoutes.patch('/announcements/:id', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const row = await teacherOwn(db, teacher.teacherId, c.req.param('id'))
  if (!row) return notFound()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  if (row.status === 'WITHDRAWN') return withdrawnConflict()
  const actor: Actor = { role: 'TEACHER', id: teacher.teacherId }
  const result = await save(c, db, actor, row, body, await teacherCourses(db, teacher.teacherId))
  if ('errors' in result) return invalid(result.errors!)
  return c.json(await announcementDetail(db, result.saved!, actor))
})

teacherAnnouncementRoutes.post('/announcements/:id/withdraw', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const db = c.env.DB
  const row = await teacherOwn(db, teacher.teacherId, c.req.param('id'))
  if (!row) return notFound()
  if (row.status === 'WITHDRAWN') return apiError(409, 'This announcement is already withdrawn.')
  const actor: Actor = { role: 'TEACHER', id: teacher.teacherId }
  return c.json(await announcementDetail(db, await withdrawAnnouncement(db, actor, row), actor))
})

/** A teacher opens a notice from the office. */
teacherAnnouncementRoutes.post('/announcements/:id/read', async (c) => {
  const teacher = await teacherFrom(c)
  if (!teacher) return noTeacher()
  const row = await teacherVisible(c.env.DB, teacher.teacherId, c.req.param('id'))
  if (!row) return notFound()
  return c.json(await markRead(c.env.DB, 'TEACHER', teacher.teacherId, row))
})

/* ------------------------------ student ---------------------------------- */

export const studentAnnouncementRoutes = new Hono<{ Bindings: Env }>()

studentAnnouncementRoutes.get('/announcements', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const db = c.env.DB
  const courseId = c.req.query('courseId') || null
  if (courseId) {
    const enrolled = await queryOne<{ ok: number }>(
      db,
      `SELECT 1 AS ok FROM course_enrolments e JOIN courses c ON c.id = e.course_id WHERE e.course_id = ?1 AND e.student_id = ?2 AND c.status = 'PUBLISHED'`,
      courseId,
      student.id,
    )
    if (!enrolled) return apiError(404, 'That course could not be found.')
  }
  const [items, unread] = await Promise.all([studentAnnouncements(db, student.id, courseId), studentUnread(db, student.id)])
  c.header('cache-control', 'no-store')
  return c.json({ items, unread })
})

studentAnnouncementRoutes.get('/announcements/unread-count', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  c.header('cache-control', 'no-store')
  return c.json({ unread: await studentUnread(c.env.DB, student.id) })
})

studentAnnouncementRoutes.post('/announcements/:id/read', async (c) => {
  const student = await studentFrom(c)
  if (!student) return noStudent()
  const row = await studentVisible(c.env.DB, student.id, c.req.param('id'))
  if (!row) return notFound()
  return c.json(await markRead(c.env.DB, 'STUDENT', student.id, row))
})

/* ------------------------------ office ----------------------------------- */

export const announcementAdmin = new Hono<{ Bindings: Env; Variables: { admin: Caller } }>()

const officeActor = (admin: Caller): Actor => ({ role: 'ADMIN', id: admin.user.id })

announcementAdmin.get('/announcements', async (c) => {
  const db = c.env.DB
  const [rows, courses] = await Promise.all([allAnnouncements(db), everyCourse(db)])
  c.header('cache-control', 'no-store')
  return c.json({ items: await managedList(db, rows, officeActor(c.get('admin'))), courses: options(courses) })
})

announcementAdmin.post('/announcements', async (c) => {
  const admin = c.get('admin')
  const db = c.env.DB
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  const actor = officeActor(admin)
  const result = await save(c, db, actor, null, body, await everyCourse(db))
  if ('errors' in result) return invalid(result.errors!)
  if (result.publishedNow) await db.batch([auditStatement(db, admin.user.id, 'ANNOUNCEMENT_PUBLISHED', null, result.saved!.title, Date.now(), null)])
  return c.json(await announcementDetail(db, result.saved!, actor), 201)
})

announcementAdmin.get('/announcements/:id', async (c) => {
  const row = await announcementById(c.env.DB, c.req.param('id'))
  if (!row) return notFound()
  c.header('cache-control', 'no-store')
  return c.json(await announcementDetail(c.env.DB, row, officeActor(c.get('admin'))))
})

announcementAdmin.patch('/announcements/:id', async (c) => {
  const admin = c.get('admin')
  const db = c.env.DB
  const row = await announcementById(db, c.req.param('id'))
  if (!row) return notFound()
  const body = await readBody(c.req.raw)
  if (!body) return badJson()
  if (row.status === 'WITHDRAWN') return withdrawnConflict()
  if (row.author_role !== 'ADMIN') return apiError(409, 'Only its teacher can edit this post. The office can withdraw it.')
  const actor = officeActor(admin)
  const result = await save(c, db, actor, row, body, await everyCourse(db))
  if ('errors' in result) return invalid(result.errors!)
  if (result.publishedNow) await db.batch([auditStatement(db, admin.user.id, 'ANNOUNCEMENT_PUBLISHED', null, result.saved!.title, Date.now(), null)])
  return c.json(await announcementDetail(db, result.saved!, actor))
})

announcementAdmin.post('/announcements/:id/withdraw', async (c) => {
  const admin = c.get('admin')
  const db = c.env.DB
  const row = await announcementById(db, c.req.param('id'))
  if (!row) return notFound()
  if (row.status === 'WITHDRAWN') return apiError(409, 'This announcement is already withdrawn.')
  const actor = officeActor(admin)
  const saved = await withdrawAnnouncement(db, actor, row)
  const [courseId] = await courseIdsOf(db, row.id)
  await db.batch([auditStatement(db, admin.user.id, 'ANNOUNCEMENT_WITHDRAWN', null, `${row.title} (${row.author_role === 'ADMIN' ? 'office' : 'teacher'} post)`, Date.now(), courseId ?? null)])
  return c.json(await announcementDetail(db, saved, actor))
})
