import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { call, STUDENT, studentCookie, teacherCookie } from './harness'

// The seeded assignments have fixed dates, so pin "now" inside their windows:
// a-02 (PPL) is open from 20 Nov to 2 Dec, a-03 (PPL) opens on 2 Dec.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-11-25T12:00:00.000Z'))
})
afterAll(() => vi.useRealTimers())

describe('student session', () => {
  it('knows the signed-in student from the account, not from the client', async () => {
    const me = await call('/api/student/me', { cookie: await studentCookie() })
    expect(me.status).toBe(200)
    expect(me.json).toEqual({ id: 'u-001', studentNo: 'PPL-26-00001', name: 'Priya Nair', email: STUDENT.email, cohort: 'PPL 2026-A' })
    expect(me.headers.get('cache-control')).toBe('no-store')
  })

  it('does not let a teacher into the student portal', async () => {
    expect((await call('/api/student/me', { cookie: await teacherCookie() })).status).toBe(401)
  })

  it('answers 401 without a session', async () => {
    for (const path of ['/api/student/me', '/api/student/assignments', '/api/student/assignments/a-02']) {
      expect((await call(path)).status, path).toBe(401)
    }
    expect((await call('/api/student/me', { cookie: 'fadec_student=v1.u-001.9999999999999.00' })).status).toBe(401)
  })
})

describe('student assignments', () => {
  it('lists only assignments on courses the student is enrolled in', async () => {
    const res = await call('/api/student/assignments', { cookie: await studentCookie() })
    expect(res.status).toBe(200)
    expect(res.json.items.length).toBeGreaterThan(0)
    for (const a of res.json.items) expect(a.courseId).toBe('crs-ppl')
  })

  it("answers an assignment on someone else's course like a missing one", async () => {
    const cookie = await studentCookie()
    const otherCourse = await call('/api/student/assignments/a-04', { cookie })
    const missing = await call('/api/student/assignments/a-nope', { cookie })
    expect(otherCourse.status).toBe(404)
    expect(otherCourse.json).toEqual(missing.json)
    expect((await call('/api/student/assignments/a-02', { cookie })).status).toBe(200)
  })

  it('will not start an attempt before the assignment opens', async () => {
    const res = await call('/api/student/assignments/a-03/attempt', { cookie: await studentCookie(), method: 'POST' })
    expect(res.status).toBe(409)
  })

  it('starts, saves and hands in an attempt once', async () => {
    // Sam has not handed a-02 in yet in the seed data (Priya already has).
    const cookie = await studentCookie({ email: 'sam.whitfield@fadec.example' })
    const started = await call('/api/student/assignments/a-02/attempt', { cookie, method: 'POST' })
    expect(started.status).toBe(200)
    const attemptId = started.json.id
    expect(attemptId).toBeTruthy()

    // Starting again resumes the open attempt instead of creating a second one.
    const resumed = await call('/api/student/assignments/a-02/attempt', { cookie, method: 'POST' })
    expect(resumed.json.id).toBe(attemptId)

    expect((await call(`/api/student/attempts/${attemptId}`, { cookie, method: 'PATCH', body: { text: 42 } })).status).toBe(422)
    const saved = await call(`/api/student/attempts/${attemptId}`, { cookie, method: 'PATCH', body: { text: 'Draft answer.' } })
    expect(saved.status).toBe(200)

    // Another student cannot see or hand in this attempt.
    const other = await studentCookie({ email: 'theo.bennett@fadec.example' })
    expect((await call(`/api/student/attempts/${attemptId}/submit`, { cookie: other, body: { text: 'Hijack' } })).status).toBe(404)

    expect((await call(`/api/student/attempts/${attemptId}/submit`, { cookie, body: { text: '   ' } })).status).toBe(422)
    const submitted = await call(`/api/student/attempts/${attemptId}/submit`, { cookie, body: { text: 'Final answer.' } })
    expect(submitted.status).toBe(200)

    expect((await call(`/api/student/attempts/${attemptId}/submit`, { cookie, body: { text: 'Again' } })).status).toBe(409)
    expect((await call(`/api/student/attempts/${attemptId}`, { cookie, method: 'PATCH', body: { text: 'Edit' } })).status).toBe(409)
    // a-02 allows one attempt, so a new one cannot be started; Priya's seeded hand-in proves the same.
    expect((await call('/api/student/assignments/a-02/attempt', { cookie, method: 'POST' })).status).toBe(409)
    expect((await call('/api/student/assignments/a-02/attempt', { cookie: await studentCookie(), method: 'POST' })).status).toBe(409)

    // The hand-in reaches the teacher's queue.
    const queue = await call('/api/teacher/submissions', { cookie: await teacherCookie() })
    expect(queue.json.items).toContainEqual(expect.objectContaining({ assignmentId: 'a-02', studentUserId: 'u-008' }))
  })
})

describe('public subject catalogue', () => {
  it('lists published subjects and opens one', async () => {
    const list = await call('/api/subjects')
    expect(list.status).toBe(200)
    expect(list.json.totalCount).toBe(list.json.items.length)
    const first = list.json.items[0]
    const detail = await call(`/api/subjects/${first.id}`)
    expect(detail.status).toBe(200)
    expect((await call('/api/subjects/sub-nope')).status).toBe(404)
  })
})
