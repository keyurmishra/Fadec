import { describe, expect, it } from 'vitest'

import { adminCookie, call, OTHER_TEACHER, studentCookie, teacherCookie, testDb } from './harness'

/*
  M7: announcements. Teachers post to their own published courses, the office
  posts academy notices and can withdraw anything, students read what is
  addressed to them, and every read count comes from stored reads.
*/
const DAY = 864e5
const LILY = { email: 'lily.zhang@fadec.example' } // crs-mcc
const THEO = { email: 'theo.bennett@fadec.example' } // crs-ppl
const SAM = { email: 'sam.whitfield@fadec.example' } // crs-ppl, u-008

const teacher = async (path: string, body?: unknown, method?: string) => call(`/api/teacher${path}`, { cookie: await teacherCookie(), body, method })
const office = async (path: string, body?: unknown, method?: string) => call(`/api/admin${path}`, { cookie: await adminCookie(), body, method })
const student = async (path: string, who?: { email: string }, body?: unknown, method?: string) =>
  call(`/api/student${path}`, { cookie: await studentCookie(who ? { ...who, password: 'fadec-demo-2026' } : undefined), body, method })

type Item = { id: string; title: string; readAt: string | null; pinned: boolean; editedAt: string | null }
const ids = (items: Item[]) => items.map((i) => i.id)

async function post(over: Record<string, unknown> = {}) {
  const res = await teacher('/announcements', { title: 'Ground school moves to Room 4', body: 'From Monday we meet in Room 4. See https://fadec.example/map', courseIds: ['crs-ppl'], publish: true, ...over })
  expect(res.status, JSON.stringify(res.json)).toBe(201)
  return res.json as { id: string; status: string; audienceCount: number; readCount: number; pinned: boolean; pinnedUntil: string | null }
}

