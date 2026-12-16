import { describe, expect, it } from 'vitest'

import { adminCookie, call, OTHER_TEACHER, signIn, studentCookie, teacherCookie, testDb } from './harness'

/*
  M6: class sessions, registers and monthly progress. Teachers schedule and
  take registers on their own courses for 7 days after a session, the office
  corrects with a reason, and every figure is counted from stored marks.
*/
const HOUR = 36e5
const DAY = 24 * HOUR
const at = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString()
const LILY = { email: 'lily.zhang@fadec.example' }
const THEO = { email: 'theo.bennett@fadec.example' }

const teacher = async (path: string, body?: unknown, method?: string) => call(`/api/teacher${path}`, { cookie: await teacherCookie(), body, method })
const office = async (path: string, body?: unknown, method?: string) => call(`/api/admin${path}`, { cookie: await adminCookie(), body, method })

async function schedule(over: Record<string, unknown> = {}) {
  const res = await teacher('/sessions', { courseId: 'crs-ppl', title: 'Circuit briefing', kind: 'BRIEFING', startsAt: at(-2 * HOUR), durationMinutes: 60, location: 'Room 2', ...over })
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  return res.json.sessions[0] as { id: string; registerState: string; teacherEditableUntil: string }
}

async function pplStudents(sessionId: string) {
  const reg = await teacher(`/sessions/${sessionId}`)
  return reg.json.entries as { studentId: string; name: string; activeEnrolment: boolean }[]
}

const allPresent = (entries: { studentId: string }[], over: Record<string, string> = {}) =>
  entries.map((e) => ({ studentId: e.studentId, status: over[e.studentId] ?? 'PRESENT' }))

describe('scheduling', () => {
  it('validates, refuses other courses, makes a weekly series and warns about clashes', async () => {
    const empty = await teacher('/sessions', {})
    expect(Object.keys(empty.json.fieldErrors).sort()).toEqual(['courseId', 'durationMinutes', 'kind', 'startsAt', 'title'])
    const bad = await teacher('/sessions', { courseId: 'crs-ppl', title: 'X1', kind: 'BRIEFING', startsAt: at(DAY), durationMinutes: 60, meetingUrl: 'http://meet.example' })
    expect(bad.json.fieldErrors.meetingUrl).toMatch(/https/)
    const foreign = await teacher('/sessions', { courseId: 'crs-mcc', title: 'Not mine', kind: 'BRIEFING', startsAt: at(DAY), durationMinutes: 60 })
    expect(foreign.json.fieldErrors.courseId).toBeDefined()

    const start = at(3 * DAY)
    const series = await teacher('/sessions', { courseId: 'crs-ppl', title: 'Met theory', kind: 'GROUND_SCHOOL', startsAt: start, durationMinutes: 90, repeatWeeks: 4, meetingUrl: 'https://meet.example/ppl' })
    expect(series.status).toBe(201)
    expect(series.json.sessions).toHaveLength(4)
    expect(new Set(series.json.sessions.map((s: { seriesId: string }) => s.seriesId)).size).toBe(1)
    expect(Date.parse(series.json.sessions[3].startsAt) - Date.parse(start)).toBe(21 * DAY)
    expect(series.json.sessions[0]).toMatchObject({ registerState: 'NOT_STARTED', meetingUrl: 'https://meet.example/ppl' })

    const clash = await teacher('/sessions', { courseId: 'crs-cpl', title: 'Overlap', kind: 'TUTORIAL', startsAt: at(3 * DAY + 30 * 60000), durationMinutes: 30 })
    expect(clash.status).toBe(201)
    expect(clash.json.clashes.map((c: { title: string }) => c.title)).toContain('Met theory')
  })

  it('lists only the teacher’s sessions and answers 404 to another teacher', async () => {
    const s = await schedule({ startsAt: at(5 * DAY) })
    const list = await teacher(`/sessions?from=${encodeURIComponent(at(4 * DAY))}&to=${encodeURIComponent(at(6 * DAY))}`)
    expect(list.json.items.map((i: { id: string }) => i.id)).toContain(s.id)
    const other = await teacherCookie(OTHER_TEACHER)
    expect((await call(`/api/teacher/sessions/${s.id}`, { cookie: other })).status).toBe(404)
    expect((await call(`/api/teacher/sessions/${s.id}/register`, { cookie: other, method: 'PUT', body: { marks: [] } })).status).toBe(404)
    expect((await call('/api/teacher/sessions')).status).toBe(401)
  })

  it('moves and cancels a session without a register, and keeps it on record', async () => {
    const s = await schedule({ startsAt: at(6 * DAY) })
    const moved = await teacher(`/sessions/${s.id}`, { startsAt: at(7 * DAY), location: 'Hangar 1' }, 'PATCH')
    expect(moved.status).toBe(200)
    expect(moved.json.sessions[0].location).toBe('Hangar 1')
    const cancelled = await teacher(`/sessions/${s.id}/cancel`, { note: 'Instructor unwell.' })
    expect(cancelled.json).toMatchObject({ status: 'CANCELLED', cancelNote: 'Instructor unwell.', registerState: 'CANCELLED' })
    expect((await teacher(`/sessions/${s.id}/cancel`, {})).status).toBe(409)
    expect((await teacher(`/sessions/${s.id}`, { title: 'Back on' }, 'PATCH')).status).toBe(409)
  })
})

