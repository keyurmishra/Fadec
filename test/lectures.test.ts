import { describe, expect, it } from 'vitest'

import { checkVideoLink } from '../src/teacher/video'
import { adminCookie, call, OTHER_TEACHER, signIn, studentCookie, teacherCookie, testDb } from './harness'

/*
  M5: lectures in the student portal. A student sees published lectures on
  courses they are actively enrolled on, opens the ones inside their window,
  and marks them complete. Teachers add a video link the server checks, and
  see opened and completed counts. Anything else answers 404.
*/
const THEO = { email: 'theo.bennett@fadec.example' } // crs-ppl, like Priya
const LILY = { email: 'lily.zhang@fadec.example' } // crs-mcc only
const FIRST = 'les-crs-ppl-1-1-1'
const SECOND = 'les-crs-ppl-1-1-2'
const DRAFT = 'les-crs-ppl-2-2-4' // the seeded draft at the end of crs-ppl

const teacherPatch = async (id: string, body: unknown) => call(`/api/teacher/lectures/${id}`, { cookie: await teacherCookie(), method: 'PATCH', body })
const complete = async (id: string, completed: boolean, cookie?: string) =>
  call(`/api/student/lectures/${id}/complete`, { cookie: cookie ?? (await studentCookie()), body: { completed } })

