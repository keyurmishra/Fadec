import { describe, expect, it } from 'vitest'

import { adminCookie, call, OTHER_TEACHER, STUDENT, studentCookie, TEACHER, teacherCookie, testDb } from './harness'

/*
  M4: the admin creates courses, assigns their instructor and enrols students.
  A withdrawal removes access at once and keeps every submission and mark.
  Teachers see their own rosters, students their own published courses.
*/
const admin = () => adminCookie()
const post = async (path: string, body: unknown) => call(path, { cookie: await admin(), body })
const patch = async (path: string, body: unknown) => call(path, { cookie: await admin(), method: 'PATCH', body })

let n = 0
async function newCourse(over: Record<string, unknown> = {}) {
  const res = await post('/api/admin/courses', {
    title: `Meteorology refresher ${++n}`,
    summary: 'Weather theory for licence holders returning to flying.',
    category: 'Ground school',
    level: 'INTERMEDIATE',
    instructorId: TEACHER.teacherId,
    ...over,
  })
  expect(res.status).toBe(201)
  return res.json as { id: string; slug: string; status: string; title: string }
}

describe('admin access', () => {
  it('answers 401 without a session and 404 to teachers and students', async () => {
    expect((await call('/api/admin/courses')).status).toBe(401)
    for (const cookie of [await teacherCookie(), await studentCookie()]) {
      expect((await call('/api/admin/courses', { cookie })).status).toBe(404)
      expect((await call('/api/admin/courses/crs-ppl', { cookie })).status).toBe(404)
      expect((await call('/api/admin/courses/crs-ppl/enrolments', { cookie, body: { studentIds: ['u-001'] } })).status).toBe(404)
      expect((await call('/api/admin/students?q=priya', { cookie })).status).toBe(404)
    }
    expect((await call('/api/admin/courses/crs-nope', { cookie: await admin() })).status).toBe(404)
  })
})

describe('creating and editing courses', () => {
  it('lists courses with server-counted enrolments and the instructors on offer', async () => {
    const res = await call('/api/admin/courses', { cookie: await admin() })
    const ppl = res.json.items.find((c: { id: string }) => c.id === 'crs-ppl')
    expect(ppl).toEqual(expect.objectContaining({ status: 'PUBLISHED', activeCount: 8, withdrawnCount: 0, instructor: expect.objectContaining({ teacherId: TEACHER.teacherId }) }))
    expect(res.json.instructors.find((i: { teacherId: string }) => i.teacherId === TEACHER.teacherId).canTeach).toBe(true)
    expect(res.json.categories).toEqual(expect.arrayContaining(['Licence', 'Rating']))
  })

  it('validates every field and refuses an instructor who could not open the course', async () => {
    const empty = await post('/api/admin/courses', {})
    expect(Object.keys(empty.json.fieldErrors).sort()).toEqual(['category', 'instructorId', 'level', 'summary', 'title'])
    await testDb()
      .prepare(`INSERT INTO teachers (id, name, email, department, headline) VALUES ('TCH-NOACCT', 'Capt. No Account', 'noacct@fadec.example', 'Ground', 'Instructor')`)
      .run()
    const res = await post('/api/admin/courses', { title: 'Radio work', summary: 'Phraseology for VFR flights.', category: 'Skills', level: 'INTRODUCTORY', instructorId: 'TCH-NOACCT' })
    expect(res.json.fieldErrors.instructorId).toBe('Capt. No Account has no active teacher account, so they could not open this course.')
  })

  it('creates a draft in the instructor’s studio only, with a unique address and an audit row', async () => {
    const first = await newCourse({ title: 'Human Performance' })
    const second = await newCourse({ title: 'Human performance!' })
    expect(first).toEqual(expect.objectContaining({ status: 'DRAFT', slug: 'human-performance' }))
    expect(second.slug).toBe('human-performance-2')

    const mine = await call('/api/teacher/courses', { cookie: await teacherCookie() })
    expect(mine.json.items.map((c: { id: string }) => c.id)).toContain(first.id)
    expect((await call(`/api/teacher/courses/${first.id}`, { cookie: await teacherCookie(OTHER_TEACHER) })).status).toBe(404)

    const log = await call('/api/admin/actions', { cookie: await admin() })
    expect(log.json.items.find((a: { action: string; targetCourse: string }) => a.action === 'COURSE_CREATED' && a.targetCourse === 'Human Performance')).toBeTruthy()
  })

  it('edits details and moves the course to a new instructor, who alone can open it', async () => {
    const course = await newCourse()
    const edited = await patch(`/api/admin/courses/${course.id}`, { title: 'Aviation weather', level: 'ADVANCED' })
    expect(edited.json).toEqual(expect.objectContaining({ title: 'Aviation weather', slug: 'aviation-weather', level: 'ADVANCED' }))
    expect((await patch(`/api/admin/courses/${course.id}`, { level: 'EXPERT' })).json.fieldErrors.level).toBeTruthy()

    const moved = await patch(`/api/admin/courses/${course.id}`, { instructorId: OTHER_TEACHER.teacherId })
    expect(moved.json.instructor.teacherId).toBe(OTHER_TEACHER.teacherId)
    expect((await call(`/api/teacher/courses/${course.id}`, { cookie: await teacherCookie() })).status).toBe(404)
    expect((await call(`/api/teacher/courses/${course.id}`, { cookie: await teacherCookie(OTHER_TEACHER) })).status).toBe(200)
    const log = await call('/api/admin/actions', { cookie: await admin() })
    expect(log.json.items.find((a: { action: string }) => a.action === 'COURSE_REASSIGNED').detail).toContain('→ Capt. Tomas Rehn')
  })
})