describe('teacher posts', () => {
  it('validates, and only posts to the teacher’s own published courses', async () => {
    const empty = await teacher('/announcements', {})
    expect(Object.keys(empty.json.fieldErrors).sort()).toEqual(['body', 'courseIds', 'title'])
    const foreign = await teacher('/announcements', { title: 'Hello', body: 'x', courseIds: ['crs-mcc'] })
    expect(foreign.json.fieldErrors.courseIds).toMatch(/your own/)
    const draftCourse = await teacher('/announcements', { title: 'Hello', body: 'x', courseIds: ['crs-ir'] })
    expect(draftCourse.json.fieldErrors.courseIds).toMatch(/not published/)
    const academy = await teacher('/announcements', { title: 'Hello', body: 'x', scope: 'ACADEMY' })
    expect(academy.json.fieldErrors.scope).toMatch(/office/)
    expect((await call('/api/teacher/announcements', { method: 'POST', body: {} })).status).toBe(401)
  })

  it('keeps drafts from students, then publishes with a 30-day pin', async () => {
    const draft = await post({ title: 'Draft notice', publish: false, pinned: true })
    expect(draft).toMatchObject({ status: 'DRAFT', audienceCount: 0, pinned: false, pinnedUntil: null })
    expect(ids((await student('/announcements')).json.items)).not.toContain(draft.id)
    expect((await student(`/announcements/${draft.id}/read`, undefined, {}, 'POST')).status).toBe(404)

    const published = await teacher(`/announcements/${draft.id}`, { publish: true }, 'PATCH')
    expect(published.json).toMatchObject({ status: 'PUBLISHED', pinned: true, audienceCount: 8, readCount: 0 })
    const days = (Date.parse(published.json.pinnedUntil) - Date.parse(published.json.publishedAt)) / DAY
    expect(Math.round(days)).toBe(30)
    const list = (await student('/announcements')).json.items as Item[]
    expect(list[0]).toMatchObject({ id: draft.id, pinned: true, readAt: null })
  })

  it('reaches only the course’s students, counts reads, and names the readers', async () => {
    const a = await post({ title: 'PPL only' })
    expect(ids((await student('/announcements', LILY)).json.items)).not.toContain(a.id)
    expect((await student(`/announcements/${a.id}/read`, LILY, {}, 'POST')).status).toBe(404)

    const before = (await student('/announcements/unread-count')).json.unread as number
    const read = await student(`/announcements/${a.id}/read`, undefined, {}, 'POST')
    expect(read.status).toBe(200)
    expect(read.json.readAt).toBeTruthy()
    await student(`/announcements/${a.id}/read`, undefined, {}, 'POST')
    expect((await student('/announcements/unread-count')).json.unread).toBe(before - 1)

    const detail = await teacher(`/announcements/${a.id}`)
    expect(detail.json).toMatchObject({ audienceCount: 8, readCount: 1 })
    const priya = detail.json.readers.find((r: { name: string }) => r.name === 'Priya Nair')
    expect(priya.readAt).toBeTruthy()
    expect(detail.json.readers.filter((r: { readAt: string | null }) => !r.readAt)).toHaveLength(7)
  })

  it('keeps earlier versions of an edited post, and refuses to change its courses', async () => {
    const a = await post({ title: 'Original title' })
    const edited = await teacher(`/announcements/${a.id}`, { title: 'Corrected title' }, 'PATCH')
    expect(edited.json.editedAt).toBeTruthy()
    expect(edited.json.revisions).toEqual([expect.objectContaining({ title: 'Original title', by: 'Capt. Naveen Rao' })])
    const courses = await teacher(`/announcements/${a.id}`, { courseIds: ['crs-cpl'] }, 'PATCH')
    expect(courses.json.fieldErrors.courseIds).toMatch(/cannot change/)
    const seen = (await student('/announcements')).json.items.find((i: Item) => i.id === a.id)
    expect(seen).toMatchObject({ title: 'Corrected title' })
    expect(seen.editedAt).toBeTruthy()
  })

  it('withdraws: hidden from students, kept on record, and 404 to another teacher', async () => {
    const a = await post({ title: 'To withdraw' })
    const other = await teacherCookie(OTHER_TEACHER)
    expect((await call(`/api/teacher/announcements/${a.id}`, { cookie: other })).status).toBe(404)
    expect((await call(`/api/teacher/announcements/${a.id}/withdraw`, { cookie: other, method: 'POST', body: {} })).status).toBe(404)

    const gone = await teacher(`/announcements/${a.id}/withdraw`, {}, 'POST')
    expect(gone.json).toMatchObject({ status: 'WITHDRAWN', canEdit: false, canWithdraw: false })
    expect(ids((await student('/announcements')).json.items)).not.toContain(a.id)
    expect((await teacher(`/announcements/${a.id}`, { title: 'Back again' }, 'PATCH')).status).toBe(409)
    const row = await testDb().prepare('SELECT status FROM announcements WHERE id = ?1').bind(a.id).first<{ status: string }>()
    expect(row?.status).toBe('WITHDRAWN')
  })

  it('lets a student filter by course, and answers 404 for a course they are not on', async () => {
    const cpl = await post({ title: 'CPL and PPL', courseIds: ['crs-ppl', 'crs-cpl'] })
    expect(cpl.audienceCount).toBeGreaterThan(8)
    const ppl = (await student('/announcements?courseId=crs-ppl')).json.items as Item[]
    expect(ids(ppl)).toContain(cpl.id)
    expect((await student('/announcements?courseId=crs-mcc')).status).toBe(404)
  })

  it('pins expire by the server clock', async () => {
    const a = await post({ title: 'Old pin', pinned: true })
    await testDb().prepare('UPDATE announcements SET pinned_until = ?2 WHERE id = ?1').bind(a.id, new Date(Date.now() - DAY).toISOString()).run()
    const seen = (await student('/announcements')).json.items.find((i: Item) => i.id === a.id)
    expect(seen.pinned).toBe(false)
  })
})