describe('the register', () => {
  it('opens when the session starts and needs a mark for every active student', async () => {
    const future = await schedule({ startsAt: at(2 * DAY) })
    const early = await teacher(`/sessions/${future.id}/register`, { marks: [] }, 'PUT')
    expect(early.status).toBe(409)
    expect(early.json.error).toMatch(/opens when the session starts/)

    const s = await schedule()
    expect(s.registerState).toBe('DUE')
    const entries = await pplStudents(s.id)
    expect(entries).toHaveLength(8)
    const missing = await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries.slice(1)) }, 'PUT')
    expect(missing.json.fieldErrors.marks).toMatch(/Mark every student/)
    const stranger = await teacher(`/sessions/${s.id}/register`, { marks: [...allPresent(entries), { studentId: 'u-030', status: 'PRESENT' }] }, 'PUT')
    expect(stranger.json.fieldErrors.marks).toMatch(/not on this register/)
    const badStatus = await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries, { 'u-001': 'ASLEEP' }) }, 'PUT')
    expect(badStatus.json.fieldErrors['marks.u-001']).toBeDefined()
  })

  it('saves, counts Late as attended, leaves Excused out, and keeps every correction', async () => {
    const s = await schedule({ startsAt: at(-26 * HOUR) })
    const entries = await pplStudents(s.id)
    const saved = await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries, { 'u-001': 'LATE', 'u-002': 'ABSENT', 'u-003': 'EXCUSED' }) }, 'PUT')
    expect(saved.status).toBe(200)
    expect(saved.json.session).toMatchObject({ registerState: 'TAKEN', counts: { PRESENT: 5, LATE: 1, ABSENT: 1, EXCUSED: 1 } })
    expect(saved.json.corrections).toHaveLength(0)

    const fixed = await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries, { 'u-001': 'LATE', 'u-002': 'PRESENT', 'u-003': 'EXCUSED' }) }, 'PUT')
    expect(fixed.json.corrections).toEqual([expect.objectContaining({ studentName: 'Theo Bennett', previousStatus: 'ABSENT', newStatus: 'PRESENT', by: 'Capt. Naveen Rao' })])

    // A register cannot be cancelled away once taken.
    expect((await teacher(`/sessions/${s.id}/cancel`, {})).status).toBe(409)

    const roster = (await teacher('/roster')).json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    const pct = (id: string) => roster.students.find((x: { studentId: string }) => x.studentId === id).attendancePercent
    expect(pct('u-001')).toBe(100) // late counts
    expect(pct('u-003')).toBeNull() // only an excused mark so far
  })

  it('locks for the teacher after 7 days; the office corrects with a reason and an audit row', async () => {
    const s = await schedule({ startsAt: at(-10 * DAY), title: 'Old briefing' })
    expect(s.registerState).toBe('LOCKED')
    const entries = await pplStudents(s.id)
    const locked = await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries) }, 'PUT')
    expect(locked.status).toBe(409)
    expect(locked.json.error).toMatch(/7 days/)

    const attendance = (await teacher('/attendance')).json
    expect(attendance.registersMissed).toBeGreaterThanOrEqual(1)
    expect(attendance.registersDue.map((r: { id: string }) => r.id)).not.toContain(s.id)

    const noReason = await office(`/sessions/${s.id}/register`, { marks: allPresent(entries) }, 'PUT')
    expect(noReason.json.fieldErrors.reason).toBeDefined()
    const ok = await office(`/sessions/${s.id}/register`, { marks: allPresent(entries, { 'u-004': 'ABSENT' }), reason: 'Paper register handed in late.' }, 'PUT')
    expect(ok.status).toBe(200)
    expect(ok.json.entries.find((e: { studentId: string }) => e.studentId === 'u-004')).toMatchObject({ status: 'ABSENT', markedBy: expect.stringMatching(/office/) })
    const audit = await testDb().prepare(`SELECT detail FROM admin_actions WHERE action = 'ATTENDANCE_CORRECTED' ORDER BY at DESC LIMIT 1`).first<{ detail: string }>()
    expect(audit!.detail).toMatch(/Paper register handed in late/)

    for (const cookie of [await teacherCookie(), await studentCookie()]) {
      expect((await call(`/api/admin/sessions/${s.id}`, { cookie })).status).toBe(404)
    }
  })

  it('keeps a withdrawn student’s marks but stops asking for them', async () => {
    const s = await schedule({ startsAt: at(-3 * HOUR) })
    const entries = await pplStudents(s.id)
    await teacher(`/sessions/${s.id}/register`, { marks: allPresent(entries) }, 'PUT')
    await office('/courses/crs-ppl/enrolments/u-008/withdraw', { note: 'Paused training.' })
    const after = await pplStudents(s.id)
    expect(after.find((e) => e.studentId === 'u-008')).toMatchObject({ activeEnrolment: false })
    const next = await schedule({ startsAt: at(-1 * HOUR) })
    const nextEntries = await pplStudents(next.id)
    expect(nextEntries.map((e) => e.studentId)).not.toContain('u-008')
    expect((await teacher(`/sessions/${next.id}/register`, { marks: allPresent(nextEntries) }, 'PUT')).status).toBe(200)
    await office('/courses/crs-ppl/enrolments', { studentIds: ['u-008'] })
  })
})