describe('video links', () => {
  it('embeds YouTube, Vimeo and Drive from the id alone, and links anything else', () => {
    const yt = checkVideoLink('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s&utm_source=x')
    expect(yt).toMatchObject({ ok: true, video: { kind: 'EMBED', provider: 'YOUTUBE', embedUrl: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?rel=0&start=90' } })
    expect(checkVideoLink('https://youtu.be/dQw4w9WgXcQ')).toMatchObject({ video: { provider: 'YOUTUBE' } })
    expect(checkVideoLink('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toMatchObject({ video: { provider: 'YOUTUBE' } })
    expect(checkVideoLink('https://vimeo.com/76979871/abcdef1234')).toMatchObject({
      video: { kind: 'EMBED', provider: 'VIMEO', embedUrl: 'https://player.vimeo.com/video/76979871?h=abcdef1234&dnt=1' },
    })
    expect(checkVideoLink('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view?usp=sharing')).toMatchObject({
      video: { kind: 'EMBED', provider: 'DRIVE', embedUrl: 'https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/preview' },
    })
    // A YouTube channel page has no video id, so it is a plain link, as is any other host.
    expect(checkVideoLink('https://www.youtube.com/@fadec')).toMatchObject({ video: { kind: 'LINK', host: 'www.youtube.com' } })
    expect(checkVideoLink('https://videos.example.org/lecture-7.mp4')).toMatchObject({ video: { kind: 'LINK', host: 'videos.example.org' } })
    // Lookalike hosts are not trusted.
    expect(checkVideoLink('https://youtube.com.evil.example/watch?v=dQw4w9WgXcQ')).toMatchObject({ video: { kind: 'LINK' } })
  })

  it('refuses anything that is not a plain https link', () => {
    for (const bad of ['javascript:alert(1)', 'http://youtu.be/dQw4w9WgXcQ', 'data:text/html,hi', 'not a link', 'https://user:pw@vimeo.com/1', `https://example.org/${'a'.repeat(500)}`]) {
      expect(checkVideoLink(bad).ok, bad).toBe(false)
    }
  })
})

describe('the teacher’s video link', () => {
  it('is checked by the server, shows how it will play, and unlocks publishing', async () => {
    const bad = await teacherPatch(DRAFT, { videoUrl: 'javascript:alert(1)' })
    expect(bad.status).toBe(422)
    expect(bad.json.fieldErrors.videoUrl).toMatch(/https/)

    const before = await call(`/api/teacher/lectures/${DRAFT}`, { cookie: await teacherCookie() })
    expect(before.json.publish.canPublish).toBe(false)
    expect(before.json.publish.requirements.find((r: { key: string }) => r.key === 'mediaReady').detail).toMatch(/video/)

    const saved = await teacherPatch(DRAFT, { videoUrl: '  https://youtu.be/dQw4w9WgXcQ  ' })
    expect(saved.status).toBe(200)
    expect(saved.json.videoUrl).toBe('https://youtu.be/dQw4w9WgXcQ')
    expect(saved.json.video).toMatchObject({ kind: 'EMBED', provider: 'YOUTUBE' })
    expect(saved.json.publish.canPublish).toBe(true)

    const published = await call(`/api/teacher/lectures/${DRAFT}/publish`, { cookie: await teacherCookie(), body: {} })
    expect(published.status).toBe(200)

    // A published video lecture keeps its video: clearing it is refused until it is unpublished.
    const cleared = await teacherPatch(DRAFT, { videoUrl: null })
    expect(cleared.status).toBe(422)
    expect(cleared.json.fieldErrors.videoUrl).toMatch(/Unpublish/)
  })

  it('answers 404 for another teacher’s lecture', async () => {
    const res = await call(`/api/teacher/lectures/${FIRST}`, { cookie: await teacherCookie(OTHER_TEACHER), method: 'PATCH', body: { videoUrl: 'https://youtu.be/dQw4w9WgXcQ' } })
    expect(res.status).toBe(404)
  })
})

describe('the course outline', () => {
  it('lists published lectures in the teacher’s order and never sends drafts', async () => {
    // A fresh draft lecture in the first chapter.
    const cookie = await teacherCookie()
    const added = await call('/api/teacher/courses/crs-ppl/chapters/ch-crs-ppl-1-1/lessons', { cookie, body: { title: 'Unreleased draft', kind: 'TEXT', estimatedMinutes: 10 } })
    expect(added.status).toBe(201)

    const res = await call('/api/student/courses/crs-ppl', { cookie: await studentCookie() })
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    const lectures = res.json.modules.flatMap((m: any) => m.chapters.flatMap((c: any) => c.lectures))
    expect(lectures[0].id).toBe(FIRST)
    expect(lectures.map((l: { title: string }) => l.title)).not.toContain('Unreleased draft')
    expect(JSON.stringify(res.json)).not.toContain('body')
    expect(res.json.progress.total).toBe(lectures.length)
    expect(res.json.modules[0]).toMatchObject({ title: 'Ground school', chapters: [{ title: 'Air law' }, { title: 'Meteorology' }] })
  })

  it('answers 404 for a course the student is not on, an unknown one and an unpublished one', async () => {
    const priya = await studentCookie()
    expect((await call('/api/student/courses/crs-mcc', { cookie: priya })).status).toBe(404)
    expect((await call('/api/student/courses/crs-nope', { cookie: priya })).status).toBe(404)
    expect((await call('/api/student/courses/crs-ppl')).status).toBe(401)
  })
})

describe('opening a lecture', () => {
  it('serves notes as text, the server-built embed, link resources, and neighbours', async () => {
    await teacherPatch(FIRST, { body: '<script>alert(1)</script> Rules of the air, in plain words.', videoUrl: 'https://vimeo.com/76979871' })
    const res = await call(`/api/student/lectures/${FIRST}`, { cookie: await studentCookie() })
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({
      id: FIRST,
      courseId: 'crs-ppl',
      moduleTitle: 'Ground school',
      chapterTitle: 'Air law',
      // Stored and sent as written: the portal renders it as text, never HTML.
      notes: '<script>alert(1)</script> Rules of the air, in plain words.',
      video: { kind: 'EMBED', provider: 'VIMEO', embedUrl: 'https://player.vimeo.com/video/76979871?dnt=1' },
      completedAt: null,
      previous: null,
      next: { id: SECOND },
    })
    for (const r of res.json.resources) expect(r.externalUrl).toMatch(/^https:/)
  })

  it('records first and last opened, and only for the student who opened it', async () => {
    const db = testDb()
    await call(`/api/student/lectures/${SECOND}`, { cookie: await studentCookie() })
    const first = await db.prepare(`SELECT first_opened_at, last_opened_at FROM lecture_progress WHERE student_id = 'u-001' AND lesson_id = ?`).bind(SECOND).first<any>()
    expect(first).not.toBeNull()
    await new Promise((r) => setTimeout(r, 5))
    await call(`/api/student/lectures/${SECOND}`, { cookie: await studentCookie() })
    const again = await db.prepare(`SELECT first_opened_at, last_opened_at FROM lecture_progress WHERE student_id = 'u-001' AND lesson_id = ?`).bind(SECOND).first<any>()
    expect(again.first_opened_at).toBe(first.first_opened_at)
    expect(again.last_opened_at > first.last_opened_at).toBe(true)
    const others = await db.prepare(`SELECT COUNT(*) AS n FROM lecture_progress WHERE student_id <> 'u-001' AND lesson_id = ?`).bind(SECOND).first<{ n: number }>()
    expect(others!.n).toBe(0)
  })

  it('answers 404 for drafts, unknown ids, other courses and lectures outside their window', async () => {
    const priya = await studentCookie()
    const cookie = await teacherCookie()
    const draftId = (await call('/api/teacher/lectures', { cookie })).json.items.find((l: { title: string }) => l.title === 'Unreleased draft')?.id
    expect(draftId).toBeDefined()
    expect((await call(`/api/student/lectures/${draftId}`, { cookie: priya })).status).toBe(404)
    expect((await call('/api/student/lectures/les-nope', { cookie: priya })).status).toBe(404)
    expect((await call('/api/student/lectures/les-crs-mcc-1-1-1', { cookie: priya })).status).toBe(404)

    const later = new Date(Date.now() + 7 * 864e5).toISOString()
    await teacherPatch(SECOND, { availableFrom: later })
    expect((await call(`/api/student/lectures/${SECOND}`, { cookie: priya })).status).toBe(404)
    expect((await complete(SECOND, true)).status).toBe(404)
    const outline = await call('/api/student/courses/crs-ppl', { cookie: priya })
    const listed = outline.json.modules[0].chapters[0].lectures.find((l: { id: string }) => l.id === SECOND)
    expect(listed).toMatchObject({ availability: 'NOT_YET_OPEN', availableFrom: later })
    // Previous and next skip it.
    expect((await call(`/api/student/lectures/${FIRST}`, { cookie: priya })).json.next.id).not.toBe(SECOND)

    const earlier = new Date(Date.now() - 864e5).toISOString()
    await teacherPatch(SECOND, { availableFrom: null, availableUntil: earlier })
    expect((await call(`/api/student/lectures/${SECOND}`, { cookie: priya })).status).toBe(404)
    await teacherPatch(SECOND, { availableUntil: null })
    expect((await call(`/api/student/lectures/${SECOND}`, { cookie: priya })).status).toBe(200)
  })
})

describe('marking complete', () => {
  it('completes, keeps the first time, undoes, and counts on My courses and the roster', async () => {
    const theo = await signIn(THEO)
    const done = await complete(FIRST, true)
    expect(done.status).toBe(200)
    expect(done.json.completedAt).toEqual(expect.any(String))
    expect(done.json.progress.completed).toBe(1)
    const again = await complete(FIRST, true)
    expect(again.json.completedAt).toBe(done.json.completedAt)
    expect((await complete(SECOND, true)).json.progress.completed).toBe(2)
    expect((await complete(SECOND, false)).json).toMatchObject({ completedAt: null, progress: { completed: 1 } })

    // Theo's progress is his own.
    expect((await call('/api/student/courses/crs-ppl', { cookie: theo })).json.progress.completed).toBe(0)

    const mine = await call('/api/student/courses', { cookie: await studentCookie() })
    const ppl = mine.json.items.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(ppl.lectures.completed).toBe(1)
    expect(ppl.lectures.total).toBeGreaterThan(1)

    const roster = (await call('/api/teacher/roster', { cookie: await teacherCookie() })).json
    const course = roster.courses.find((c: { courseId: string }) => c.courseId === 'crs-ppl')
    expect(course.lecturesPublished).toBe(ppl.lectures.total)
    expect(course.students.find((s: { studentId: string }) => s.studentId === 'u-001').lecturesCompleted).toBe(1)
    expect(course.students.find((s: { studentId: string }) => s.studentId === 'u-002').lecturesCompleted).toBe(0)

    const lecture = (await call(`/api/teacher/lectures/${FIRST}`, { cookie: await teacherCookie() })).json
    expect(lecture.progress).toMatchObject({ enrolled: 8, completed: 1 })
    expect(lecture.progress.opened).toBeGreaterThanOrEqual(1)
    expect(lecture.completionPercent).toBe(13)
  })

  it('validates the body and refuses a lecture on someone else’s course', async () => {
    const bad = await call(`/api/student/lectures/${FIRST}/complete`, { cookie: await studentCookie(), body: { completed: 'yes' } })
    expect(bad.status).toBe(422)
    expect(bad.json.fieldErrors.completed).toBeDefined()
    const lily = await signIn(LILY)
    expect((await complete(FIRST, true, lily)).status).toBe(404)
    expect((await call(`/api/student/lectures/${FIRST}`, { cookie: lily })).status).toBe(404)
    expect((await call(`/api/student/lectures/${FIRST}/complete`, { body: { completed: true } })).status).toBe(401)
  })
})

describe('withdrawal and archiving', () => {
  it('closes the course at once, and drops the student from the teacher’s counts', async () => {
    const theo = await signIn(THEO)
    expect((await complete(FIRST, true, theo)).status).toBe(200)
    const before = (await call(`/api/teacher/lectures/${FIRST}`, { cookie: await teacherCookie() })).json.progress.completed

    const withdrawn = await call('/api/admin/courses/crs-ppl/enrolments/u-002/withdraw', { cookie: await adminCookie(), body: { note: 'Moved to the next intake.' } })
    expect(withdrawn.status).toBe(200)
    expect((await call('/api/student/courses/crs-ppl', { cookie: theo })).status).toBe(404)
    expect((await call(`/api/student/lectures/${FIRST}`, { cookie: theo })).status).toBe(404)
    expect((await complete(FIRST, false, theo)).status).toBe(404)
    expect((await call(`/api/teacher/lectures/${FIRST}`, { cookie: await teacherCookie() })).json.progress).toMatchObject({ enrolled: 7, completed: before - 1 })

    // Re-enrolled, the record is still there.
    await call('/api/admin/courses/crs-ppl/enrolments', { cookie: await adminCookie(), body: { studentIds: ['u-002'] } })
    expect((await call('/api/student/courses/crs-ppl', { cookie: theo })).json.progress.completed).toBe(1)
  })

  it('answers 404 once the course is archived', async () => {
    const admin = await adminCookie()
    expect((await call('/api/admin/courses/crs-ppl/archive', { cookie: admin, body: { archived: true } })).status).toBe(200)
    const priya = await studentCookie()
    expect((await call('/api/student/courses/crs-ppl', { cookie: priya })).status).toBe(404)
    expect((await call(`/api/student/lectures/${FIRST}`, { cookie: priya })).status).toBe(404)
    expect((await call('/api/admin/courses/crs-ppl/archive', { cookie: admin, body: { archived: false } })).status).toBe(200)
  })
})