describe('enrolment changes', () => {
  it('a withdrawn student keeps earlier posts but gets no new ones', async () => {
    const before = await post({ title: 'Before Sam left' })
    await office('/courses/crs-ppl/enrolments/u-008/withdraw', { note: 'Paused training.' })
    // A post published in the same millisecond as the withdrawal would still count as earlier.
    await new Promise((r) => setTimeout(r, 5))
    const after = await post({ title: 'After Sam left' })
    expect(after.audienceCount).toBe(7)
    const seen = ids((await student('/announcements', SAM)).json.items)
    expect(seen).toContain(before.id)
    expect(seen).not.toContain(after.id)
  })
})

describe('office', () => {
  it('posts academy notices to every active student and, when chosen, every teacher', async () => {
    const studentsOnly = await office('/announcements', { scope: 'ACADEMY', title: 'Exam week', body: 'Exams run from 8 March.', publish: true })
    expect(studentsOnly.status).toBe(201)
    expect(studentsOnly.json.author.name).toBe('Academy office')
    expect(studentsOnly.json.readers.every((r: { kind: string }) => r.kind === 'STUDENT')).toBe(true)
    expect(ids((await student('/announcements', LILY)).json.items)).toContain(studentsOnly.json.id)
    expect(ids((await student('/announcements', THEO)).json.items)).toContain(studentsOnly.json.id)
    expect((await teacher('/announcements')).json.fromOffice.map((a: Item) => a.id)).not.toContain(studentsOnly.json.id)

    const all = await office('/announcements', { scope: 'ACADEMY', title: 'Academy closed Friday', body: 'Closed for maintenance.', includeTeachers: true, publish: true })
    const teachers = all.json.readers.filter((r: { kind: string }) => r.kind === 'TEACHER')
    expect(teachers.length).toBeGreaterThan(1)
    const inbox = await teacher('/announcements')
    expect(inbox.json.fromOffice.map((a: Item) => a.id)).toContain(all.json.id)
    const read = await teacher(`/announcements/${all.json.id}/read`, {}, 'POST')
    expect(read.json.readAt).toBeTruthy()
    const after = await office(`/announcements/${all.json.id}`)
    expect(after.json.readers.find((r: { name: string }) => r.name === 'Capt. Naveen Rao').readAt).toBeTruthy()

    const actions = await testDb().prepare(`SELECT action, detail FROM admin_actions WHERE action = 'ANNOUNCEMENT_PUBLISHED' ORDER BY at`).all<{ detail: string }>()
    expect(actions.results.map((r) => r.detail)).toEqual(expect.arrayContaining(['Exam week', 'Academy closed Friday']))
  })

  it('cannot edit a teacher’s post but can withdraw it, with an audit row', async () => {
    const a = await post({ title: 'Teacher post the office withdraws' })
    const edit = await office(`/announcements/${a.id}`, { title: 'Office edit' }, 'PATCH')
    expect(edit.status).toBe(409)
    const list = await office('/announcements')
    expect(list.json.items.find((i: { id: string }) => i.id === a.id)).toMatchObject({ canEdit: false, canWithdraw: true })
    const gone = await office(`/announcements/${a.id}/withdraw`, {}, 'POST')
    expect(gone.json.status).toBe('WITHDRAWN')
    const audit = await testDb().prepare(`SELECT target_course_id FROM admin_actions WHERE action = 'ANNOUNCEMENT_WITHDRAWN' AND detail LIKE 'Teacher post the office%'`).first<{ target_course_id: string }>()
    expect(audit?.target_course_id).toBe('crs-ppl')
  })

  it('an office post on a course shows in that teacher’s inbox only', async () => {
    const res = await office('/announcements', { scope: 'COURSE', courseIds: ['crs-mcc'], title: 'MCC simulator booking', body: 'Book your slots.', publish: true })
    expect(res.status).toBe(201)
    expect((await teacher('/announcements')).json.fromOffice.map((a: Item) => a.id)).not.toContain(res.json.id)
    const other = await call('/api/teacher/announcements', { cookie: await teacherCookie(OTHER_TEACHER) })
    expect(other.json.fromOffice.map((a: Item) => a.id)).toContain(res.json.id)
    expect((await call('/api/admin/announcements', { cookie: await teacherCookie() })).status).toBe(404)
  })
})