describe('what students see', () => {
  it('shows the timetable with cancellations and their own mark, and nothing from other courses', async () => {
    const upcoming = await schedule({ startsAt: at(4 * DAY), title: 'Timetable check' })
    const gone = await schedule({ startsAt: at(4 * DAY + 3 * HOUR), title: 'Cancelled check' })
    await teacher(`/sessions/${gone.id}/cancel`, { note: 'Aircraft unavailable.' })

    const priya = await studentCookie()
    const tt = (await call('/api/student/timetable', { cookie: priya })).json
    const ids = tt.items.map((i: { id: string }) => i.id)
    expect(ids).toEqual(expect.arrayContaining([upcoming.id, gone.id]))
    expect(tt.items.find((i: { id: string }) => i.id === gone.id)).toMatchObject({ status: 'CANCELLED', cancelNote: 'Aircraft unavailable.' })
    expect(tt.items[0]).not.toHaveProperty('counts')
    const past = tt.items.find((i: { myStatus: string | null }) => i.myStatus === 'LATE')
    expect(past).toBeDefined()

    const lily = await signIn(LILY)
    const theirs = (await call('/api/student/timetable', { cookie: lily })).json.items.map((i: { id: string }) => i.id)
    expect(theirs).not.toContain(upcoming.id)
  })

  it('reports their own progress by month, with gaps rather than zeros', async () => {
    const res = await call('/api/student/progress', { cookie: await studentCookie() })
    expect(res.status).toBe(200)
    const ppl = res.json.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(ppl.attendance.percent).toEqual(expect.any(Number))
    expect(ppl.recent[0]).toEqual(expect.objectContaining({ status: expect.any(String), startsAt: expect.any(String) }))
    const months = ppl.performance.months
    expect(months).toHaveLength(6)
    const now = new Date()
    expect(months.at(-1).month).toBe(`${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`)
    // Months with no registers are null, not 0.
    expect(months.some((m: { attendance: { value: number | null } }) => m.attendance.value === null)).toBe(true)
    expect(months.some((m: { attendance: { value: number | null } }) => m.attendance.value !== null)).toBe(true)
  })
})