describe('enrolling and withdrawing', () => {
  it('enrols chosen students once, refuses unknown ones and reports what happened', async () => {
    const course = await newCourse()
    const res = await post(`/api/admin/courses/${course.id}/enrolments`, { studentIds: ['u-001', 'u-002', 'u-002'] })
    expect(res.json).toEqual(expect.objectContaining({ enrolled: 2, reenrolled: 0, alreadyActive: 0 }))
    expect(res.json.detail.enrolments.map((e: { studentId: string }) => e.studentId).sort()).toEqual(['u-001', 'u-002'])
    expect(res.json.detail.history.filter((h: { kind: string }) => h.kind === 'ENROLLED')).toHaveLength(2)

    const again = await post(`/api/admin/courses/${course.id}/enrolments`, { studentIds: ['u-001'] })
    expect(again.json).toEqual(expect.objectContaining({ enrolled: 0, alreadyActive: 1 }))

    const unknown = await post(`/api/admin/courses/${course.id}/enrolments`, { studentIds: ['u-001', 'no-such-student'] })
    expect(unknown.status).toBe(422)
    expect(unknown.json.fieldErrors.studentIds).toBe('One chosen student no longer exists. Search again.')
    expect((await post(`/api/admin/courses/${course.id}/enrolments`, {})).json.fieldErrors.studentIds).toBeTruthy()
    expect((await post(`/api/admin/courses/${course.id}/enrolments`, { studentIds: ['u-001'], cohort: 'PPL 2026-A' })).status).toBe(422)
  })

  it('enrols a whole cohort in one request', async () => {
    const course = await newCourse()
    await post(`/api/admin/courses/${course.id}/enrolments`, { studentIds: ['u-009'] })
    const res = await post(`/api/admin/courses/${course.id}/enrolments`, { cohort: 'CPL 2026-A' })
    expect(res.json).toEqual(expect.objectContaining({ enrolled: 6, alreadyActive: 1 }))
    expect(res.json.detail.activeCount).toBe(7)
    expect(res.json.detail.cohorts.find((c: { cohort: string }) => c.cohort === 'CPL 2026-A').notEnrolled).toBe(0)
    expect((await post(`/api/admin/courses/${course.id}/enrolments`, { cohort: 'Nobody 1999' })).json.fieldErrors.cohort).toBe('No students are in that cohort.')
  })

  it('withdrawal ends access at once, keeps the submissions, and re-enrolment restores it', async () => {
    const student = await studentCookie()
    const before = (await call('/api/student/assignments', { cookie: student })).json.items.filter((a: { courseId: string }) => a.courseId === 'crs-ppl')
    expect(before.length).toBeGreaterThan(0)
    const kept = async () =>
      (await testDb().prepare(`SELECT COUNT(*) AS n FROM assignment_submissions WHERE student_user_id = ?1`).bind(STUDENT.studentId).first<{ n: number }>())!.n
    const submissionsBefore = await kept()

    const withdrawn = await post(`/api/admin/courses/crs-ppl/enrolments/${STUDENT.studentId}/withdraw`, { note: 'Deferred to the April intake.' })
    expect(withdrawn.status).toBe(200)
    expect(withdrawn.json.enrolments.find((e: { studentId: string }) => e.studentId === STUDENT.studentId).status).toBe('WITHDRAWN')
    expect((await post(`/api/admin/courses/crs-ppl/enrolments/${STUDENT.studentId}/withdraw`, {})).status).toBe(409)

    const after = (await call('/api/student/assignments', { cookie: student })).json.items
    expect(after.filter((a: { courseId: string }) => a.courseId === 'crs-ppl')).toEqual([])
    expect((await call(`/api/student/assignments/${before[0].id}`, { cookie: student })).status).toBe(404)
    expect((await call('/api/student/courses', { cookie: student })).json.items.map((c: { courseId: string }) => c.courseId)).not.toContain('crs-ppl')
    expect(await kept()).toBe(submissionsBefore)
    const roster = await call('/api/teacher/roster', { cookie: await teacherCookie() })
    expect(roster.json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl').students.map((s: { studentId: string }) => s.studentId)).not.toContain(STUDENT.studentId)

    const back = await post('/api/admin/courses/crs-ppl/enrolments', { studentIds: [STUDENT.studentId] })
    expect(back.json).toEqual(expect.objectContaining({ enrolled: 0, reenrolled: 1 }))
    expect((await call(`/api/student/assignments/${before[0].id}`, { cookie: student })).status).toBe(200)
    const kinds = back.json.detail.history.filter((h: { studentId: string }) => h.studentId === STUDENT.studentId).map((h: { kind: string }) => h.kind)
    expect(kinds).toEqual(['REENROLLED', 'WITHDRAWN'])
    expect(back.json.detail.history.find((h: { kind: string }) => h.kind === 'WITHDRAWN').note).toBe('Deferred to the April intake.')
  })

  it('answers 404 for a student who is not on the course', async () => {
    expect((await post('/api/admin/courses/crs-ppl/enrolments/u-030/withdraw', {})).status).toBe(404)
  })
})

describe('archiving', () => {
  it('hides the course from students, freezes it, and restores it unpublished', async () => {
    const student = await studentCookie()
    const archived = await post('/api/admin/courses/crs-ppl/archive', { archived: true })
    expect(archived.json.status).toBe('ARCHIVED')
    expect((await call('/api/student/assignments', { cookie: student })).json.items.filter((a: { courseId: string }) => a.courseId === 'crs-ppl')).toEqual([])
    expect((await call('/api/student/quizzes', { cookie: student })).json.items.filter((q: { courseId: string }) => q.courseId === 'crs-ppl')).toEqual([])
    expect((await call('/api/teacher/courses/crs-ppl/publish', { cookie: await teacherCookie(), body: {} })).status).toBe(409)
    expect((await call('/api/teacher/courses/crs-ppl/unpublish', { cookie: await teacherCookie(), body: {} })).status).toBe(409)
    expect((await patch('/api/admin/courses/crs-ppl', { title: 'Renamed' })).status).toBe(409)
    expect((await post('/api/admin/courses/crs-ppl/enrolments', { studentIds: ['u-030'] })).status).toBe(409)
    expect((await post('/api/admin/courses/crs-ppl/archive', {})).status).toBe(422)

    const restored = await post('/api/admin/courses/crs-ppl/archive', { archived: false })
    expect(restored.json.status).toBe('UNPUBLISHED')
    expect(restored.json.activeCount).toBe(8)
    // Back in the teacher's hands: they can publish it again.
    expect((await call('/api/teacher/courses/crs-ppl/publish', { cookie: await teacherCookie(), body: {} })).status).toBe(200)
  })
})

describe('the teacher roster and the student’s courses', () => {
  it('shows a teacher only their own courses, with counted work and untracked figures left null', async () => {
    const res = await call('/api/teacher/roster', { cookie: await teacherCookie(OTHER_TEACHER) })
    const ids = res.json.courses.map((c: { courseId: string }) => c.courseId)
    expect(ids).toContain('crs-mcc')
    expect(ids).not.toContain('crs-ppl')
    const mcc = res.json.courses.find((c: { courseId: string }) => c.courseId === 'crs-mcc')
    expect(mcc.students).toHaveLength(6)
    expect(mcc.students[0]).toEqual(expect.objectContaining({ attendancePercent: null, lectureProgressPercent: null, assignmentsHandedIn: expect.any(Number) }))
    expect((await call('/api/teacher/roster')).status).toBe(401)
  })

  it('lists published courses only, and counts the ones still being prepared without naming them', async () => {
    const draft = await newCourse({ title: 'Secret draft course' })
    await post(`/api/admin/courses/${draft.id}/enrolments`, { studentIds: ['u-005'] })
    const hana = await call('/api/auth/signin', { body: { email: 'hana.sato@fadec.example', password: 'fadec-demo-2026' } })
    const cookie = (hana.headers.get('set-cookie') ?? '').split(';')[0]
    const res = await call('/api/student/courses', { cookie })
    expect(res.json.preparingCount).toBe(1)
    expect(JSON.stringify(res.json)).not.toContain('Secret draft course')
    expect(res.json.items.map((c: { courseId: string }) => c.courseId)).toEqual(['crs-ppl'])
    expect(res.json.items[0]).toEqual(expect.objectContaining({ instructorName: 'Capt. Naveen Rao', openAssignments: expect.any(Number) }))
    expect((await call('/api/student/courses')).status).toBe(401)
  })

  it('counts open work per published course from the same lists the portal shows', async () => {
    const res = await call('/api/student/courses', { cookie: await studentCookie() })
    expect(res.json.items.length).toBeGreaterThan(0)
    for (const course of res.json.items) {
      const open = (await call('/api/student/assignments', { cookie: await studentCookie() })).json.items.filter(
        (a: { courseId: string; status: string }) => a.courseId === course.courseId && a.status === 'OPEN',
      )
      expect(course.openAssignments).toBe(open.length)
    }
  })
})

describe('finding students', () => {
  it('searches by name, number or cohort and takes wildcards literally', async () => {
    const byName = await call('/api/admin/students?q=priya', { cookie: await admin() })
    expect(byName.json.items).toEqual([expect.objectContaining({ studentId: 'u-001', hasAccount: true, activeCourseIds: expect.arrayContaining(['crs-ppl']) })])
    expect((await call('/api/admin/students?q=CPL-26-0001', { cookie: await admin() })).json.items.length).toBeGreaterThan(0)
    expect((await call('/api/admin/students?q=%25', { cookie: await admin() })).json.items).toEqual([])
    const one = await call('/api/admin/students/u-001/enrolments', { cookie: await admin() })
    expect(one.json.enrolments.map((e: { courseId: string }) => e.courseId)).toContain('crs-ppl')
    expect(one.json.available.map((c: { courseId: string }) => c.courseId)).not.toContain('crs-ppl')
    expect((await call('/api/admin/students/nobody/enrolments', { cookie: await admin() })).status).toBe(404)
  })
})