describe('progress for teachers and the office', () => {
  it('gives class-wide and per-student monthly figures, only on the teacher’s own courses', async () => {
    const all = await teacher('/performance?courseId=crs-ppl')
    expect(all.status).toBe(200)
    expect(all.json.scope).toMatchObject({ courseId: 'crs-ppl', studentId: null })
    expect(all.json.totals.attendance.percent).toEqual(expect.any(Number))
    const one = await teacher('/performance?courseId=crs-ppl&studentId=u-002')
    expect(one.json.scope.studentName).toBe('Theo Bennett')
    expect((await teacher('/performance?courseId=crs-mcc')).status).toBe(404)
    expect((await teacher('/performance?courseId=crs-ppl&studentId=u-030')).status).toBe(404)
  })

  it('counts published assignment marks and released quiz scores only', async () => {
    const db = testDb()
    const before = (await teacher('/performance?courseId=crs-ppl&studentId=u-005')).json
    const month = before.months.at(-1)
    // An unpublished mark and a quiz attempt still being marked must not move the figures.
    await db.batch([
      db.prepare(`INSERT INTO assignment_submissions (id, assignment_id, student_user_id, student_name, status, submitted_at, score, created_at, updated_at)
        SELECT 'sub-m6-hidden', id, 'u-005', 'Hana Sato', 'SUBMITTED', ?1, 10, ?1, ?1 FROM assignments WHERE course_id = 'crs-ppl' AND published_at IS NOT NULL LIMIT 1`).bind(at(-HOUR)),
      db.prepare(`INSERT INTO quiz_attempts (id, quiz_id, student_id, student_name, attempt_number, status, started_at, expires_at, submitted_at, snapshot_json, score, max_score, needs_marking, created_at, updated_at)
        SELECT 'qa-m6-marking', id, 'u-005', 'Hana Sato', 99, 'SUBMITTED', ?1, ?1, ?1, '[]', 1, 10, 1, ?1, ?1 FROM quizzes WHERE course_id = 'crs-ppl' AND published_at IS NOT NULL LIMIT 1`).bind(at(-HOUR)),
    ])
    const after = (await teacher('/performance?courseId=crs-ppl&studentId=u-005')).json.months.at(-1)
    expect(after.assignments).toEqual(month.assignments)
    expect(after.quizzes).toEqual(month.quizzes)

    await db.prepare(`UPDATE assignment_submissions SET published_at = ?1 WHERE id = 'sub-m6-hidden'`).bind(at(-HOUR)).run()
    const published = (await teacher('/performance?courseId=crs-ppl&studentId=u-005')).json.months.at(-1)
    expect(published.assignments.count).toBe(month.assignments.count + 1)
  })

  it('shows the office every session and student on a course', async () => {
    const res = await office('/courses/crs-ppl/attendance')
    expect(res.status).toBe(200)
    expect(res.json.sessions.length).toBeGreaterThan(3)
    expect(res.json.students.find((s: { studentId: string }) => s.studentId === 'u-001').percent).toBe(100)
    expect(res.json.performance.months).toHaveLength(6)
    expect((await office('/courses/crs-nope/attendance')).status).toBe(404)
    const theo = await signIn(THEO)
    expect((await call('/api/admin/courses/crs-ppl/attendance', { cookie: theo })).status).toBe(404)
  })
})
